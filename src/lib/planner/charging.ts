import type { Vehicle } from "./types";

/** Share of a charger's rated power that typically reaches the battery. */
const STATION_DERATE = 0.92;

/** Power the car accepts at a state of charge, from its DC curve. */
export function carPowerKw(v: Vehicle, soc: number): number {
  const c = v.dcCurve;
  if (soc <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) {
    if (soc <= c[i][0]) {
      const [s0, p0] = c[i - 1];
      const [s1, p1] = c[i];
      return p0 + ((p1 - p0) * (soc - s0)) / (s1 - s0);
    }
  }
  return c[c.length - 1][1];
}

/** Minutes to DC charge from one state of charge to another. */
export function chargeMinutes(
  v: Vehicle,
  fromSoc: number,
  toSoc: number,
  stationKw: number,
): number {
  if (toSoc <= fromSoc) return 0;
  const limit = Math.max(3, stationKw * STATION_DERATE);
  let minutes = 0;
  const step = 0.5;
  for (let soc = fromSoc; soc < toSoc; soc += step) {
    const span = Math.min(step, toSoc - soc);
    const power = Math.min(limit, carPowerKw(v, soc + span / 2));
    minutes += ((span / 100) * v.usableKwh * 60) / power;
  }
  return minutes;
}

/** State of charge reached after `minutes` on a charger. */
export function socAfterMinutes(
  v: Vehicle,
  fromSoc: number,
  minutes: number,
  stationKw: number,
  ceiling = 100,
): number {
  const limit = Math.max(3, stationKw * STATION_DERATE);
  let soc = fromSoc;
  let left = minutes;
  const step = 0.5;
  while (left > 0 && soc < ceiling) {
    const span = Math.min(step, ceiling - soc);
    const power = Math.min(limit, carPowerKw(v, soc + span / 2));
    const need = ((span / 100) * v.usableKwh * 60) / power;
    if (need > left) {
      soc += span * (left / need);
      break;
    }
    soc += span;
    left -= need;
  }
  return Math.min(ceiling, soc);
}
