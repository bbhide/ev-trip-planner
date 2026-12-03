import type { LatLng } from "../planner/types";
import { fetchJson } from "./http";

export interface Place extends LatLng {
  label: string;
}

interface PhotonResponse {
  features: {
    geometry: { coordinates: [number, number] };
    properties: Record<string, string | undefined>;
  }[];
}

/** Free-text place search, biased to India. */
export async function searchPlaces(query: string): Promise<Place[]> {
  const direct = parseLatLng(query);
  if (direct) return [{ ...direct, label: `${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)}` }];
  const url = `https://photon.komoot.io/api?q=${encodeURIComponent(query)}&limit=8&lat=22.5&lon=78.9&lang=en`;
  const data = await fetchJson<PhotonResponse>(url, { timeoutMs: 12_000 });
  const places = data.features.map((f) => {
    const p = f.properties;
    const parts = [p.name, p.street, p.city ?? p.district ?? p.county, p.state, p.country];
    return {
      lat: f.geometry.coordinates[1],
      lng: f.geometry.coordinates[0],
      label: [...new Set(parts.filter(Boolean))].join(", "),
      inIndia: p.countrycode === "IN",
    };
  });
  return places
    .sort((a, b) => Number(b.inIndia) - Number(a.inIndia))
    .map((p) => ({ lat: p.lat, lng: p.lng, label: p.label }));
}

export function parseLatLng(text: string): LatLng | null {
  const m = text.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

/**
 * Pulls the stops out of a Google Maps directions link. The link's data block
 * lists each stop as "!2s<name>!2m2!1d<lng>!2d<lat>".
 */
export function parseGoogleMapsLink(link: string): Place[] {
  const out: Place[] = [];
  const re = /!2s([^!]+)!2m2!1d(-?\d+\.\d+)!2d(-?\d+\.\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(link))) {
    let label = m[1];
    try {
      label = decodeURIComponent(m[1].replace(/\+/g, " "));
    } catch {
      label = m[1].replace(/\+/g, " ");
    }
    out.push({ label, lng: Number(m[2]), lat: Number(m[3]) });
  }
  return out;
}
