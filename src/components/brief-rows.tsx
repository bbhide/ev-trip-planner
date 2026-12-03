"use client";

import Link from "next/link";
import { useState } from "react";
import { CarIcon, ChevronIcon, FlagIcon, GaugeIcon, PeopleIcon } from "./icons";
import { Sheet } from "./sheet";
import {
  briefToSettings,
  describeParty,
  GOALS,
  LUGGAGE,
  STYLES,
  type Luggage,
  type Party,
  type TripBrief,
  type TripGoal,
  type TripStyle,
} from "@/lib/planner/brief";

export interface CarChoice {
  id: number;
  name: string;
  range: string;
}

type Open = null | "car" | "party" | "style" | "goal";

function Stepper({
  label,
  hint,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="stepper">
      <div>
        <strong>{label}</strong>
        <small>{hint}</small>
      </div>
      <div className="stepper-ctl">
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
          −
        </button>
        <output aria-live="polite">{value}</output>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
          +
        </button>
      </div>
    </div>
  );
}

/**
 * The trip brief as four tappable rows: car, who is travelling, pace and
 * purpose. These are the reusable choices; fixed rules turn them into the
 * planner's settings, listed underneath so nothing is hidden.
 */
export function BriefRows({
  brief,
  onBrief,
  cars,
  carId,
  onCar,
}: {
  brief: TripBrief;
  onBrief: (b: TripBrief) => void;
  cars?: CarChoice[];
  carId?: number;
  onCar?: (id: number) => void;
}) {
  const [open, setOpen] = useState<Open>(null);
  const car = cars?.find((c) => c.id === carId);
  const setParty = (p: Partial<Party>) => {
    const party = { ...brief.party, ...p };
    // Someone has to drive.
    if (party.adults + party.seniors === 0) return;
    onBrief({ ...brief, party });
  };
  const close = () => setOpen(null);

  return (
    <>
      <div className="rows">
        {cars && car ? (
          <button type="button" className="rowline" onClick={() => setOpen("car")}>
            <CarIcon />
            <span>
              <small>Car</small>
              <strong>{car.name}</strong>
            </span>
            <ChevronIcon />
          </button>
        ) : null}
        <button type="button" className="rowline" onClick={() => setOpen("party")}>
          <PeopleIcon />
          <span>
            <small>Travelling</small>
            <strong>
              {describeParty(brief.party)}, {brief.party.luggage} luggage
            </strong>
          </span>
          <ChevronIcon />
        </button>
        <button type="button" className="rowline" onClick={() => setOpen("style")}>
          <GaugeIcon />
          <span>
            <small>Pace</small>
            <strong>{STYLES[brief.style].label}</strong>
          </span>
          <ChevronIcon />
        </button>
        <button type="button" className="rowline" onClick={() => setOpen("goal")}>
          <FlagIcon />
          <span>
            <small>Purpose</small>
            <strong>{GOALS[brief.goal].label}</strong>
          </span>
          <ChevronIcon />
        </button>
      </div>
      <ul className="because">
        {briefToSettings(brief).because.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>

      {open === "car" && cars ? (
        <Sheet title="Which car" onClose={close}>
          {cars.map((c) => (
            <button
              key={c.id}
              type="button"
              className="choice"
              aria-pressed={c.id === carId}
              onClick={() => {
                onCar?.(c.id);
                close();
              }}
            >
              <span>
                <strong>{c.name}</strong>
                <span>{c.range}</span>
              </span>
              <i />
            </button>
          ))}
          <Link href="/garage" className="btn-quiet">
            Manage cars in the garage
          </Link>
        </Sheet>
      ) : null}

      {open === "party" ? (
        <Sheet
          title="Who is travelling"
          onClose={close}
          footer={
            <button type="button" className="btn is-wide" onClick={close}>
              Done
            </button>
          }
        >
          <div className="rows">
            <Stepper label="Adults" hint="Including the driver" value={brief.party.adults} min={0} max={8} onChange={(n) => setParty({ adults: n })} />
            <Stepper label="Children" hint="More frequent breaks" value={brief.party.kids} min={0} max={6} onChange={(n) => setParty({ kids: n })} />
            <Stepper label="Seniors" hint="More frequent breaks, earlier evenings" value={brief.party.seniors} min={0} max={6} onChange={(n) => setParty({ seniors: n })} />
          </div>
          <p className="section-title">Luggage</p>
          <div className="segments" role="group" aria-label="Luggage">
            {(Object.keys(LUGGAGE) as Luggage[]).map((l) => (
              <button key={l} type="button" aria-pressed={brief.party.luggage === l} onClick={() => setParty({ luggage: l })}>
                {l[0].toUpperCase() + l.slice(1)}
              </button>
            ))}
          </div>
          <p className="hint" style={{ marginTop: 8 }}>{LUGGAGE[brief.party.luggage]}</p>
        </Sheet>
      ) : null}

      {open === "style" ? (
        <Sheet title="Pace" onClose={close}>
          {(Object.keys(STYLES) as TripStyle[]).map((k) => (
            <button
              key={k}
              type="button"
              className="choice"
              aria-pressed={brief.style === k}
              onClick={() => {
                onBrief({ ...brief, style: k });
                close();
              }}
            >
              <span>
                <strong>{STYLES[k].label}</strong>
                <span>{STYLES[k].blurb}</span>
              </span>
              <i />
            </button>
          ))}
        </Sheet>
      ) : null}

      {open === "goal" ? (
        <Sheet title="Purpose of the trip" onClose={close}>
          {(Object.keys(GOALS) as TripGoal[]).map((k) => (
            <button
              key={k}
              type="button"
              className="choice"
              aria-pressed={brief.goal === k}
              onClick={() => {
                onBrief({ ...brief, goal: k });
                close();
              }}
            >
              <span>
                <strong>{GOALS[k].label}</strong>
                <span>{GOALS[k].blurb}</span>
              </span>
              <i />
            </button>
          ))}
        </Sheet>
      ) : null}
    </>
  );
}
