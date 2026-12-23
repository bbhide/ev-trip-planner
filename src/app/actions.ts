"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { currentUser, endSession, hashPassword, startSession, verifyPassword } from "@/lib/auth";
import { db } from "@/lib/db";
import { addCar, removeCar, saveBrief, setDefaultCar } from "@/lib/garage";
import { normalisePhone, PHONE_ERROR } from "@/lib/phone";
import { normaliseBrief, type TripBrief } from "@/lib/planner/brief";
import { addPlace, removePlace, setPlaceCharger, type SavedPlace } from "@/lib/places";
import {
  addComment,
  deleteComment,
  rateTrip,
  setSharing,
  sharedReturnPath,
  ShareError,
  type NewComment,
  type SharedComment,
  type ShareState,
  type TripRating,
  type Visibility,
} from "@/lib/sharing";
import { deleteTrip, markLinkShared, type Place } from "@/lib/trips";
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
  const phone = normalisePhone(text(form, "phone"));
  if (!phone) return { error: PHONE_ERROR };
  if (password.length < 8) return { error: "Use a password of at least 8 characters." };
  if (db().prepare("SELECT 1 FROM users WHERE email = ?").get(email))
    return { error: "An account with this email already exists. Sign in instead." };
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO users (email, name, password_hash, phone) VALUES (?, ?, ?, ?)")
    .run(email, name, hashPassword(password), phone);
  await startSession(Number(lastInsertRowid));
  redirect(sharedReturnPath(form.get("next")) ?? "/garage");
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
  redirect(sharedReturnPath(form.get("next")) ?? "/");
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/login");
}

/** Adds or changes the signed-in user's own phone number. */
export async function updatePhoneAction(_prev: FormState, form: FormData): Promise<FormState> {
  const user = await currentUser();
  if (!user) redirect("/login");
  const phone = normalisePhone(text(form, "phone"));
  if (!phone) return { error: PHONE_ERROR };
  db().prepare("UPDATE users SET phone = ? WHERE id = ?").run(phone, user.id);
  revalidatePath("/you");
  return {};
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
  revalidatePath("/explore");
  revalidatePath("/t/[token]", "page");
}

/**
 * Saves a named place such as Home or Work and returns the updated list.
 * `chargerKw` is the traveller's own charger there, 1 to 22 kW.
 */
export async function addPlaceAction(
  name: string,
  place: Place,
  chargerKw?: number | null,
): Promise<{ places?: SavedPlace[]; error?: string }> {
  const user = await currentUser();
  if (!user) redirect("/login");
  try {
    return { places: addPlace(user.id, name, place, chargerKw) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save that place." };
  }
}

export async function removePlaceAction(id: number): Promise<SavedPlace[]> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return removePlace(user.id, id);
}

/** Sets the traveller's own charger at a saved place (1 to 22 kW), or clears it with null. */
export async function setPlaceChargerAction(id: number, kw: number | null): Promise<SavedPlace[]> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return setPlaceCharger(user.id, id, kw);
}

/** Sharing actions report failures as a value, so the page can show them in place. */
export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function shareAction<T>(signInTo: string, run: (userId: number) => T): Promise<ActionResult<T>> {
  const user = await currentUser();
  // No redirect: a visitor on a shared page should keep what they typed.
  if (!user) return { ok: false, error: `Sign in to ${signInTo}.` };
  try {
    const data = run(user.id);
    revalidatePath("/t/[token]", "page");
    revalidatePath("/explore");
    revalidatePath("/trips");
    return { ok: true, ...data };
  } catch (err) {
    if (err instanceof ShareError) return { ok: false, error: err.message };
    console.error(err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

export async function setSharingAction(
  tripId: number,
  input: { visibility: Visibility; hideEnds: boolean },
): Promise<ActionResult<ShareState>> {
  return shareAction("share this plan", (userId) =>
    setSharing(userId, tripId, { visibility: input?.visibility, hideEnds: input?.hideEnds }),
  );
}

/** Called when the owner copies a plan's link, so the plan is kept for whoever receives it. */
export async function linkCopiedAction(tripId: number): Promise<void> {
  const user = await currentUser();
  if (user) markLinkShared(user.id, tripId);
}

export async function rateTripAction(token: string, stars: number): Promise<ActionResult<{ rating: TripRating }>> {
  return shareAction("rate this plan", (userId) => ({ rating: rateTrip(token, userId, stars) }));
}

export async function addCommentAction(
  token: string,
  input: NewComment,
): Promise<ActionResult<{ comment: SharedComment }>> {
  return shareAction("comment on this plan", (userId) => ({ comment: addComment(token, userId, input) }));
}

/** `token` is the page the comment is on; the comment id alone decides what is removed. */
export async function deleteCommentAction(token: string, commentId: number): Promise<ActionResult> {
  void token;
  return shareAction("remove a comment", (userId) => {
    deleteComment(userId, commentId);
    return {};
  });
}
