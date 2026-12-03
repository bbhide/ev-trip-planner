"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { AssistantSheet, type ChatItem } from "./assistant-sheet";
import { BriefRows, type CarChoice } from "./brief-rows";
import { ClockIcon, CloseIcon, PlusIcon, SparkIcon, SwapIcon } from "./icons";
import { PlaceSheet } from "./place-sheet";
import { TripView } from "./trip-view";
import { localStamp, span, when } from "@/lib/format";
import type { TripBrief } from "@/lib/planner/brief";
import type { TripSettings } from "@/lib/planner/types";
import type { Place, PlannedTrip, TripCard } from "@/lib/trips";

type Picking = null | "from" | "to" | { via: number };

function defaultDeparture(): string {
  const d = new Date(Date.now() + 864e5);
  d.setHours(6, 0, 0, 0);
  return localStamp(d);
}

const short = (label: string) => label.split(",")[0];

/**
 * The Plan tab. The traveller either fills in the board and brief and taps
 * Plan, or describes the trip to the assistant; both paths use the same
 * brief and the same planner and end in the same trip view.
 */
export function PlanScreen({
  userName,
  cars,
  initialBrief,
  recent,
  initialTrip,
  assistantAvailable,
}: {
  userName: string;
  cars: (CarChoice & { isDefault: boolean })[];
  initialBrief: TripBrief;
  recent: TripCard[];
  initialTrip: PlannedTrip | null;
  assistantAvailable: boolean;
}) {
  const [origin, setOrigin] = useState<Place | null>(initialTrip?.request.origin ?? null);
  const [destination, setDestination] = useState<Place | null>(initialTrip?.request.destination ?? null);
  const [via, setVia] = useState<(Place | null)[]>(initialTrip?.request.via ?? []);
  const [departAt, setDepartAt] = useState(initialTrip?.request.departAt ?? defaultDeparture);
  const [carId, setCarId] = useState(
    initialTrip?.request.garageId ?? (cars.find((c) => c.isDefault) ?? cars[0]).id,
  );
  const [brief, setBrief] = useState<TripBrief>(initialTrip?.request.brief ?? initialBrief);
  const [overrides, setOverrides] = useState<Partial<TripSettings>>(initialTrip?.request.overrides ?? {});
  const [picking, setPicking] = useState<Picking>(null);
  const [trip, setTrip] = useState<PlannedTrip | null>(initialTrip);
  const [showTrip, setShowTrip] = useState(!!initialTrip);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [chat, setChat] = useState<ChatItem[]>([]);

  const adoptTrip = useCallback((planned: PlannedTrip) => {
    setTrip(planned);
    setOrigin(planned.request.origin);
    setDestination(planned.request.destination);
    setVia(planned.request.via);
    setDepartAt(planned.request.departAt);
    setBrief(planned.request.brief);
  }, []);

  async function plan() {
    if (!origin || !destination) {
      setError("Choose where you are starting and where you are going.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin,
          destination,
          via: via.filter(Boolean),
          departAt,
          garageId: carId,
          brief,
          overrides,
        }),
      });
      const data = (await res.json()) as PlannedTrip & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Planning failed.");
      adoptTrip(data);
      setShowTrip(true);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Planning failed.");
    } finally {
      setBusy(false);
    }
  }

  const override = (key: keyof TripSettings, value: string) =>
    setOverrides((o) => {
      const next = { ...o };
      if (value === "") delete next[key];
      else (next as Record<string, unknown>)[key] = key === "traffic" ? value : Number(value);
      return next;
    });

  const assistant = asking ? (
    <AssistantSheet
      available={assistantAvailable}
      chat={chat}
      setChat={setChat}
      brief={brief}
      draft={{ origin, destination, via: via.filter((p): p is Place => !!p), departAt }}
      garageId={carId}
      tripId={showTrip && trip ? trip.id : null}
      onBrief={setBrief}
      onPlan={adoptTrip}
      onShowTrip={() => {
        setShowTrip(true);
        setAsking(false);
        window.scrollTo(0, 0);
      }}
      onClose={() => setAsking(false)}
    />
  ) : null;

  if (showTrip && trip) {
    return (
      <>
        <TripView trip={trip} onBack={() => setShowTrip(false)} />
        <div className="dock">
          <button type="button" className="ask" onClick={() => setAsking(true)}>
            <SparkIcon />
            <span>Ask about this plan</span>
          </button>
        </div>
        {assistant}
      </>
    );
  }

  return (
    <>
      <header className="hero">
        <p className="hello">Namaste, {userName.split(" ")[0]}</p>
        <h1>Where to?</h1>
        <div className="board">
          <button type="button" className="board-row" onClick={() => setPicking("from")}>
            <span className="dot-from" />
            <span style={{ minWidth: 0 }}>
              <small>Leaving from</small>
              <strong className={origin ? "" : "is-empty"}>{origin ? short(origin.label) : "Choose a start"}</strong>
            </span>
          </button>
          {via.map((v, i) => (
            <div className="board-row" key={i} style={{ cursor: "default" }}>
              <span className="dot-via" />
              <button type="button" className="board-pick" onClick={() => setPicking({ via: i })}>
                <small>Passing through</small>
                <strong className={v ? "" : "is-empty"}>{v ? short(v.label) : "Choose a place"}</strong>
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove stop ${i + 1}`}
                onClick={() => setVia((list) => list.filter((_, k) => k !== i))}
              >
                <CloseIcon />
              </button>
            </div>
          ))}
          <button type="button" className="board-row" onClick={() => setPicking("to")}>
            <span className="stone-mark" />
            <span style={{ minWidth: 0 }}>
              <small>Going to</small>
              <strong className={destination ? "" : "is-empty"}>
                {destination ? short(destination.label) : "Choose a destination"}
              </strong>
            </span>
          </button>
        </div>
        <div className="hero-actions">
          <button type="button" className="btn-quiet" onClick={() => setVia((list) => [...list, null])}>
            <PlusIcon /> Pass through
          </button>
          <button
            type="button"
            className="btn-quiet"
            disabled={!origin && !destination}
            onClick={() => {
              setOrigin(destination);
              setDestination(origin);
              setVia((list) => [...list].reverse());
            }}
          >
            <SwapIcon /> Reverse
          </button>
        </div>
      </header>

      <div className="screen has-dock">
        <div className="rows" style={{ marginTop: 16 }}>
          <label className="rowline" style={{ marginBottom: 0 }}>
            <ClockIcon />
            <span>
              <small>Leave at</small>
              <input
                type="datetime-local"
                value={departAt}
                onChange={(e) => setDepartAt(e.target.value)}
                aria-label="Leave at"
              />
            </span>
            <span />
          </label>
        </div>

        <h2 className="section-title">Trip brief</h2>
        <BriefRows brief={brief} onBrief={setBrief} cars={cars} carId={carId} onCar={setCarId} />

        <details className="more">
          <summary>Fine-tune this trip</summary>
          <div className="panel">
            <p className="hint" style={{ marginBottom: 12 }}>
              Leave a box empty to use what the brief decides.
            </p>
            <div className="two">
              <div className="field">
                <label htmlFor="startSoc">Start with %</label>
                <input id="startSoc" type="number" inputMode="numeric" min={10} max={100} placeholder="100" value={overrides.startSoc ?? ""} onChange={(e) => override("startSoc", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="maxCharge">Charge up to %</label>
                <input id="maxCharge" type="number" inputMode="numeric" min={50} max={100} placeholder="80" value={overrides.maxChargeSoc ?? ""} onChange={(e) => override("maxChargeSoc", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="minArr">Reach chargers with %</label>
                <input id="minArr" type="number" inputMode="numeric" min={10} max={60} placeholder="From pace" value={overrides.minArrivalSoc ?? ""} onChange={(e) => override("minArrivalSoc", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="cruise">Highway km/h</label>
                <input id="cruise" type="number" inputMode="numeric" min={60} max={130} placeholder="From pace" value={overrides.cruiseKmh ?? ""} onChange={(e) => override("cruiseKmh", e.target.value)} />
              </div>
            </div>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="traffic">Traffic</label>
              <select id="traffic" value={overrides.traffic ?? ""} onChange={(e) => override("traffic", e.target.value)}>
                <option value="">Typical daytime highway</option>
                <option value="light">Light: night or early morning</option>
                <option value="heavy">Heavy: holidays, monsoon, roadworks</option>
              </select>
            </div>
          </div>
        </details>

        {trip ? (
          <>
            <h2 className="section-title">Current plan</h2>
            <button type="button" className="tripcard" style={{ width: "100%", textAlign: "left", border: 0, borderLeft: "6px solid var(--board)", font: "inherit", cursor: "pointer" }} onClick={() => setShowTrip(true)}>
              <strong>{trip.title}</strong>
              <span>Leaving {when(trip.request.departAt)}. Tap to reopen.</span>
            </button>
          </>
        ) : null}

        {recent.length > 0 ? (
          <>
            <h2 className="section-title">Recent trips</h2>
            {recent.map((t) => (
              <Link key={t.id} href={`/?trip=${t.id}`} className={`tripcard ${t.feasible ? "" : "is-stuck"}`}>
                <strong>{t.title}</strong>
                <span>
                  {t.feasible
                    ? `${Math.round(t.distanceKm)} km, ${span(t.totalMin)}, ${t.chargeStops} charging stops`
                    : "No workable chain of chargers"}
                </span>
              </Link>
            ))}
          </>
        ) : null}
      </div>

      <div className="dock">
        {error ? (
          <p className="error dock-note" role="alert">
            {error}
          </p>
        ) : null}
        <button type="button" className="ask" onClick={() => setAsking(true)}>
          <SparkIcon />
          <span>Describe the trip</span>
        </button>
        <button type="button" className="btn" onClick={plan} disabled={busy}>
          {busy ? "Planning…" : "Plan trip"}
        </button>
      </div>

      {picking ? (
        <PlaceSheet
          title={picking === "from" ? "Leaving from" : picking === "to" ? "Going to" : "Passing through"}
          onClose={() => setPicking(null)}
          onPick={(place) => {
            if (picking === "from") setOrigin(place);
            else if (picking === "to") setDestination(place);
            else setVia((list) => list.map((x, k) => (k === picking.via ? place : x)));
            setPicking(null);
          }}
          onTrip={(stops) => {
            setOrigin(stops[0]);
            setDestination(stops[stops.length - 1]);
            setVia(stops.slice(1, -1));
            setPicking(null);
          }}
        />
      ) : null}
      {assistant}
    </>
  );
}
