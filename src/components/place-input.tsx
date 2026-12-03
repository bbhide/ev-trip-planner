"use client";

import { useRef, useState } from "react";

export interface Place {
  label: string;
  lat: number;
  lng: number;
}

/** Text box that searches for places and resolves to one with coordinates. */
export function PlaceInput({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
  placeholder?: string;
}) {
  // While a place is chosen the box shows its name; otherwise what was typed.
  const [typed, setTyped] = useState("");
  const text = value ? value.label : typed;
  const [matches, setMatches] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function search(q: string) {
    setTyped(q);
    if (value) onChange(null);
    clearTimeout(timer.current);
    if (q.trim().length < 3) {
      setMatches([]);
      return;
    }
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/places?q=${encodeURIComponent(q)}`);
        const data = (await res.json()) as { places?: Place[]; error?: string };
        setProblem(data.error ?? "");
        setMatches(data.places ?? []);
        setOpen(true);
      } catch {
        setProblem("Place search is unavailable right now.");
      }
    }, 350);
  }

  return (
    <div className="field place">
      <label htmlFor={id}>
        {label} {value ? <span className="place-set">located</span> : null}
      </label>
      <input
        id={id}
        type="text"
        value={text}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => search(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
      />
      {problem ? <p className="hint">{problem}</p> : null}
      {open && !value && matches.length > 0 ? (
        <div className="place-list">
          {matches.map((m) => (
            <button
              key={`${m.lat},${m.lng},${m.label}`}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange(m);
                setOpen(false);
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
      ) : null}
      {open && !value && text.trim().length >= 3 && matches.length === 0 && !problem ? (
        <p className="hint">No match yet. Try a town name, or enter coordinates as lat, lng.</p>
      ) : null}
    </div>
  );
}
