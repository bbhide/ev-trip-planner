"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { AssistantSheet, type ChatItem } from "./assistant-sheet";
import { BriefRows, type CarChoice } from "./brief-rows";
import { ClockIcon, CloseIcon, PlusIcon, SparkIcon, SwapIcon } from "./icons";
import { PlaceSheet } from "./place-sheet";
import { ReturnSheet } from "./return-sheet";
import { RouteMap, type MapStop } from "./route-map";
import { ChargerFields } from "./charger-fields";
import { CopyLinkButton, ShareSheet } from "./share-sheet";
import { TripView } from "./trip-view";
import { localStamp, span, when } from "@/lib/format";
import type { TripBrief } from "@/lib/planner/brief";
import type { TripSettings } from "@/lib/planner/types";
import type { SavedPlace } from "@/lib/places";
import type { ShareState } from "@/lib/sharing";
import type { Place, PlannedTrip, TripCard, TripRequest } from "@/lib/trips";

type Picking = null | "from" | "to" | { via: number };

function defaultDeparture(): string {
  const d = new Date(Date.now() + 864e5);
  d.setHours(6, 0, 0, 0);
  return localStamp(d);
}

const short = (label: string) => label.split(",")[0];
const NO_LINE: [number, number][] = [];

const STAYS = [
  { value: "", label: "Just passing through" },
  { value: "30", label: "30 minutes" },
  { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" },
  { value: "240", label: "4 hours" },
  { value: "overnight", label: "Overnight" },
];

const stayValue = (p: Place) => (p.overnight ? "overnight" : String(p.stayMin ?? ""));

function withStay({ lat, lng, label, charger }: Place, value: string): Place {
  const place: Place = { lat, lng, label, charger };
  if (value === "overnight") place.overnight = true;
  else if (value) place.stayMin = Number(value);
  return place;
}

const withCharger = (place: Place, kw: number | null): Place => ({ ...place, charger: kw ? { kw } : undefined });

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
  initialShare,
  assistantAvailable,
  savedPlaces,
}: {
  userName: string;
  cars: (CarChoice & { isDefault: boolean })[];
  initialBrief: TripBrief;
  recent: TripCard[];
  initialTrip: PlannedTrip | null;
  /** Sharing settings of the saved trip being opened. */
  initialShare: ShareState | null;
  assistantAvailable: boolean;
  savedPlaces: SavedPlace[];
}) {
  // A new trip starts from Home when one is saved.
  const home = savedPlaces.find((p) => p.name.toLowerCase() === "home");
  const [origin, setOrigin] = useState<Place | null>(
    initialTrip?.request.origin ??
      (home
        ? withCharger({ label: home.name, lat: home.lat, lng: home.lng }, home.chargerKw)
        : null),
  );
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
  const [returning, setReturning] = useState(false);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [sharing, setSharing] = useState(false);
  const closeSharing = useCallback(() => setSharing(false), []);
  // By trip id: a plan made or returned to in this session has its own settings.
  const [shares, setShares] = useState<Record<number, ShareState>>(() =>
    initialTrip && initialShare ? { [initialTrip.id]: initialShare } : {},
  );

  // The places chosen so far, for the map beside the form on wide screens.
  const pins = useMemo<MapStop[]>(() => {
    const out: MapStop[] = [];
    if (origin) out.push({ lat: origin.lat, lng: origin.lng, label: `From ${short(origin.label)}`, kind: "end" });
    for (const v of via) if (v) out.push({ lat: v.lat, lng: v.lng, label: short(v.label), kind: "break" });
    if (destination)
      out.push({ lat: destination.lat, lng: destination.lng, label: `To ${short(destination.label)}`, kind: "end" });
    return out;
  }, [origin, via, destination]);

  const adoptTrip = useCallback((planned: PlannedTrip) => {
    setTrip(planned);
    setOrigin(planned.request.origin);
    setDestination(planned.request.destination);
    setVia(planned.request.via);
    setDepartAt(planned.request.departAt);
    setBrief(planned.request.brief);
  }, []);

  /** Sends a trip to the planner and opens the result. */
  async function submit(request: Omit<TripRequest, "garageId"> & { garageId: number }) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      const data = (await res.json()) as PlannedTrip & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Planning failed.");
      adoptTrip(data);
      setShowTrip(true);
      setReturning(false);
      window.scrollTo(0, 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Planning failed.");
    } finally {
      setBusy(false);
    }
  }

  function plan() {
    if (!origin || !destination) {
      setError("Choose where you are starting and where you are going.");
      return;
    }
    submit({
      origin,
      destination,
      via: via.filter((p): p is Place => !!p),
      departAt,
      garageId: carId,
      brief,
      overrides,
    });
  }

  /** The charger saved for a place, to start the switch from. */
  const savedKw = (p: Place) => savedPlaces.find((s) => s.lat === p.lat && s.lng === p.lng)?.chargerKw;
  const changeVia = (i: number, place: Place) => setVia((list) => list.map((x, k) => (k === i ? place : x)));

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
    // A plan made in this session has not been read back: it starts open to anyone with the link.
    const share: ShareState = shares[trip.id] ?? { token: trip.shareToken, visibility: "link", hideEnds: true };
    return (
      <>
        <TripView
          trip={trip}
          onBack={() => setShowTrip(false)}
          onReturn={() => setReturning(true)}
          onShare={() => setSharing(true)}
          shareExtra={
            <CopyLinkButton key={trip.id} tripId={trip.id} state={share} onBlocked={() => setSharing(true)} />
          }
        />
        {sharing ? (
          <ShareSheet
            tripId={trip.id}
            state={share}
            onState={(state) => setShares((all) => ({ ...all, [trip.id]: state }))}
            onClose={closeSharing}
          />
        ) : null}
        {returning ? (
          <ReturnSheet
            trip={trip}
            busy={busy}
            error={error}
            onClose={() => setReturning(false)}
            onPlan={(leaveAt, startSoc) =>
              submit({
                origin: trip.request.destination,
                destination: trip.request.origin,
                via: [...trip.request.via].reverse(),
                departAt: leaveAt,
                garageId: trip.request.garageId,
                brief: trip.request.brief,
                overrides: { ...trip.request.overrides, startSoc },
              })
            }
          />
        ) : null}
        <div className="dock is-trip">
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
      <div className="plan">
        <section className="plan-panel">
          <p className="hello">Namaste, {userName.split(" ")[0]}</p>
          <h1>Where to?</h1>

          <div className="fields">
            <button type="button" className="fieldrow" onClick={() => setPicking("from")}>
              <span className="mark-from" />
              <span className="fieldtext">
                <small>Leaving from</small>
                <strong className={origin ? "" : "is-empty"}>{origin ? short(origin.label) : "Choose a start"}</strong>
              </span>
            </button>
            {via.map((v, i) => (
              <div className="fieldgroup" key={i}>
                <div className="fieldrow">
                  <span className="mark-via" />
                  <button type="button" className="fieldtext" onClick={() => setPicking({ via: i })}>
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
                {v ? (
                  <div className="fieldextra">
                    <div className="extra-row">
                      <label htmlFor={`stay-${i}`}>Stopping here</label>
                      <select id={`stay-${i}`} value={stayValue(v)} onChange={(e) => changeVia(i, withStay(v, e.target.value))}>
                        {STAYS.some((o) => o.value === stayValue(v)) ? null : (
                          <option value={stayValue(v)}>{span(v.stayMin ?? 0)}</option>
                        )}
                        {STAYS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <ChargerFields
                      label="I can charge here"
                      kw={v.charger?.kw ?? null}
                      startKw={savedKw(v)}
                      onKw={(kw) => changeVia(i, withCharger(v, kw))}
                    />
                    {v.charger && !v.stayMin && !v.overnight ? (
                      <p className="hint">The charger is used only if you stop here.</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
            <div className="fieldrow">
              <span className="mark-to" />
              <button type="button" className="fieldtext" onClick={() => setPicking("to")}>
                <small>Going to</small>
                <strong className={destination ? "" : "is-empty"}>
                  {destination ? short(destination.label) : "Choose a destination"}
                </strong>
              </button>
              <button
                type="button"
                className="add-stop"
                aria-label="Add a place to pass through"
                title="Add a place to pass through"
                onClick={() => setVia((list) => [...list, null])}
              >
                <PlusIcon />
              </button>
            </div>
            {destination ? (
              <div className="fieldextra">
                <ChargerFields
                  label="I can charge at the destination"
                  kw={destination.charger?.kw ?? null}
                  startKw={savedKw(destination)}
                  onKw={(kw) => setDestination(withCharger(destination, kw))}
                />
              </div>
            ) : null}
            <label className="fieldrow">
              <ClockIcon />
              <span className="fieldtext">
                <small>Leave at</small>
                <input
                  type="datetime-local"
                  value={departAt}
                  onChange={(e) => setDepartAt(e.target.value)}
                  aria-label="Leave at"
                />
              </span>
            </label>
          </div>
          <button
            type="button"
            className="chip"
            disabled={!origin && !destination}
            onClick={() => {
              setOrigin(destination);
              setDestination(origin);
              setVia((list) => [...list].reverse());
            }}
          >
            <SwapIcon /> Reverse the trip
          </button>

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

          <div className="dock is-plan">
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

          {trip ? (
            <>
              <h2 className="section-title">Current plan</h2>
              <button type="button" className="tripcard" onClick={() => setShowTrip(true)}>
                <strong>{trip.title}</strong>
                <span>Leaving {when(trip.request.departAt)}. Open it again.</span>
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
        </section>

        <aside className="plan-map">
          <RouteMap line={NO_LINE} stops={pins} />
        </aside>
      </div>

      {picking ? (
        <PlaceSheet
          title={picking === "from" ? "Leaving from" : picking === "to" ? "Going to" : "Passing through"}
          saved={savedPlaces}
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
