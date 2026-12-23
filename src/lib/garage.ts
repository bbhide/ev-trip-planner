import { deleteCarPhoto, findCarPhoto } from "./car-photos";
import { db } from "./db";
import { calibrationFromObservedRange } from "./planner/energy";
import { DEFAULT_BRIEF, normaliseBrief, type TripBrief } from "./planner/brief";
import type { Vehicle } from "./planner/types";
import { getVehicle } from "./vehicles/catalog";

export interface GarageCar {
  id: number;
  vehicleId: string;
  nickname: string | null;
  observedRangeKm: number | null;
  observedSpeedKmh: number | null;
  isDefault: boolean;
  vehicle: Vehicle;
  /** Consumption multiplier derived from the owner's observed range. */
  calibration: number;
  /** The owner has uploaded a photo of this car. */
  hasPhoto: boolean;
}

interface Row {
  id: number;
  vehicle_id: string;
  nickname: string | null;
  observed_range_km: number | null;
  observed_speed_kmh: number | null;
  is_default: number;
}

export function listGarage(userId: number): GarageCar[] {
  const rows = db()
    .prepare("SELECT * FROM garage WHERE user_id = ? ORDER BY is_default DESC, id")
    .all(userId) as Row[];
  return rows.flatMap((r) => {
    const vehicle = getVehicle(r.vehicle_id);
    if (!vehicle) return [];
    return {
      id: r.id,
      vehicleId: r.vehicle_id,
      nickname: r.nickname,
      observedRangeKm: r.observed_range_km,
      observedSpeedKmh: r.observed_speed_kmh,
      isDefault: !!r.is_default,
      vehicle,
      calibration: r.observed_range_km
        ? calibrationFromObservedRange(vehicle, r.observed_range_km, r.observed_speed_kmh ?? 90)
        : 1,
      hasPhoto: findCarPhoto(r.id) !== null,
    };
  });
}

export function addCar(
  userId: number,
  car: { vehicleId: string; nickname?: string; observedRangeKm?: number; observedSpeedKmh?: number },
): void {
  const first = !db().prepare("SELECT 1 FROM garage WHERE user_id = ?").get(userId);
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO garage (user_id, vehicle_id, nickname, observed_range_km, observed_speed_kmh, is_default)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      car.vehicleId,
      car.nickname || null,
      car.observedRangeKm ?? null,
      car.observedSpeedKmh ?? null,
      first ? 1 : 0,
    );
  // Ids can be reused, so make sure no earlier car's photo is waiting.
  deleteCarPhoto(Number(lastInsertRowid));
}

export function setDefaultCar(userId: number, id: number): void {
  const tx = db().transaction(() => {
    db().prepare("UPDATE garage SET is_default = 0 WHERE user_id = ?").run(userId);
    db().prepare("UPDATE garage SET is_default = 1 WHERE user_id = ? AND id = ?").run(userId, id);
  });
  tx();
}

export function removeCar(userId: number, id: number): void {
  const { changes } = db().prepare("DELETE FROM garage WHERE user_id = ? AND id = ?").run(userId, id);
  if (changes) deleteCarPhoto(id);
  const anyDefault = db().prepare("SELECT 1 FROM garage WHERE user_id = ? AND is_default = 1").get(userId);
  if (!anyDefault) {
    db()
      .prepare(
        "UPDATE garage SET is_default = 1 WHERE id = (SELECT id FROM garage WHERE user_id = ? ORDER BY id LIMIT 1)",
      )
      .run(userId);
  }
}

/** The brief a user last planned with, reused as their starting point. */
export function loadBrief(userId: number): TripBrief {
  const row = db().prepare("SELECT json FROM prefs WHERE user_id = ?").get(userId) as
    | { json: string }
    | undefined;
  if (!row) return DEFAULT_BRIEF;
  try {
    return normaliseBrief((JSON.parse(row.json) as { brief?: unknown }).brief);
  } catch {
    return DEFAULT_BRIEF;
  }
}

export function saveBrief(userId: number, brief: TripBrief): void {
  db()
    .prepare("INSERT OR REPLACE INTO prefs (user_id, json) VALUES (?, ?)")
    .run(userId, JSON.stringify({ brief }));
}
