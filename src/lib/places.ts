import { db } from "./db";
import type { Place } from "./trips";

/** A place the traveller has named, such as Home, Work or Village house. */
export interface SavedPlace extends Place {
  id: number;
  name: string;
}

const MAX_PLACES = 20;

export function listPlaces(userId: number): SavedPlace[] {
  return db()
    .prepare("SELECT id, name, label, lat, lng FROM saved_places WHERE user_id = ? ORDER BY id")
    .all(userId) as SavedPlace[];
}

/** Saves a place under a name; saving the same name again replaces it. */
export function addPlace(userId: number, rawName: string, place: Place): SavedPlace[] {
  const name = rawName.trim().slice(0, 30);
  if (!name) throw new Error("Give the place a name, such as Home.");
  if (
    typeof place?.lat !== "number" ||
    typeof place?.lng !== "number" ||
    Math.abs(place.lat) > 90 ||
    Math.abs(place.lng) > 180
  )
    throw new Error("Choose the place from the search results first.");
  const existing = listPlaces(userId);
  const same = existing.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (!same && existing.length >= MAX_PLACES)
    throw new Error(`You can save up to ${MAX_PLACES} places. Remove one first.`);
  if (same) db().prepare("DELETE FROM saved_places WHERE user_id = ? AND id = ?").run(userId, same.id);
  db()
    .prepare("INSERT INTO saved_places (user_id, name, label, lat, lng) VALUES (?, ?, ?, ?, ?)")
    .run(userId, name, String(place.label ?? name).slice(0, 160), place.lat, place.lng);
  return listPlaces(userId);
}

export function removePlace(userId: number, id: number): SavedPlace[] {
  db().prepare("DELETE FROM saved_places WHERE user_id = ? AND id = ?").run(userId, id);
  return listPlaces(userId);
}
