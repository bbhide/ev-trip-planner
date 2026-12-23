"use client";

import { useState, useTransition } from "react";
import { LinkIcon } from "./icons";
import { Sheet } from "./sheet";
import { linkCopiedAction, setSharingAction } from "@/app/actions";
import type { ShareState, Visibility } from "@/lib/sharing";

const CHOICES: { value: Visibility; label: string; hint: string }[] = [
  { value: "private", label: "Only me", hint: "Nobody else can open it" },
  { value: "link", label: "Anyone with the link", hint: "People you send it to can rate and suggest" },
  { value: "public", label: "Listed in Explore for everyone", hint: "Other travellers can find it" },
];

const linkTo = (token: string) => `${location.origin}/t/${token}`;

/** The owner's one-tap copy, beside Share. */
export function CopyLinkButton({
  tripId,
  state,
  onBlocked,
}: {
  tripId: number;
  state: ShareState;
  /** Nobody else can open it, or the browser would not copy: show the sharing sheet. */
  onBlocked: () => void;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    if (state.visibility === "private") return onBlocked();
    try {
      await navigator.clipboard.writeText(linkTo(state.token));
      setCopied(true);
      void linkCopiedAction(tripId);
    } catch {
      onBlocked();
    }
  }

  return (
    <button type="button" className="btn-quiet is-wide" onClick={copy}>
      <LinkIcon /> <span aria-live="polite">{copied ? "Link copied" : "Copy link"}</span>
    </button>
  );
}

/** Who can see a plan, and the link to send. Every change is saved at once. */
export function ShareSheet({
  tripId,
  state,
  onState,
  onClose,
}: {
  tripId: number;
  state: ShareState;
  onState: (state: ShareState) => void;
  onClose: () => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  // The sheet only opens after a tap, so there is always a window here.
  const url = linkTo(state.token);
  const closed = state.visibility === "private";

  function save(next: { visibility: Visibility; hideEnds: boolean }) {
    start(async () => {
      try {
        const result = await setSharingAction(tripId, next);
        if (!result.ok) return setError(result.error);
        setError("");
        setCopied(false);
        onState({ token: result.token, visibility: result.visibility, hideEnds: result.hideEnds });
      } catch {
        setError("Could not save. Check your connection and try again.");
      }
    });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setError("");
      void linkCopiedAction(tripId);
    } catch {
      setError("Your browser would not copy the link. Select the address above and copy it yourself.");
    }
  }

  return (
    <Sheet title="Share this plan" onClose={onClose}>
      {CHOICES.map((c) => (
        <button
          key={c.value}
          type="button"
          className="choice"
          aria-pressed={state.visibility === c.value}
          disabled={pending}
          onClick={() => save({ visibility: c.value, hideEnds: state.hideEnds })}
        >
          <span>
            <strong>{c.label}</strong>
            <span>{c.hint}</span>
          </span>
          <i />
        </button>
      ))}
      <p className="hint" style={{ margin: "0 4px 14px" }}>
        A plan listed in Explore shows your travel dates and how many people are travelling.
      </p>

      <button
        type="button"
        className="choice is-toggle"
        aria-pressed={state.hideEnds}
        disabled={pending}
        onClick={() => save({ visibility: state.visibility, hideEnds: !state.hideEnds })}
      >
        <span>
          <strong>Hide my exact start and end</strong>
          <span>The map and place names are trimmed to the neighbourhood.</span>
        </span>
        <i />
      </button>

      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}

      <div className={`share-link ${closed ? "is-closed" : ""}`}>
        <label htmlFor="share-url">Link to this plan</label>
        <input
          id="share-url"
          type="text"
          readOnly
          value={url}
          onFocus={(e) => e.target.select()}
          onCopy={() => void linkCopiedAction(tripId)}
        />
        <button type="button" className="btn is-wide" style={{ marginTop: 8 }} onClick={copy} disabled={pending || closed}>
          Copy link
        </button>
        <p className="hint" role="status" style={{ marginTop: 6 }}>
          {closed ? "Nobody else can open this link while the plan is set to Only me." : copied ? "Link copied." : ""}
        </p>
      </div>
    </Sheet>
  );
}
