"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { currentUser, endSession, hashPassword, startSession, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { addCar, removeCar, saveBrief, setDefaultCar } from "@/lib/garage";
import { normaliseBrief, type TripBrief } from "@/lib/planner/brief";
import { addPlace, removePlace, type SavedPlace } from "@/lib/places";
import { deleteTrip, type Place } from "@/lib/trips";
import { getVehicle } from "@/lib/vehicles/catalog";

export interface FormState {
  error?: string;
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();

export async function signUp(_prev: FormState, form: FormData): Promise<FormState> {
  const name = text(form, "name");
  const email = text(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "");
  if (name.length < 2) return { error: "Enter your name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  if (password.length < 8) return { error: "Use a password of at least 8 characters." };
  if (db().prepare("SELECT 1 FROM users WHERE email = ?").get(email))
    return { error: "An account with this email already exists. Sign in instead." };
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)")
    .run(email, name, hashPassword(password));
  await startSession(Number(lastInsertRowid));
  redirect("/garage");
}

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const email = text(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "");
  const row = db().prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as
    | { id: number; password_hash: string }
    | undefined;
  if (!row || !verifyPassword(password, row.password_hash))
    return { error: "That email and password do not match an account." };
  await startSession(row.id);
  redirect("/");
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/login");
}

export async function addCarAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await currentUser();
  if (!user) redirect("/login");
  const vehicleId = text(form, "vehicleId");
  if (!getVehicle(vehicleId)) return { error: "Choose a car from the list." };
  const range = Number(text(form, "observedRangeKm")) || undefined;
  const speed = Number(text(form, "observedSpeedKmh")) || undefined;
  if (range !== undefined && (range < 80 || range > 900))
    return { error: "Observed range should be between 80 and 900 km." };
  addCar(user.id, {
    vehicleId,
    nickname: text(form, "nickname") || undefined,
    observedRangeKm: range,
    observedSpeedKmh: range ? (speed ?? 90) : undefined,
  });
  revalidatePath("/garage");
  return {};
}

export async function setDefaultCarAction(form: FormData): Promise<void> {
  const user = await currentUser();
  if (!user) redirect("/login");
  setDefaultCar(user.id, Number(form.get("id")));
  revalidatePath("/garage");
}

export async function removeCarAction(form: FormData): Promise<void> {
  const user = await currentUser();
  if (!user) redirect("/login");
  removeCar(user.id, Number(form.get("id")));
  revalidatePath("/garage");
}

/** Saves the brief used as the starting point for every new trip. */
export async function saveBriefAction(brief: TripBrief): Promise<void> {
  const user = await currentUser();
  if (!user) redirect("/login");
  saveBrief(user.id, normaliseBrief(brief));
}

export async function deleteTripAction(form: FormData): Promise<void> {
  const user = await currentUser();
  if (!user) redirect("/login");
  deleteTrip(user.id, Number(form.get("id")));
  revalidatePath("/trips");
}

/** Saves a named place such as Home or Work and returns the updated list. */
export async function addPlaceAction(name: string, place: Place): Promise<{ places?: SavedPlace[]; error?: string }> {
  const user = await currentUser();
  if (!user) redirect("/login");
  try {
    return { places: addPlace(user.id, name, place) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save that place." };
  }
}

export async function removePlaceAction(id: number): Promise<SavedPlace[]> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return removePlace(user.id, id);
}
