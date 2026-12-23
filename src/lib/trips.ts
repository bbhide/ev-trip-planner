import { randomBytes } from "node:crypto";
import { db } from "./db";
import { listGarage } from "./garage";
import { briefToSettings, normaliseBrief, type TripBrief } from "./planner/brief";
import { DEFAULT_SETTINGS } from "./planner/defaults";
import type { LatLng, TripSettings } from "./planner/types";
import { planRoutes, type PlanResponse } from "./service";
import { vehicleName } from "./vehicles/catalog";

/**
 * A place the traveller chose.
 *
 * As a via point, `stayMin` or `overnight` turns it into a stop, and `charger`
 * then charges the car meanwhile. With neither, the route just passes through
 * and the charger is not used. At the destination, `charger` lets the plan
 * arrive with a smaller reserve. At the start it has no effect.
 */
export interface Place extends LatLng {
  label: string;
  /** The traveller's own charger here, 1 to 22 kW (wall socket about 3, home AC 7.2, three-phase 11). */
  charger?: { kw: number };
  /** How long they stop here, 5 to 1440 minutes. Via points only. */
  stayMin?: number;
  /** They sleep here and leave at the day-start time next morning. Via points only; overrides stayMin. */
  overnight?: boolean;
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
  /** The plan's page is /t/<shareToken>. Every trip has one; visibility decides who can open it. */
  shareToken: string;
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

/** Unsent trips kept per user. Sent and listed ones are kept until their owner removes them. */
const KEEP_PRIVATE_TRIPS = 50;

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
const between = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && v >= lo && v <= hi;
export const isChargerKw = (v: unknown): v is number => between(v, 1, 22);
export const isStayMin = (v: unknown): v is number => between(v, 5, 1440);

function cleanPlace(p: Place, fallback: string, canStay = false): Place {
  const out: Place = { lat: p.lat, lng: p.lng, label: String(p.label ?? "").slice(0, 160) || fallback };
  if (isChargerKw(p.charger?.kw)) out.charger = { kw: p.charger.kw };
  if (canStay && isStayMin(p.stayMin)) out.stayMin = Math.round(p.stayMin);
  if (canStay && p.overnight === true) out.overnight = true;
  return out;
}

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
    via: (Array.isArray(r.via) ? r.via : []).filter(isPlace).slice(0, 8).map((p) => cleanPlace(p, "Via", true)),
    departAt: r.departAt.slice(0, 16),
    garageId: car.id,
    brief: normaliseBrief(r.brief),
    overrides: cleanOverrides(r.overrides),
  };
}

const shortName = (label: string) => label.split(",")[0].trim().slice(0, 40);

export const newShareToken = () => randomBytes(24).toString("base64url");

/** The trip's token, made now for a trip saved before every trip had one. */
export function ensureShareToken(tripId: number): string {
  db().prepare("UPDATE trips SET share_token = ? WHERE id = ? AND share_token IS NULL").run(newShareToken(), tripId);
  const row = db().prepare("SELECT share_token AS token FROM trips WHERE id = ?").get(tripId) as { token: string };
  return row.token;
}

/** Records that the owner has sent the link to someone. */
export function markLinkShared(userId: number, tripId: number): void {
  db()
    .prepare(
      `UPDATE trips SET shared_at = datetime('now')
       WHERE id = ? AND user_id = ? AND visibility <> 'private' AND shared_at IS NULL`,
    )
    .run(tripId, userId);
}

/**
 * Drops the oldest trips beyond the limit that nobody else is relying on:
 * private ones, and link-only ones whose link was never sent (no `shared_at`,
 * no ratings, no comments). Listed and sent plans are kept until removed.
 */
export function pruneTrips(userId: number): void {
  db()
    .prepare(
      `WITH prunable AS (
         SELECT id FROM trips t WHERE user_id = ? AND (
           visibility = 'private' OR (
             visibility = 'link' AND shared_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM trip_ratings r WHERE r.trip_id = t.id)
             AND NOT EXISTS (SELECT 1 FROM trip_comments c WHERE c.trip_id = t.id)
           )
         )
       )
       DELETE FROM trips WHERE id IN (SELECT id FROM prunable ORDER BY id DESC LIMIT -1 OFFSET ?)`,
    )
    .run(userId, KEEP_PRIVATE_TRIPS);
}

/**
 * Battery level to arrive with. Normally the brief's buffer, but where the car
 * can charge on arrival a small reserve is enough, unless the traveller asked
 * for a specific level.
 */
export function arrivalReserve(
  request: Pick<TripRequest, "destination" | "overrides">,
  fromBrief: Partial<TripSettings>,
): Partial<TripSettings> {
  if (!request.destination.charger || request.overrides.destinationMinSoc !== undefined) return {};
  return { destinationMinSoc: (fromBrief.hardFloorSoc ?? DEFAULT_SETTINGS.hardFloorSoc) + 5 };
}

/** Plans a trip from a brief and saves it to the user's trips. */
export async function runTrip(userId: number, request: TripRequest): Promise<PlannedTrip> {
  const car = listGarage(userId).find((c) => c.id === request.garageId);
  if (!car) throw new Error("That car is no longer in your garage.");
  const derived = briefToSettings(request.brief);
  const reserve = arrivalReserve(request, derived.settings);
  const because = reserve.destinationMinSoc
    ? [...derived.because, `You can charge at the destination, so arriving with ${reserve.destinationMinSoc}% is enough`]
    : derived.because;
  const result = await planRoutes({
    origin: request.origin,
    destination: request.destination,
    via: request.via,
    vehicle: car.vehicle,
    settings: {
      ...derived.settings,
      ...reserve,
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
    // Kept so a shared plan can still name the car after it leaves the garage.
    carName: vehicleName(car.vehicle),
  };
  // Anyone with the link can view it from the start; the exact ends stay hidden.
  const shareToken = newShareToken();
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO trips (user_id, title, request_json, result_json, summary_json, share_token, visibility)
       VALUES (?, ?, ?, ?, ?, ?, 'link')`,
    )
    .run(userId, title, JSON.stringify(request), JSON.stringify({ result, because }), JSON.stringify(summary), shareToken);
  pruneTrips(userId);
  return {
    id: Number(lastInsertRowid),
    title,
    request,
    result,
    because,
    createdAt: new Date().toISOString(),
    shareToken,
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
    shareToken: ensureShareToken(r.id),
  };
}

/** Removes a trip; the database removes its ratings and comments with it. */
export function deleteTrip(userId: number, id: number): void {
  db().prepare("DELETE FROM trips WHERE user_id = ? AND id = ?").run(userId, id);
}
