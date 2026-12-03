import type { ProfilePoint } from "../planner/types";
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
