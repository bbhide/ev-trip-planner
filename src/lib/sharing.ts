import { db } from "./db";
import { listGarage } from "./garage";
import { sanitiseTrip, sharedTitle } from "./share-sanitise";
import {
  COMMENT_KINDS,
  COMMENT_MAX,
  COMMENT_MIN,
  STOP_LABEL_MAX,
  type CommentKind,
  type Visibility,
} from "./share-types";
import { ensureShareToken, getTrip, type PlannedTrip, type TripCard, type TripRequest } from "./trips";
import { vehicleName } from "./vehicles/catalog";

/**
 * Sharing trips by URL, the public list, ratings and comments.
 *
 * Server only. Client components may import types from here, but must import
 * the COMMENT_KINDS labels and length limits from "./share-types".
 *
 * All timestamps returned here are ISO 8601 in UTC ("2026-12-05T06:00:00Z").
 */

export { sanitiseTrip } from "./share-sanitise";
export { COMMENT_KINDS, type CommentKind, type Visibility } from "./share-types";

/** An error whose message is written for the user. Anything else is a bug. */
export class ShareError extends Error {}

export interface ShareState {
  /** The page is /t/<token>. */
  token: string;
  visibility: Visibility;
  /** True when the shared copy hides the exact start and destination. */
  hideEnds: boolean;
}

export interface SharedComment {
  id: number;
  kind: CommentKind;
  body: string;
  /** The stop the comment is about, when the author named one. */
  stopLabel: string | null;
  /** First name only. */
  author: string;
  createdAt: string;
  /** True when the viewer wrote it or owns the trip. */
  canDelete: boolean;
}

export interface TripRating {
  /** Mean stars to one decimal, or null when nobody has rated. */
  average: number | null;
  count: number;
  /** The viewer's own stars, or null. */
  mine: number | null;
}

export interface SharedTrip {
  token: string;
  title: string;
  /** First name only. */
  ownerName: string;
  isOwner: boolean;
  visibility: Visibility;
  carName: string;
  /** Sanitised for everyone. The owner sees what visitors see, but with the real trip.id. */
  trip: PlannedTrip;
  rating: TripRating;
  /** Newest first. */
  comments: SharedComment[];
}

export interface PublicTripCard {
  token: string;
  title: string;
  ownerName: string;
  carName: string;
  distanceKm: number;
  totalMin: number;
  chargeStops: number;
  feasible: boolean;
  ratingAverage: number | null;
  ratingCount: number;
  commentCount: number;
  sharedAt: string;
}

export interface TripShareSummary {
  visibility: Visibility;
  token: string;
  commentCount: number;
}

const VISIBILITIES: Visibility[] = ["private", "link", "public"];
const COMMENTS_PER_HOUR = 20;
const NOT_SHARED = "This plan is no longer shared.";

interface TripRow {
  id: number;
  user_id: number;
  title: string;
  share_token: string | null;
  visibility: Visibility;
  hide_ends: number;
}

// Names are free text, so someone may have typed an email address.
const firstName = (name: string) => name.trim().split(/[\s@]+/)[0] || "Someone";
/** SQLite's datetime('now') is UTC but does not say so. */
const isoUtc = (sqlite: string) => `${sqlite.replace(" ", "T")}Z`;
const oneDecimal = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

// Server action arguments come from the browser, so a "string" may be anything.
const tripByToken = (token: string) =>
  typeof token === "string" && token
    ? (db().prepare("SELECT * FROM trips WHERE share_token = ?").get(token) as TripRow | undefined)
    : undefined;

/** A trip others may respond to. Unknown and private read the same to the caller. */
function openTrip(token: string): TripRow {
  const row = tripByToken(token);
  if (!row || row.visibility === "private") throw new ShareError(NOT_SHARED);
  return row;
}

/**
 * The model of the car, never its nickname. New trips store it, because the
 * car may leave the garage later; older ones fall back to the garage.
 */
function carNameFor(ownerId: number, garageId: number, stored: string | undefined): string {
  if (stored) return stored;
  const car = listGarage(ownerId).find((c) => c.id === garageId);
  return car ? vehicleName(car.vehicle) : "Electric car";
}

/** The owner's current sharing settings, or null if the trip is not theirs. */
export function getShareState(userId: number, tripId: number): ShareState | null {
  if (!Number.isInteger(tripId)) return null;
  const row = db().prepare("SELECT * FROM trips WHERE id = ? AND user_id = ?").get(tripId, userId) as
    | TripRow
    | undefined;
  return row ? { token: row.share_token ?? ensureShareToken(row.id), visibility: row.visibility, hideEnds: !!row.hide_ends } : null;
}

/**
 * Changes who can see a trip. A trip keeps its token for life, so making it
 * private and shared again revives the same URL along with its ratings and
 * comments.
 */
export function setSharing(
  userId: number,
  tripId: number,
  { visibility, hideEnds }: { visibility: Visibility; hideEnds: boolean },
): ShareState {
  if (!VISIBILITIES.includes(visibility)) throw new ShareError("Choose who can see this plan.");
  const before = getShareState(userId, tripId);
  if (!before) throw new ShareError("Only the person who made this plan can change how it is shared.");
  // Explore sorts "recent" by this, so it moves when a plan is newly listed.
  // Otherwise it only records when the owner first chose to share.
  const listed = visibility === "public" && before.visibility !== "public";
  // Anything but an explicit false hides the ends: the safe side to fail on.
  const hide = hideEnds !== false;
  db()
    .prepare(
      `UPDATE trips SET visibility = ?, hide_ends = ?,
         shared_at = CASE WHEN ? OR (? AND shared_at IS NULL) THEN datetime('now') ELSE shared_at END
       WHERE id = ? AND user_id = ?`,
    )
    .run(visibility, hide ? 1 : 0, listed ? 1 : 0, visibility === "private" ? 0 : 1, tripId, userId);
  return { token: before.token, visibility, hideEnds: hide };
}

function ratingFor(tripId: number, viewerId: number | null): TripRating {
  const all = db()
    .prepare("SELECT AVG(stars) AS average, COUNT(*) AS count FROM trip_ratings WHERE trip_id = ?")
    .get(tripId) as { average: number | null; count: number };
  const mine = db()
    .prepare("SELECT stars FROM trip_ratings WHERE trip_id = ? AND user_id = ?")
    .get(tripId, viewerId) as { stars: number } | undefined;
  return { average: oneDecimal(all.average), count: all.count, mine: mine?.stars ?? null };
}

interface CommentRow {
  id: number;
  user_id: number;
  kind: CommentKind;
  body: string;
  stop_label: string | null;
  created_at: string;
  name: string;
}

const COMMENT_SELECT = `SELECT c.id, c.user_id, c.kind, c.body, c.stop_label, c.created_at, u.name
  FROM trip_comments c JOIN users u ON u.id = c.user_id`;

const toComment = (r: CommentRow, viewerId: number | null, ownerId: number): SharedComment => ({
  id: r.id,
  kind: r.kind,
  body: r.body,
  stopLabel: r.stop_label,
  author: firstName(r.name),
  createdAt: isoUtc(r.created_at),
  canDelete: viewerId !== null && (viewerId === r.user_id || viewerId === ownerId),
});

/**
 * Everything the shared page shows. `viewerId` is null for signed-out
 * visitors. Returns null (show a 404) when the token is unknown, or when the
 * trip is private and the viewer is not its owner.
 */
export function getSharedTrip(token: string, viewerId: number | null): SharedTrip | null {
  const row = tripByToken(token);
  if (!row) return null;
  const isOwner = viewerId !== null && viewerId === row.user_id;
  if (row.visibility === "private" && !isOwner) return null;
  const full = getTrip(row.user_id, row.id);
  if (!full) return null;
  const extra = db()
    .prepare(
      `SELECT u.name, json_extract(t.summary_json, '$.carName') AS carName
       FROM trips t JOIN users u ON u.id = t.user_id WHERE t.id = ?`,
    )
    .get(row.id) as { name: string; carName: string | null };
  const comments = db()
    .prepare(`${COMMENT_SELECT} WHERE c.trip_id = ? ORDER BY c.id DESC`)
    .all(row.id) as CommentRow[];
  const trip = sanitiseTrip(full, !!row.hide_ends);
  return {
    token,
    title: trip.title,
    ownerName: firstName(extra.name),
    isOwner,
    visibility: row.visibility,
    carName: carNameFor(row.user_id, full.request.garageId, extra.carName ?? undefined),
    // The owner needs the id for setSharingAction; nobody else does.
    trip: { ...trip, id: isOwner ? row.id : 0, shareToken: token },
    rating: ratingFor(row.id, viewerId),
    comments: comments.map((c) => toComment(c, viewerId, row.user_id)),
  };
}

const PRIOR_STARS = 3.5;
const PRIOR_COUNT = 5;

/**
 * Popularity of a public trip:
 *
 *   (5 * 3.5 + sum of stars) / (5 + number of ratings)
 *     + min(0.3, 0.1 * ln(1 + people who commented))
 *
 * The first part starts every trip with five imaginary ratings of 3.5, so a
 * single 5-star scores 3.75 while forty averaging 4.6 score 4.48. The second
 * is a small nudge for discussion. It counts people, not comments, and leaves
 * the owner out, so nobody can talk their own plan up the list.
 */
function popularity(starSum: number, ratings: number, commenters: number): number {
  return (
    (PRIOR_COUNT * PRIOR_STARS + starSum) / (PRIOR_COUNT + ratings) +
    Math.min(0.3, 0.1 * Math.log(1 + commenters))
  );
}

/** Trips listed in Explore. `limit` defaults to 30 and is capped at 100. */
export function listPublicTrips(opts: {
  sort: "popular" | "recent";
  query?: string;
  limit?: number;
}): PublicTripCard[] {
  const rows = db()
    .prepare(
      `SELECT t.id, t.user_id, t.title, t.share_token, t.hide_ends, t.request_json, t.summary_json, t.shared_at, u.name,
         (SELECT COALESCE(SUM(stars), 0) FROM trip_ratings r WHERE r.trip_id = t.id) AS starSum,
         (SELECT COUNT(*) FROM trip_ratings r WHERE r.trip_id = t.id) AS ratings,
         (SELECT COUNT(*) FROM trip_comments c WHERE c.trip_id = t.id) AS comments,
         (SELECT COUNT(DISTINCT c.user_id) FROM trip_comments c
            WHERE c.trip_id = t.id AND c.user_id <> t.user_id) AS commenters
       FROM trips t JOIN users u ON u.id = t.user_id
       WHERE t.visibility = 'public'
       ORDER BY t.shared_at DESC, t.id DESC`,
    )
    .all() as (TripRow & {
    request_json: string;
    summary_json: string;
    shared_at: string;
    name: string;
    starSum: number;
    ratings: number;
    comments: number;
    commenters: number;
  })[];

  // Match the title people see, not the stored one. Otherwise searching for a
  // building name would reveal which plan starts there.
  const needle = String(opts.query ?? "").trim().toLowerCase();
  const found = rows
    .map((row) => {
      const request = JSON.parse(row.request_json) as TripRequest;
      return { row, request, title: sharedTitle({ title: row.title, request }, !!row.hide_ends) };
    })
    .filter((x) => x.title.toLowerCase().includes(needle));
  if (opts.sort === "popular") {
    const score = (r: (typeof rows)[number]) => popularity(r.starSum, r.ratings, r.commenters);
    // The sort is stable, so ties stay newest first.
    found.sort((a, b) => score(b.row) - score(a.row));
  }
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 30) || 30));
  return found.slice(0, limit).map(({ row, request, title }) => {
    const s = JSON.parse(row.summary_json) as TripCard & { carName?: string };
    return {
      token: row.share_token!,
      title,
      ownerName: firstName(row.name),
      carName: carNameFor(row.user_id, request.garageId, s.carName),
      distanceKm: s.distanceKm,
      totalMin: s.totalMin,
      chargeStops: s.chargeStops,
      feasible: s.feasible,
      ratingAverage: row.ratings ? oneDecimal(row.starSum / row.ratings) : null,
      ratingCount: row.ratings,
      commentCount: row.comments,
      sharedAt: isoUtc(row.shared_at),
    };
  });
}

/** Rates a shared trip 1 to 5; rating again replaces the earlier stars. */
export function rateTrip(token: string, userId: number, stars: number): TripRating {
  const trip = openTrip(token);
  if (trip.user_id === userId) throw new ShareError("You cannot rate your own plan.");
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw new ShareError("Choose from 1 to 5 stars.");
  db()
    .prepare(
      `INSERT INTO trip_ratings (trip_id, user_id, stars) VALUES (?, ?, ?)
       ON CONFLICT (trip_id, user_id) DO UPDATE SET stars = excluded.stars, created_at = datetime('now')`,
    )
    .run(trip.id, userId, stars);
  return ratingFor(trip.id, userId);
}

export interface NewComment {
  kind: CommentKind;
  body: string;
  stopLabel?: string | null;
}

/** Adds a comment or suggestion. The trip's owner may comment too. */
export function addComment(token: string, userId: number, input: NewComment): SharedComment {
  const trip = openTrip(token);
  const kind = input?.kind;
  if (typeof kind !== "string" || !Object.hasOwn(COMMENT_KINDS, kind))
    throw new ShareError("Choose what kind of suggestion this is.");
  const body = typeof input.body === "string" ? input.body.trim() : "";
  if (body.length < COMMENT_MIN) throw new ShareError("Write a few words first.");
  if (body.length > COMMENT_MAX) throw new ShareError(`Keep it under ${COMMENT_MAX} characters.`);
  const stopLabel = typeof input.stopLabel === "string" ? input.stopLabel.trim() : "";
  if (stopLabel.length > STOP_LABEL_MAX)
    throw new ShareError(`Keep the stop name under ${STOP_LABEL_MAX} characters.`);
  const { n } = db()
    .prepare("SELECT COUNT(*) AS n FROM trip_comments WHERE user_id = ? AND created_at > datetime('now', '-1 hour')")
    .get(userId) as { n: number };
  if (n >= COMMENTS_PER_HOUR)
    throw new ShareError("You have posted a lot of comments in the last hour. Try again later.");
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO trip_comments (trip_id, user_id, kind, body, stop_label) VALUES (?, ?, ?, ?, ?)")
    .run(trip.id, userId, kind, body, stopLabel || null);
  const row = db().prepare(`${COMMENT_SELECT} WHERE c.id = ?`).get(lastInsertRowid) as CommentRow;
  return toComment(row, userId, trip.user_id);
}

/** Removes a comment. Allowed for its author and for the trip's owner. */
export function deleteComment(userId: number, commentId: number): void {
  const row = Number.isInteger(commentId)
    ? (db()
        .prepare(
          `SELECT c.user_id AS author, t.user_id AS owner
           FROM trip_comments c JOIN trips t ON t.id = c.trip_id WHERE c.id = ?`,
        )
        .get(commentId) as { author: number; owner: number } | undefined)
    : undefined;
  if (!row) throw new ShareError("That comment has already been removed.");
  if (userId !== row.author && userId !== row.owner)
    throw new ShareError("You can only remove your own comments, or comments on your own plans.");
  db().prepare("DELETE FROM trip_comments WHERE id = ?").run(commentId);
}

/** Sharing details for every trip the user owns, keyed by trip id. */
export function tripShareSummaries(userId: number): Record<number, TripShareSummary> {
  const missing = db().prepare("SELECT id FROM trips WHERE user_id = ? AND share_token IS NULL").all(userId) as {
    id: number;
  }[];
  for (const { id } of missing) ensureShareToken(id);
  const rows = db()
    .prepare(
      `SELECT t.id, t.visibility, t.share_token AS token,
         (SELECT COUNT(*) FROM trip_comments c WHERE c.trip_id = t.id) AS commentCount
       FROM trips t WHERE t.user_id = ?`,
    )
    .all(userId) as ({ id: number } & TripShareSummary)[];
  return Object.fromEntries(rows.map(({ id, ...rest }) => [id, rest]));
}

/**
 * Where to go after signing in, from the form's hidden `next` field. Only a
 * shared trip page is accepted, so a crafted link cannot send someone who has
 * just signed in to another site.
 */
export function sharedReturnPath(next: unknown): string | null {
  return typeof next === "string" && /^\/t\/[A-Za-z0-9_-]+$/.test(next) ? next : null;
}
