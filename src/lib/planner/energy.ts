import { haversineKm } from "./geo";
import type {
  ProfilePoint,
  RouteData,
  Traffic,
  TripSettings,
  Vehicle,
} from "./types";

const G = 9.81;
const PASSENGER_KG = 70;

export interface DrivingConditions {
  speedKmh: number;
  payloadKg: number;
  ambientC: number;
  acOn: boolean;
  calibration?: number;
}

/** Sea-level air density at a given temperature, kg/m³. */
function airDensity(ambientC: number): number {
  return (1.225 * 288.15) / (273.15 + ambientC);
}

/** Cabin climate load in kW: cooling above ~24 °C, heating below ~16 °C. */
export function hvacLoadKw(v: Vehicle, ambientC: number, acOn: boolean): number {
  if (!acOn) return 0;
  if (ambientC >= 24) {
    return v.hvacKw * Math.min(1.5, Math.max(0.3, (ambientC - 20) / 15));
  }
  if (ambientC <= 16) {
    return v.hvacKw * Math.min(2, Math.max(0.3, (20 - ambientC) / 12));
  }
  return v.hvacKw * 0.2;
}

/**
 * Battery energy per km at a steady speed on level ground, Wh/km.
 *
 * Physics: aerodynamic drag + rolling resistance at the wheels, divided by
 * drivetrain efficiency, plus constant electrical loads spread over the speed.
 * A small overhead covers speed changes; it grows at low speed where
 * stop-and-go dominates.
 */
export function consumptionWhPerKm(v: Vehicle, c: DrivingConditions): number {
  const speed = Math.max(15, c.speedKmh);
  const ms = speed / 3.6;
  const mass = v.kerbKg + c.payloadKg;
  const aeroN = 0.5 * airDensity(c.ambientC) * v.cdA * ms * ms;
  const rollN = v.crr * mass * G;
  const wheelWhPerKm = (aeroN + rollN) / 3.6;
  const stopGo = 1.04 + 0.12 * Math.min(1, Math.max(0, (60 - speed) / 40));
  const tractionWhPerKm = (wheelWhPerKm / v.drivetrainEff) * stopGo;
  const loadsWhPerKm =
    ((v.auxKw + hvacLoadKw(v, c.ambientC, c.acOn)) * 1000) / speed;
  // A cold battery gives up less of its energy: about 0.6% per degree below 15 °C.
  const cold = 1 + Math.max(0, 15 - c.ambientC) * 0.006;
  return (tractionWhPerKm * cold + loadsWhPerKm) * (c.calibration ?? 1);
}

/**
 * Share of highway distance covered at the chosen cruise speed; the rest is
 * crawled at `SLOW_FACTOR` of it (trucks, towns, tolls, diversions). Values
 * are tuned so average speeds land near what Google Maps reports for Indian
 * national highways.
 */
const FREE_FLOW_SHARE: Record<Traffic, { expressway: number; highway: number }> = {
  light: { expressway: 0.95, highway: 0.78 },
  typical: { expressway: 0.88, highway: 0.62 },
  heavy: { expressway: 0.78, highway: 0.48 },
};
const SLOW_FACTOR = 0.45;
/** Router speeds at or above these (km/h) mark the road class. */
const EXPRESSWAY_KMH = 95;
const HIGHWAY_KMH = 62;

export interface SegmentModel {
  /** Minutes per km. */
  minPerKm: number;
  whPerKm: number;
}

/** Time and energy per km for a stretch whose router speed is `routerKmh`. */
export function segmentModel(
  v: Vehicle,
  routerKmh: number,
  s: Pick<
    TripSettings,
    | "cruiseKmh"
    | "traffic"
    | "passengers"
    | "luggageKg"
    | "ambientC"
    | "acOn"
    | "calibration"
  >,
): SegmentModel {
  const base = {
    payloadKg: s.passengers * PASSENGER_KG + s.luggageKg,
    ambientC: s.ambientC,
    acOn: s.acOn,
    calibration: s.calibration,
  };
  if (routerKmh >= HIGHWAY_KMH) {
    const share =
      FREE_FLOW_SHARE[s.traffic][
        routerKmh >= EXPRESSWAY_KMH ? "expressway" : "highway"
      ];
    // Expressways allow the full cruise speed; other highways rarely sustain
    // much more than the router's own free-flow figure.
    const fast =
      routerKmh >= EXPRESSWAY_KMH
        ? s.cruiseKmh
        : Math.min(s.cruiseKmh, routerKmh * 1.25);
    const slow = fast * SLOW_FACTOR;
    return {
      minPerKm: (share / fast + (1 - share) / slow) * 60,
      whPerKm:
        share * consumptionWhPerKm(v, { ...base, speedKmh: fast }) +
        (1 - share) * consumptionWhPerKm(v, { ...base, speedKmh: slow }),
    };
  }
  const slowdown = { light: 0.85, typical: 0.72, heavy: 0.6 }[s.traffic];
  const speed = Math.max(15, routerKmh * slowdown);
  return {
    minPerKm: 60 / speed,
    whPerKm: consumptionWhPerKm(v, { ...base, speedKmh: speed }),
  };
}

/** Full-charge range on a typical highway under the trip's conditions. */
export function estimateRangeKm(
  v: Vehicle,
  s: Parameters<typeof segmentModel>[2],
): number {
  return (v.usableKwh * 1000) / segmentModel(v, 85, s).whPerKm;
}

/**
 * Consumption multiplier that makes the model reproduce a range the owner has
 * actually seen (full charge, steady highway driving at `atSpeedKmh`).
 */
export function calibrationFromObservedRange(
  v: Vehicle,
  observedRangeKm: number,
  atSpeedKmh = 90,
): number {
  const modelled = consumptionWhPerKm(v, {
    speedKmh: atSpeedKmh,
    payloadKg: 2 * PASSENGER_KG,
    ambientC: 30,
    acOn: true,
  });
  const observed = (v.usableKwh * 1000) / observedRangeKm;
  return Math.min(1.6, Math.max(0.6, observed / modelled));
}

/**
 * Walks the route and returns cumulative distance, driving time and energy
 * every `stepKm`. `tempAtKm`, when given, supplies the air temperature at a
 * route position so heat and cold are charged where they occur; otherwise
 * the single temperature in the settings applies throughout.
 */
export function buildProfile(
  route: RouteData,
  v: Vehicle,
  s: TripSettings,
  stepKm = 0.5,
  tempAtKm?: (km: number) => number,
): ProfilePoint[] {
  const pts: ProfilePoint[] = [
    { ...route.path[0], km: 0, min: 0, kwh: 0 },
  ];
  let km = 0;
  let min = 0;
  let kwh = 0;
  let sinceEmit = 0;
  const cache = new Map<number, SegmentModel>();
  for (let i = 1; i < route.path.length; i++) {
    const d = haversineKm(route.path[i - 1], route.path[i]);
    if (d === 0) continue;
    const speed = Math.round(route.segSpeedKmh[i] || 40);
    // Whole degrees are plenty: the model moves about 0.5% per degree.
    const temp = Math.round(tempAtKm ? tempAtKm(km) : s.ambientC);
    const key = speed * 200 + (temp + 60);
    let m = cache.get(key);
    if (!m) {
      m = segmentModel(v, speed, temp === s.ambientC ? s : { ...s, ambientC: temp });
      cache.set(key, m);
    }
    km += d;
    min += d * m.minPerKm;
    kwh += (d * m.whPerKm) / 1000;
    sinceEmit += d;
    if (sinceEmit >= stepKm || i === route.path.length - 1) {
      pts.push({ ...route.path[i], km, min, kwh });
      sinceEmit = 0;
    }
  }
  return pts;
}

/**
 * Adds climbing energy to a profile in place. Uphill costs m·g·h through the
 * drivetrain; downhill gives part of it back through regeneration.
 */
export function applyElevation(
  profile: ProfilePoint[],
  elevations: (number | undefined)[],
  v: Vehicle,
  s: Pick<TripSettings, "passengers" | "luggageKg">,
): void {
  const mass = v.kerbKg + s.passengers * PASSENGER_KG + s.luggageKg;
  let extra = 0;
  let prev: number | undefined;
  for (let i = 0; i < profile.length; i++) {
    const e = elevations[i];
    if (e !== undefined) {
      profile[i].elevM = e;
      if (prev !== undefined) {
        const dh = e - prev;
        const kwh = (mass * G * Math.abs(dh)) / 3.6e6;
        extra += dh > 0 ? kwh / v.drivetrainEff : -kwh * v.regenEff;
      }
      prev = e;
    }
    profile[i].kwh += extra;
  }
  // Energy use must never run backwards along the route.
  for (let i = 1; i < profile.length; i++) {
    if (profile[i].kwh < profile[i - 1].kwh) profile[i].kwh = profile[i - 1].kwh;
  }
}
