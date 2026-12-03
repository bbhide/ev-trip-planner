"use client";

import { useState } from "react";
import { Sheet } from "./sheet";
import { pc } from "@/lib/format";
import type { PlannedTrip } from "@/lib/trips";

const short = (label: string) => label.split(",")[0];

/** Day after the given local stamp, at 6 am. */
function nextMorning(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.toISOString().slice(0, 10)}T06:00`;
}

/**
 * Two questions are all a return journey needs: when you leave, and how much
 * charge you leave with. Everything else is the outward trip reversed.
 */
export function ReturnSheet({
  trip,
  busy,
  error,
  onPlan,
  onClose,
}: {
  trip: PlannedTrip;
  busy: boolean;
  error: string;
  onPlan: (leaveAt: string, startSoc: number) => void;
  onClose: () => void;
}) {
  const best = trip.result.options[0]?.plan;
  const arrival = best?.feasible ? best.summary : null;
  const arriveSoc = Math.round(arrival?.arrivalSoc ?? 50);
  const [leaveAt, setLeaveAt] = useState(() => nextMorning(arrival?.arriveAt || trip.request.departAt));
  const choices = [
    { soc: 100, label: "100%", hint: "Charged fully overnight" },
    { soc: 80, label: "80%", hint: "A fast top-up before leaving" },
    { soc: arriveSoc, label: pc(arriveSoc), hint: "What the outward trip arrives with" },
  ];
  const [startSoc, setStartSoc] = useState(choices[0].soc);

  return (
    <Sheet
      title="Return journey"
      onClose={onClose}
      footer={
        <button type="button" className="btn is-wide" disabled={busy} onClick={() => onPlan(leaveAt, startSoc)}>
          {busy ? "Planning…" : "Plan the return"}
        </button>
      }
    >
      <p style={{ marginBottom: 14 }}>
        {short(trip.request.destination.label)} back to {short(trip.request.origin.label)}, with the same car
        and trip brief.
      </p>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor="return-at">Leave at</label>
        <input id="return-at" type="datetime-local" value={leaveAt} onChange={(e) => setLeaveAt(e.target.value)} />
      </div>
      <span className="label">Battery when you set off</span>
      {choices.map((c) => (
        <button key={c.label} type="button" className="choice" aria-pressed={startSoc === c.soc} onClick={() => setStartSoc(c.soc)}>
          <span>
            <strong>{c.label}</strong>
            <span>{c.hint}</span>
          </span>
          <i />
        </button>
      ))}
    </Sheet>
  );
}
