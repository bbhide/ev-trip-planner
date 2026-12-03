import { thinPath } from "../../planner/geo";
import type { Charger, Connector, LatLng } from "../../planner/types";
import { fetchJson } from "../http";

const MIRRORS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const SOCKETS: [string, Connector["type"]][] = [
  ["type2_combo", "CCS2"],
  ["chademo", "CHAdeMO"],
  ["type2", "Type2"],
  ["type2_cable", "Type2"],
  ["gb_dc", "GBT"],
];

function parseKw(value?: string): number | undefined {
  if (!value) return undefined;
  const nums = value.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  if (!nums.length) return undefined;
  const max = Math.max(...nums);
  return /\bW\b/.test(value) && !/kW/i.test(value) ? max / 1000 : max;
}

/** Charging stations mapped in OpenStreetMap within `radiusKm` of the path. */
export async function fetchOsmChargers(path: LatLng[], radiusKm: number): Promise<Charger[]> {
  const line = thinPath(path, 4)
    .map((p) => `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`)
    .join(",");
  const around = `(around:${Math.round(radiusKm * 1000)},${line})`;
  const query = `[out:json][timeout:25];(node["amenity"="charging_station"]${around};way["amenity"="charging_station"]${around};);out center tags;`;
  let lastError: unknown;
  for (const url of MIRRORS) {
    try {
      const data = await fetchJson<{ elements: OverpassElement[] }>(url, {
        method: "POST",
        body: new URLSearchParams({ data: query }),
        timeoutMs: 25_000,
      });
      return data.elements.flatMap((el) => toCharger(el) ?? []);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("OpenStreetMap chargers unavailable");
}

function toCharger(el: OverpassElement): Charger | null {
  const lat = el.lat ?? el.center?.lat;
  const lng = el.lon ?? el.center?.lon;
  const t = el.tags ?? {};
  if (lat === undefined || lng === undefined) return null;
  if (t.motorcar === "no" || t.access === "private") return null;
  const connectors: Connector[] = [];
  for (const [key, type] of SOCKETS) {
    const count = t[`socket:${key}`];
    if (!count || count === "no") continue;
    connectors.push({
      type,
      count: Number(count) || 1,
      kw: parseKw(t[`socket:${key}:output`]) ?? parseKw(t["charging_station:output"]),
    });
  }
  const operator = t.operator ?? t.brand ?? t.network;
  return {
    id: `osm:${el.type[0]}${el.id}`,
    source: "osm",
    name: t.name ?? (operator ? `${operator} charging station` : "Charging station"),
    operator,
    lat,
    lng,
    address: [t["addr:street"], t["addr:city"]].filter(Boolean).join(", ") || undefined,
    connectors,
    open24h: t.opening_hours === "24/7" || undefined,
    url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
  };
}
