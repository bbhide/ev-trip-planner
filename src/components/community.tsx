"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { StarIcon } from "./icons";
import { addCommentAction, deleteCommentAction, rateTripAction } from "@/app/actions";
import { postedOn } from "@/lib/format";
import { COMMENT_KINDS, COMMENT_MAX, COMMENT_MIN, STOP_LABEL_MAX, type CommentKind } from "@/lib/share-types";
import type { SharedComment, TripRating } from "@/lib/sharing";

const OFFLINE = "Could not reach the server. Check your connection and try again.";

function Rating({ token, initial, canRate }: { token: string; initial: TripRating; canRate: boolean }) {
  const [rating, setRating] = useState(initial);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  function rate(stars: number) {
    start(async () => {
      try {
        const result = await rateTripAction(token, stars);
        if (!result.ok) return setError(result.error);
        setRating(result.rating);
        setError("");
      } catch {
        setError(OFFLINE);
      }
    });
  }

  return (
    <div className="panel">
      <p>
        {rating.average === null ? (
          <strong>Not rated yet</strong>
        ) : (
          <>
            <strong>{rating.average.toFixed(1)} out of 5</strong>{" "}
            <span className="muted">
              from {rating.count} {rating.count === 1 ? "rating" : "ratings"}
            </span>
          </>
        )}
      </p>
      {canRate ? (
        <>
          <div className="stars" role="group" aria-label="Your rating">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                className={n <= (rating.mine ?? 0) ? "is-on" : ""}
                aria-pressed={rating.mine === n}
                aria-label={`Rate ${n} out of 5`}
                disabled={pending}
                onClick={() => rate(n)}
              >
                <StarIcon />
              </button>
            ))}
          </div>
          <p className="hint">{rating.mine ? "Your rating. Tap another star to change it." : "Tap a star to rate."}</p>
        </>
      ) : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Ratings, suggestions and comments under a shared plan. */
export function Community({
  token,
  signedIn,
  isOwner,
  rating,
  initialComments,
  stops,
}: {
  token: string;
  signedIn: boolean;
  isOwner: boolean;
  rating: TripRating;
  initialComments: SharedComment[];
  /** Charging stops of the route on screen. */
  stops: { name: string; km: number }[];
}) {
  const [comments, setComments] = useState(initialComments);
  const [kind, setKind] = useState<CommentKind>("comment");
  const [stop, setStop] = useState("");
  const [body, setBody] = useState("");
  const [postError, setPostError] = useState("");
  const [deleteError, setDeleteError] = useState<{ id: number; message: string } | null>(null);
  const [posting, startPost] = useTransition();
  const [deleting, startDelete] = useTransition();

  const stopLabels = [
    ...new Set(
      stops.map((s) => {
        const at = `, km ${Math.round(s.km)}`;
        return `${s.name.slice(0, STOP_LABEL_MAX - at.length)}${at}`;
      }),
    ),
  ];
  // Looking at another route changes the list, so drop a choice that left it.
  const chosenStop = stopLabels.includes(stop) ? stop : "";

  function post(e: React.FormEvent) {
    e.preventDefault();
    startPost(async () => {
      try {
        const result = await addCommentAction(token, { kind, body, stopLabel: chosenStop || null });
        if (!result.ok) return setPostError(result.error);
        setComments((list) => [result.comment, ...list.filter((c) => c.id !== result.comment.id)]);
        setBody("");
        setStop("");
        setKind("comment");
        setPostError("");
      } catch {
        setPostError(OFFLINE);
      }
    });
  }

  function remove(id: number) {
    startDelete(async () => {
      try {
        const result = await deleteCommentAction(token, id);
        if (!result.ok) return setDeleteError({ id, message: result.error });
        setComments((list) => list.filter((c) => c.id !== id));
        setDeleteError(null);
      } catch {
        setDeleteError({ id, message: OFFLINE });
      }
    });
  }

  return (
    <section className="community" aria-label="Ratings and suggestions">
      <h2 className="section-title">Rating</h2>
      <Rating token={token} initial={rating} canRate={signedIn && !isOwner} />

      <h2 className="section-title">Suggestions and comments</h2>
      {signedIn ? (
        <form className="panel" onSubmit={post}>
          <span className="label" id="kind-label">
            What is it about
          </span>
          <div className="kinds" role="group" aria-labelledby="kind-label">
            {(Object.keys(COMMENT_KINDS) as CommentKind[]).map((k) => (
              <button key={k} type="button" className="btn-quiet" aria-pressed={kind === k} onClick={() => setKind(k)}>
                {COMMENT_KINDS[k]}
              </button>
            ))}
          </div>
          {stopLabels.length > 0 ? (
            <div className="field">
              <label htmlFor="about-stop">
                About which stop <span className="hint">optional</span>
              </label>
              <select id="about-stop" value={chosenStop} onChange={(e) => setStop(e.target.value)}>
                <option value="">No particular stop</option>
                {stopLabels.map((label) => (
                  <option key={label} value={label}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          <label htmlFor="comment-body">Your suggestion or comment</label>
          <textarea
            id="comment-body"
            rows={4}
            maxLength={COMMENT_MAX}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <p className="hint" style={{ textAlign: "right" }}>
            {body.length} of {COMMENT_MAX}
          </p>
          {postError ? (
            <p className="error" role="alert">
              {postError}
            </p>
          ) : null}
          <button type="submit" className="btn is-wide" disabled={posting || body.trim().length < COMMENT_MIN}>
            {posting ? "Posting…" : kind === "comment" ? "Post comment" : "Post suggestion"}
          </button>
        </form>
      ) : (
        <Link href={`/login?next=/t/${token}`} className="btn is-wide">
          Sign in to rate or suggest
        </Link>
      )}

      {comments.length === 0 ? (
        <p className="hint" style={{ margin: "12px 4px" }}>
          No suggestions or comments yet.
        </p>
      ) : (
        <ul className="comments">
          {comments.map((c) => (
            <li key={c.id}>
              <div className="tags">
                <span className="tag is-dark">{COMMENT_KINDS[c.kind]}</span>
                {c.stopLabel ? <span className="tag">{c.stopLabel}</span> : null}
              </div>
              <p className="comment-body">{c.body}</p>
              <div className="comment-foot">
                <span className="hint">
                  {c.author}, {postedOn(c.createdAt)}
                </span>
                {c.canDelete ? (
                  <button
                    type="button"
                    className="btn-quiet"
                    disabled={deleting}
                    onClick={() => remove(c.id)}
                    aria-label={`Delete comment by ${c.author}`}
                  >
                    Delete
                  </button>
                ) : null}
              </div>
              {deleteError?.id === c.id ? (
                <p className="error" role="alert">
                  {deleteError.message}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
