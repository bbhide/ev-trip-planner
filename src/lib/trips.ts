import { db } from "./db";
import { listGarage } from "./garage";
import { briefToSettings, normaliseBrief, type TripBrief } from "./planner/brief";
import type { LatLng, TripSettings } from "./planner/types";
import { planRoutes, type PlanResponse } from "./service";

export interface Place extends LatLng {
  label: string;
}

/** Everything needed to plan, or re-plan, one trip. */
export interface TripRequest {
  origin: Place;
  destination: Place;
  via: Place[];
  /** Local time, "YYYY-MM-DDTHH:MM". */
  departAt: string;
  garageId: number;
  brief: TripBrief;
  /** Explicit changes on top of what the brief implies. */
  overrides: Partial<TripSettings>;
}

export interface PlannedTrip {
  id: number;
  title: string;
  request: TripRequest;
  result: PlanResponse;
  /** What the brief changed, in plain language. */
  because: string[];
  createdAt: string;
}

export interface TripCard {
  id: number;
  title: string;
  createdAt: string;
  departAt: string;
  feasible: boolean;
  distanceKm: number;
  totalMin: number;
  chargeStops: number;
  arriveAt: string;
}

const KEEP_TRIPS = 20;

const isPlace = (p: unknown): p is Place => {
  const x = p as Place;
  return (
    !!x &&
    typeof x.lat === "number" &&
    typeof x.lng === "number" &&
    Math.abs(x.lat) <= 90 &&
    Math.abs(x.lng) <= 180
  );
};
const cleanPlace = (p: Place, fallback: string): Place => ({
  lat: p.lat,
  lng: p.lng,
  label: String(p.label ?? "").slice(0, 160) || fallback,
});

const num = (v: unknown, lo: number, hi: number): number | undefined => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, n)) : undefined;
};
const clock = (v: unknown) => (typeof v === "string" && /^\d{2}:\d{2}$/.test(v) ? v : undefined);

/** Keeps only known settings, each within a sane range. */
export function cleanOverrides(input: unknown): Partial<TripSettings> {
  const o = (input ?? {}) as Record<string, unknown>;
  const out: Partial<TripSettings> = {
    startSoc: num(o.startSoc, 10, 100),
    maxChargeSoc: num(o.maxChargeSoc, 50, 100),
    minArrivalSoc: num(o.minArrivalSoc, 10, 60),
    destinationMinSoc: num(o.destinationMinSoc, 5, 90),
    cruiseKmh: num(o.cruiseKmh, 60, 130),
    ambientC: num(o.ambientC, -10, 50),
    maxStintMin: num(o.maxStintMin, 45, 300),
    minChargerKw: num(o.minChargerKw, 15, 150),
    maxOffRouteKm: num(o.maxOffRouteKm, 0.5, 15),
    dayStart: clock(o.dayStart),
    dayEnd: clock(o.dayEnd),
    traffic: o.traffic === "light" || o.traffic === "typical" || o.traffic === "heavy" ? o.traffic : undefined,
    overnight: typeof o.overnight === "boolean" ? o.overnight : undefined,
    acOn: typeof o.acOn === "boolean" ? o.acOn : undefined,
  };
  for (const key of Object.keys(out) as (keyof TripSettings)[]) {
    if (out[key] === undefined) delete out[key];
  }
  return out;
}

/** Validates an incoming request; throws a message fit to show the user. */
export function cleanRequest(input: unknown, userId: number): TripRequest {
  const r = (input ?? {}) as Partial<TripRequest>;
  if (!isPlace(r.origin) || !isPlace(r.destination)) throw new Error("Choose a start and a destination.");
  if (typeof r.departAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(r.departAt))
    throw new Error("Choose when you are leaving.");
  const cars = listGarage(userId);
  const car = cars.find((c) => c.id === r.garageId) ?? cars.find((c) => c.isDefault) ?? cars[0];
  if (!car) throw new Error("Add a car to your garage first.");
  return {
    origin: cleanPlace(r.origin, "Start"),
    destination: cleanPlace(r.destination, "Destination"),
    via: (Array.isArray(r.via) ? r.via : []).filter(isPlace).slice(0, 8).map((p) => cleanPlace(p, "Via")),
    departAt: r.departAt.slice(0, 16),
    garageId: car.id,
    brief: normaliseBrief(r.brief),
    overrides: cleanOverrides(r.overrides),
  };
}

const shortName = (label: string) => label.split(",")[0].trim().slice(0, 40);

/** Plans a trip from a brief and saves it to the user's trips. */
export async function runTrip(userId: number, request: TripRequest): Promise<PlannedTrip> {
  const car = listGarage(userId).find((c) => c.id === request.garageId);
  if (!car) throw new Error("That car is no longer in your garage.");
  const derived = briefToSettings(request.brief);
  const result = await planRoutes({
    origin: request.origin,
    destination: request.destination,
    via: request.via,
    vehicle: car.vehicle,
    settings: {
      ...derived.settings,
      ...request.overrides,
      departAt: request.departAt,
      calibration: car.calibration,
    },
    autoTemperature: request.overrides.ambientC === undefined,
  });
  const title = `${shortName(request.origin.label)} to ${shortName(request.destination.label)}`;
  const best = result.options[0]?.plan;
  const summary = {
    departAt: request.departAt,
    feasible: !!best?.feasible,
    distanceKm: best?.summary.distanceKm ?? 0,
    totalMin: best?.summary.totalMin ?? 0,
    chargeStops: best?.summary.chargeStops ?? 0,
    arriveAt: best?.summary.arriveAt ?? "",
  };
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO trips (user_id, title, request_json, result_json, summary_json) VALUES (?, ?, ?, ?, ?)")
    .run(userId, title, JSON.stringify(request), JSON.stringify({ result, because: derived.because }), JSON.stringify(summary));
  db()
    .prepare(
      `DELETE FROM trips WHERE user_id = ? AND id NOT IN
       (SELECT id FROM trips WHERE user_id = ? ORDER BY id DESC LIMIT ?)`,
    )
    .run(userId, userId, KEEP_TRIPS);
  return {
    id: Number(lastInsertRowid),
    title,
    request,
    result,
    because: derived.because,
    createdAt: new Date().toISOString(),
  };
}

interface TripRow {
  id: number;
  title: string;
  request_json: string;
  result_json: string;
  summary_json: string;
  created_at: string;
}

export function listTrips(userId: number): TripCard[] {
  const rows = db()
    .prepare("SELECT id, title, summary_json, created_at FROM trips WHERE user_id = ? ORDER BY id DESC")
    .all(userId) as Pick<TripRow, "id" | "title" | "summary_json" | "created_at">[];
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    createdAt: r.created_at,
    ...(JSON.parse(r.summary_json) as Omit<TripCard, "id" | "title" | "createdAt">),
  }));
}

export function getTrip(userId: number, id: number): PlannedTrip | null {
  const r = db().prepare("SELECT * FROM trips WHERE user_id = ? AND id = ?").get(userId, id) as
    | TripRow
    | undefined;
  if (!r) return null;
  const stored = JSON.parse(r.result_json) as { result: PlanResponse; because: string[] };
  return {
    id: r.id,
    title: r.title,
    request: JSON.parse(r.request_json) as TripRequest,
    result: stored.result,
    because: stored.because,
    createdAt: r.created_at,
  };
}

export function deleteTrip(userId: number, id: number): void {
  db().prepare("DELETE FROM trips WHERE user_id = ? AND id = ?").run(userId, id);
}
