"use client";

import { useEffect, useRef, useState } from "react";
import { Sheet } from "./sheet";
import type { Place } from "@/lib/trips";

const looksLikeMapsLink = (text: string) => /google\.[a-z.]+\/maps|maps\.app\.goo\.gl/i.test(text);

/**
 * Full-height search for one place. Pasting a Google Maps directions link
 * here fills the whole trip instead.
 */
export function PlaceSheet({
  title,
  onPick,
  onTrip,
  onClose,
}: {
  title: string;
  onPick: (place: Place) => void;
  /** Called with every stop when a directions link was pasted. */
  onTrip: (stops: Place[]) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [matches, setMatches] = useState<Place[]>([]);
  const [note, setNote] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    input.current?.focus();
    return () => clearTimeout(timer.current);
  }, []);

  function search(q: string) {
    setText(q);
    setNote("");
    clearTimeout(timer.current);
    if (q.trim().length < 3) {
      setMatches([]);
      return;
    }
    timer.current = setTimeout(async () => {
      try {
        if (looksLikeMapsLink(q)) {
          const res = await fetch("/api/places", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ link: q }),
          });
          const data = (await res.json()) as { stops?: Place[]; error?: string };
          if (data.stops) onTrip(data.stops);
          else setNote(data.error ?? "Could not read that link.");
          return;
        }
        const res = await fetch(`/api/places?q=${encodeURIComponent(q)}`);
        const data = (await res.json()) as { places?: Place[]; error?: string };
        setMatches(data.places ?? []);
        setNote(data.error ?? (data.places?.length ? "" : "No match. Try a town name, or coordinates as lat, lng."));
      } catch {
        setNote("Place search is unavailable right now.");
      }
    }, 350);
  }

  return (
    <Sheet title={title} onClose={onClose} tall>
      <input
        ref={input}
        type="search"
        value={text}
        placeholder="Town, landmark or a Google Maps link"
        autoComplete="off"
        aria-label={title}
        onChange={(e) => search(e.target.value)}
      />
      {note ? <p className="hint" style={{ marginTop: 10 }}>{note}</p> : null}
      <div className="results" style={{ marginTop: 6 }}>
        {matches.map((m) => {
          const [name, ...rest] = m.label.split(", ");
          return (
            <button key={`${m.lat},${m.lng},${m.label}`} type="button" onClick={() => onPick(m)}>
              <strong>{name}</strong>
              {rest.length ? <span>{rest.join(", ")}</span> : null}
            </button>
          );
        })}
      </div>
      {matches.length === 0 && !note ? (
        <p className="hint" style={{ marginTop: 14 }}>
          Paste a Google Maps directions link to fill in the start, destination and any stops in
          one go.
        </p>
      ) : null}
    </Sheet>
  );
}
