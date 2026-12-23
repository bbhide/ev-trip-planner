import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cached } from "../../db";
import { bbox, haversineKm } from "../../planner/geo";
import type { Charger, LatLng } from "../../planner/types";
import { fetchGoogleChargers } from "./google";
import { fetchOcmChargers } from "./ocm";
import { fetchOsmChargers } from "./osm";

export interface ChargerSources {
  chargers: Charger[];
  /** One line per source: how many it gave, or why it gave none. */
  report: { source: string; count: number; note?: string }[];
}

const SEARCH_RADIUS_KM = 8;
const DAY = 86_400;

/** Chargers the user has saved under data/chargers/*.json. */
function importedChargers(route: LatLng[]): Charger[] {
  const dir = path.join(process.cwd(), "data", "chargers");
  if (!fs.existsSync(dir)) return [];
  const box = bbox(route, 0.2);
  const out: Charger[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const list = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) as Charger[];
    for (const c of list) {
      if (c.lat >= box.s && c.lat <= box.n && c.lng >= box.w && c.lng <= box.e) out.push(c);
    }
  }
  return out;
}

/** Richer sources first: when two entries are the same site, the first wins. */
const PRIORITY = ["google", "import", "ocm", "osm"];

function dedupe(chargers: Charger[]): Charger[] {
  const sorted = [...chargers].sort(
    (a, b) => PRIORITY.indexOf(a.source) - PRIORITY.indexOf(b.source),
  );
  const kept: Charger[] = [];
  const grid = new Map<string, Charger[]>();
  const key = (lat: number, lng: number) => `${Math.round(lat * 500)}:${Math.round(lng * 500)}`;
  for (const c of sorted) {
    let duplicate = false;
    for (let dx = -1; dx <= 1 && !duplicate; dx++) {
      for (let dy = -1; dy <= 1 && !duplicate; dy++) {
        for (const o of grid.get(key(c.lat + dx / 500, c.lng + dy / 500)) ?? []) {
          if (o.source !== c.source && haversineKm(o, c) < 0.07) {
            duplicate = true;
            if (!o.connectors.length && c.connectors.length) o.connectors = c.connectors;
            if (!o.operator && c.operator) o.operator = c.operator;
            if (!o.reviews?.length && c.reviews?.length) o.reviews = c.reviews;
            break;
          }
        }
      }
    }
    if (duplicate) continue;
    kept.push(c);
    const k = key(c.lat, c.lng);
    grid.set(k, [...(grid.get(k) ?? []), c]);
  }
  return kept;
}

/** Gathers chargers along a route from every source that is configured. */
export async function fetchChargers(route: LatLng[]): Promise<ChargerSources> {
  const routeKey = createHash("sha1")
    .update(route.filter((_, i) => i % 200 === 0).map((p) => `${p.lat.toFixed(3)},${p.lng.toFixed(3)}`).join(";"))
    .digest("hex")
    .slice(0, 16);
  const googleKey = process.env.GOOGLE_MAPS_API_KEY;
  const ocmKey = process.env.OPENCHARGEMAP_API_KEY;

  const jobs: [string, (() => Promise<Charger[]>) | string][] = [
    [
      "google",
      googleKey
        ? () => cached(`google:${routeKey}`, DAY, () => fetchGoogleChargers(route, googleKey))
        : "Set GOOGLE_MAPS_API_KEY for chargers on any route, with ratings and opening hours",
    ],
    ["import", async () => importedChargers(route)],
    [
      "ocm",
      ocmKey
        ? () => cached(`ocm:${routeKey}`, 7 * DAY, () => fetchOcmChargers(route, SEARCH_RADIUS_KM, ocmKey))
        : "Set OPENCHARGEMAP_API_KEY to add Open Charge Map",
    ],
    ["osm", () => cached(`osm:${routeKey}`, 7 * DAY, () => fetchOsmChargers(route, SEARCH_RADIUS_KM))],
  ];

  const report: ChargerSources["report"] = [];
  const all: Charger[] = [];
  const run = async ([source, job]: (typeof jobs)[number]) => {
    if (typeof job === "string") {
      report.push({ source, count: 0, note: job });
      return;
    }
    try {
      const list = await job();
      all.push(...list);
      report.push({ source, count: list.length });
    } catch (err) {
      report.push({ source, count: 0, note: err instanceof Error ? err.message : String(err) });
    }
  };
  // OpenStreetMap is the slow, sparse fallback. When a richer source has
  // already delivered, give it only a short time instead of holding the plan.
  await Promise.all(jobs.filter(([source]) => source !== "osm").map(run));
  const osm = jobs.find(([source]) => source === "osm")!;
  if (all.length >= 20) {
    let late = false;
    await Promise.race([
      run(osm).then(() => undefined),
      new Promise<void>((resolve) =>
        setTimeout(() => {
          late = true;
          resolve();
        }, 6_000),
      ),
    ]);
    if (late && !report.some((r) => r.source === "osm"))
      report.push({ source: "osm", count: 0, note: "skipped because it was slow to answer" });
  } else {
    await run(osm);
  }
  report.sort((a, b) => PRIORITY.indexOf(a.source) - PRIORITY.indexOf(b.source));
  return { chargers: dedupe(all), report };
}
