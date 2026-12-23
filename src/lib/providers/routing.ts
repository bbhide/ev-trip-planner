import { decodePolyline, haversineKm } from "../planner/geo";
import type { LatLng, RouteData } from "../planner/types";
import { fetchJson } from "./http";

const OSRM_URL = process.env.OSRM_URL ?? "https://router.project-osrm.org";

interface OsrmResponse {
  code: string;
  message?: string;
  routes: {
    distance: number;
    duration: number;
    geometry: string;
    legs: {
      annotation: { distance: number[]; duration: number[] };
      steps: { distance: number; ref?: string; name?: string }[];
    }[];
  }[];
}

/** Names the two or three roads that carry most of the distance. */
function describe(steps: { distance: number; ref?: string; name?: string }[]): string {
  const byRoad = new Map<string, number>();
  let total = 0;
  for (const s of steps) {
    total += s.distance;
    const road = (s.ref || s.name || "").split(";")[0].trim();
    if (road) byRoad.set(road, (byRoad.get(road) ?? 0) + s.distance);
  }
  const top = [...byRoad.entries()]
    .sort((a, b) => b[1] - a[1])
    .filter(([, d]) => d > total * 0.08)
    .slice(0, 3)
    .map(([road]) => road);
  return top.length ? `via ${top.join(", ")}` : "Route";
}

/**
 * Driving routes between the points, fastest first, with alternatives when
 * the router offers them. Each route carries a per-segment speed, smoothed
 * over about a kilometre so it reflects the class of road, and how far along
 * it each of the points in between lies.
 */
export async function fetchRoutes(points: LatLng[]): Promise<RouteData[]> {
  const coords = points.map((p) => `${p.lng},${p.lat}`).join(";");
  const url =
    `${OSRM_URL}/route/v1/driving/${coords}?overview=full&geometries=polyline6` +
    `&annotations=distance,duration&steps=true&alternatives=${points.length === 2 ? 3 : "false"}`;
  const data = await fetchJson<OsrmResponse>(url, { timeoutMs: 60_000 });
  if (data.code !== "Ok") throw new Error(`Router: ${data.message ?? data.code}`);

  return data.routes.map((r, n) => {
    const path = decodePolyline(r.geometry, 6);
    const dist = r.legs.flatMap((l) => l.annotation.distance);
    const dur = r.legs.flatMap((l) => l.annotation.duration);
    const steps = r.legs.flatMap((l) => l.steps);
    const segSpeedKmh = new Array<number>(path.length).fill(0);
    if (dist.length === path.length - 1) {
      // Windowed average: sum distance and time over ~1 km around each segment.
      let lo = 0;
      let hi = 0;
      let d = 0;
      let t = 0;
      for (let i = 0; i < dist.length; i++) {
        while (hi < dist.length && (hi <= i || d < 1000)) {
          d += dist[hi];
          t += dur[hi];
          hi++;
        }
        while (lo < i && d - dist[lo] >= 1000) {
          d -= dist[lo];
          t -= dur[lo];
          lo++;
        }
        segSpeedKmh[i + 1] = t > 0 ? (d / t) * 3.6 : 40;
      }
    } else {
      // Annotation and geometry disagree: fall back to the route average.
      const avg = (r.distance / r.duration) * 3.6;
      segSpeedKmh.fill(avg);
    }
    const kmAt = [0];
    for (let i = 1; i < path.length; i++) kmAt.push(kmAt[i - 1] + haversineKm(path[i - 1], path[i]));
    const km = kmAt[kmAt.length - 1];
    // Each leg ends at a via point. Counting segments finds that point exactly,
    // in the same kilometres the planner measures along the path.
    let segments = 0;
    let metres = 0;
    const viaKm = r.legs.slice(0, -1).map((l) => {
      segments += l.annotation.distance.length;
      metres += l.annotation.distance.reduce((a, b) => a + b, 0);
      return dist.length === path.length - 1 ? kmAt[segments] : (metres / Math.max(1, r.distance)) * km;
    });
    return {
      id: `r${n}`,
      label: describe(steps),
      distanceKm: km,
      routerMinutes: r.duration / 60,
      path,
      segSpeedKmh,
      viaKm,
    };
  });
}
