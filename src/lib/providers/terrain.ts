import type { LatLng, ProfilePoint } from "../planner/types";
import { fetchJson } from "./http";

/**
 * Altitude for every profile point, sampled about every 5 km and
 * interpolated. Returns undefined entries if the service is unavailable, in
 * which case the plan simply ignores hills.
 */
export async function fetchElevations(profile: ProfilePoint[]): Promise<(number | undefined)[]> {
  const sampleIdx: number[] = [0];
  let lastKm = 0;
  for (let i = 1; i < profile.length - 1; i++) {
    if (profile[i].km - lastKm >= 5) {
      sampleIdx.push(i);
      lastKm = profile[i].km;
    }
  }
  sampleIdx.push(profile.length - 1);
  const elev = new Array<number | undefined>(profile.length).fill(undefined);
  try {
    for (let start = 0; start < sampleIdx.length; start += 100) {
      const batch = sampleIdx.slice(start, start + 100);
      const lat = batch.map((i) => profile[i].lat.toFixed(4)).join(",");
      const lng = batch.map((i) => profile[i].lng.toFixed(4)).join(",");
      const data = await fetchJson<{ elevation: number[] }>(
        `https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lng}`,
        { timeoutMs: 15_000 },
      );
      batch.forEach((i, k) => (elev[i] = data.elevation[k]));
    }
  } catch {
    return new Array(profile.length).fill(undefined);
  }
  // Linear interpolation between samples.
  for (let s = 0; s < sampleIdx.length - 1; s++) {
    const a = sampleIdx[s];
    const b = sampleIdx[s + 1];
    for (let i = a + 1; i < b; i++) {
      const f = (profile[i].km - profile[a].km) / (profile[b].km - profile[a].km || 1);
      elev[i] = elev[a]! + (elev[b]! - elev[a]!) * f;
    }
  }
  return elev;
}

/**
 * Typical daytime temperature along the route on the travel date, from the
 * forecast. Returns null when the date is outside the forecast window.
 */
export async function fetchDaytimeTempC(points: LatLng[], dateIso: string): Promise<number | null> {
  const date = dateIso.slice(0, 10);
  const days = (new Date(`${date}T00:00:00Z`).getTime() - Date.now()) / 864e5;
  if (days < -1 || days > 14) return null;
  try {
    const lat = points.map((p) => p.lat.toFixed(3)).join(",");
    const lng = points.map((p) => p.lng.toFixed(3)).join(",");
    const data = await fetchJson<
      { hourly: { temperature_2m: number[] } } | { hourly: { temperature_2m: number[] } }[]
    >(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
        `&hourly=temperature_2m&start_date=${date}&end_date=${date}&timezone=auto`,
      { timeoutMs: 12_000 },
    );
    const temps = (Array.isArray(data) ? data : [data]).flatMap((d) =>
      d.hourly.temperature_2m.slice(8, 20),
    );
    if (!temps.length) return null;
    return Math.round(temps.reduce((a, b) => a + b, 0) / temps.length);
  } catch {
    return null;
  }
}
