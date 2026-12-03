"use client";

import { useMemo, useState } from "react";
import { RouteMap, type MapStop } from "./route-map";
import type { PlacedCharger, TripEvent, TripSettings } from "@/lib/planner/types";
import type { PlanResponse, RoutePlan } from "@/lib/service";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-05T06:00" to "Sat 5 Dec, 6:00 am", without timezone shifts. */
function when(iso: string, withDay = true): string {
  const [date, time] = iso.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const clock = `${hh % 12 || 12}:${String(mm).padStart(2, "0")} ${hh < 12 ? "am" : "pm"}`;
  if (!withDay) return clock;
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${d} ${MONTHS[m - 1]}, ${clock}`;
}

function span(minutes: number): string {
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

const pc = (n: number) => `${Math.round(n)}%`;
const SOURCE_NAMES: Record<string, string> = {
  google: "Google Maps",
  import: "your saved charger list",
  ocm: "Open Charge Map",
  osm: "OpenStreetMap",
};

function scoreClass(score: number) {
  return score >= 75 ? "good" : score >= 55 ? "fair" : "poor";
}

function mapsLink(lat: number, lng: number) {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

function Stone({ km }: { km: number }) {
  return (
    <div className="kmstone" aria-label={`Kilometre ${Math.round(km)}`}>
      <b>km</b>
      <span>{Math.round(km)}</span>
    </div>
  );
}

function ChargerFacts({ placed }: { placed: PlacedCharger }) {
  const { score, charger } = placed;
  return (
    <div className="tags">
      <span className="tag kw">{score.kw ? `${score.kw} kW` : "Power not listed"}</span>
      {score.stalls ? <span className="tag">{score.stalls} plugs</span> : null}
      <span className={`tag ${scoreClass(score.score)}`}>Dependability {score.score}/100</span>
      {charger.rating ? (
        <span className="tag">
          Rated {charger.rating.toFixed(1)} ({charger.ratingCount})
        </span>
      ) : null}
      {score.lastReviewDays !== undefined ? (
        <span className="tag">
          Last review{" "}
          {score.lastReviewDays < 1
            ? "today"
            : score.lastReviewDays === 1
              ? "yesterday"
              : `${score.lastReviewDays} days ago`}
        </span>
      ) : null}
    </div>
  );
}

function ChargeStop({
  e,
  settings,
}: {
  e: Extract<TripEvent, { type: "charge" }>;
  settings: TripSettings;
}) {
  const c = e.placed.charger;
  return (
    <div className={`halt is-charge ${e.overnight ? "is-night" : ""}`}>
      <Stone km={e.placed.km} />
      <div className="halt-head">
        <h3>
          {e.overnight ? "Night halt and charge: " : e.meal ? `${e.meal} and charge: ` : "Charge: "}
          {c.name}
        </h3>
        <span className="halt-time">
          {when(e.arriveAt)} to {when(e.departAt, e.arriveAt.slice(0, 10) !== e.departAt.slice(0, 10))}
        </span>
      </div>
      {c.address ? <p className="small muted">{c.address}</p> : null}
      <ChargerFacts placed={e.placed} />
      <div className="battery">
        <span>{pc(e.socIn)}</span>
        <div className="battery-bar" aria-hidden="true">
          <i className="gain" style={{ width: `${e.socOut}%` }} />
          <i className="had" style={{ width: `${e.socIn}%` }} />
          <i className="buffer" style={{ left: `${settings.minArrivalSoc}%` }} />
        </div>
        <span>{pc(e.socOut)}</span>
      </div>
      <p className="small">
        {e.chargeMin < 2
          ? "No charging needed here; a top-up is optional."
          : `About ${span(e.chargeMin)} on the charger for ${Math.round(e.kwh)} kWh.`}{" "}
        {e.overnight ? "" : `Stopped for ${span(e.dwellMin)}.`}{" "}
        <a href={c.url ?? mapsLink(c.lat, c.lng)} target="_blank" rel="noreferrer">
          Open in Google Maps
        </a>
        {e.overnight ? (
          <>
            {" "}
            or{" "}
            <a
              href={`https://www.google.com/maps/search/hotels/@${c.lat},${c.lng},14z`}
              target="_blank"
              rel="noreferrer"
            >
              find hotels nearby
            </a>
          </>
        ) : null}
      </p>
      <ul className="why">
        {e.placed.score.reasons.slice(0, 4).map((r) => (
          <li key={r}>{r}</li>
        ))}
        {e.notes.map((n) => (
          <li key={n}>
            <strong>{n}</strong>
          </li>
        ))}
      </ul>
      <div className="backup">
        <strong>If it is busy or not working</strong>
        {e.backups.length === 0 ? (
          <p>No other dependable charger is within reach. Call ahead or check the app before committing.</p>
        ) : (
          <ul>
            {e.backups.map((b) => (
              <li key={b.placed.charger.id}>
                <a
                  href={b.placed.charger.url ?? mapsLink(b.placed.charger.lat, b.placed.charger.lng)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {b.placed.charger.name}
                </a>
                , {b.placed.score.kw ? `${b.placed.score.kw} kW, ` : ""}
                {Math.round(b.extraKm)} km {b.placed.km >= e.placed.km ? "further on" : "back"}. You
                would reach it with {pc(b.arrivalSoc)}. Dependability {b.placed.score.score}/100.
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Itinerary({ option, settings }: { option: RoutePlan; settings: TripSettings }) {
  return (
    <div className="road">
      {option.plan.events.map((e, i) => {
        switch (e.type) {
          case "depart":
            return (
              <div className="halt is-end" key={i}>
                <Stone km={0} />
                <div className="halt-head">
                  <h3>Leave {e.label}</h3>
                  <span className="halt-time">{when(e.at)}</span>
                </div>
                <p className="small">Battery at {pc(e.soc)}.</p>
              </div>
            );
          case "drive":
            return (
              <p className="leg" key={i}>
                <strong>
                  Drive {Math.round(e.distanceKm)} km, {span(e.driveMin)}.
                </strong>{" "}
                Battery {pc(e.socStart)} to {pc(e.socEnd)}, about {Math.round(e.whPerKm)} Wh per km.
              </p>
            );
          case "break":
            return (
              <div className="halt is-break" key={i}>
                <Stone km={e.km} />
                <div className="halt-head">
                  <h3>{e.reason}</h3>
                  <span className="halt-time">
                    {when(e.at)}, {span(e.minutes)}
                  </span>
                </div>
                <p className="small">
                  {e.place ? `Good place to pull over: ${e.place}. ` : "Pull over wherever looks good around here. "}
                  <a href={mapsLink(e.lat, e.lng)} target="_blank" rel="noreferrer">
                    Open in Google Maps
                  </a>
                </p>
              </div>
            );
          case "charge":
            return <ChargeStop e={e} settings={settings} key={i} />;
          case "arrive":
            return (
              <div className="halt is-end" key={i}>
                <Stone km={option.plan.summary.distanceKm} />
                <div className="halt-head">
                  <h3>Arrive {e.label}</h3>
                  <span className="halt-time">{when(e.at)}</span>
                </div>
                <p className="small">
                  Battery at {pc(e.soc)}, good for about{" "}
                  {Math.round((e.soc / 100) * option.plan.summary.rangeKm)} km more.
                </p>
              </div>
            );
        }
      })}
    </div>
  );
}

export function TripResult({ result }: { result: PlanResponse }) {
  const [picked, setPicked] = useState(0);
  const option = result.options[Math.min(picked, result.options.length - 1)];
  const { plan } = option;
  const s = plan.summary;

  const stops = useMemo<MapStop[]>(() => {
    const out: MapStop[] = [];
    const first = option.line[0];
    const last = option.line[option.line.length - 1];
    out.push({ lat: first[0], lng: first[1], label: "Start", kind: "end" });
    for (const e of plan.events) {
      if (e.type === "charge") {
        for (const b of e.backups)
          out.push({
            lat: b.placed.charger.lat,
            lng: b.placed.charger.lng,
            label: `Backup: ${b.placed.charger.name}`,
            kind: "backup",
          });
        out.push({
          lat: e.placed.charger.lat,
          lng: e.placed.charger.lng,
          label: `${e.placed.charger.name}: ${pc(e.socIn)} to ${pc(e.socOut)}`,
          kind: e.overnight ? "night" : "charge",
        });
      } else if (e.type === "break") {
        out.push({ lat: e.lat, lng: e.lng, label: e.reason, kind: "break" });
      }
    }
    out.push({ lat: last[0], lng: last[1], label: "Destination", kind: "end" });
    return out;
  }, [option, plan.events]);

  const used = option.sources.filter((r) => r.count > 0);
  const missing = option.sources.filter((r) => r.count === 0 && r.note);

  return (
    <>
      <div className="options" role="group" aria-label="Route options">
        {result.options.map((o, i) => (
          <button key={o.plan.route.id + i} type="button" className="option" aria-pressed={i === picked} onClick={() => setPicked(i)}>
            <strong>
              {o.plan.route.label}
              {i === 0 && o.plan.feasible && result.options.length > 1 ? " (best)" : ""}
            </strong>
            <span className="muted">
              {Math.round(o.plan.summary.distanceKm)} km.{" "}
              {o.plan.feasible
                ? `${span(o.plan.summary.totalMin)} door to door, ${o.plan.summary.chargeStops} charging stops, chargers ${Math.round(o.plan.summary.avgChargerScore)}/100`
                : "No workable chain of chargers found"}
            </span>
          </button>
        ))}
      </div>

      {!plan.feasible ? (
        <div className="error" role="alert">
          <strong>This route cannot be planned with the chargers we know about.</strong>
          {plan.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
          <p>Try another route option, or add a charger data source that covers this road.</p>
        </div>
      ) : (
        <>
          <dl className="facts">
            <div className="fact">
              <dt>Arrive</dt>
              <dd>{when(s.arriveAt)}</dd>
            </div>
            <div className="fact">
              <dt>Driving</dt>
              <dd>{span(s.driveMin)}</dd>
            </div>
            <div className="fact">
              <dt>Charging stops</dt>
              <dd>
                {s.chargeStops}, {span(s.chargeMin)}
              </dd>
            </div>
            <div className="fact">
              <dt>Battery on arrival</dt>
              <dd>{pc(s.arrivalSoc)}</dd>
            </div>
            <div className="fact">
              <dt>Range in these conditions</dt>
              <dd>{Math.round(s.rangeKm)} km</dd>
            </div>
            <div className="fact">
              <dt>Energy</dt>
              <dd>
                {Math.round(s.kwh)} kWh, {Math.round(s.avgWhPerKm)} Wh/km
              </dd>
            </div>
          </dl>

          {plan.relaxed.length > 0 ? (
            <p className="notice">
              <strong>Your limits did not allow a plan, so these were loosened:</strong>{" "}
              {plan.relaxed.join("; ")}.
            </p>
          ) : null}
          {plan.warnings.map((w) => (
            <p className="notice" key={w}>
              {w}
            </p>
          ))}

          <RouteMap line={option.line} stops={stops} />
          <Itinerary option={option} settings={result.settings} />
        </>
      )}

      <p className="small muted" style={{ marginTop: "1.4rem", maxWidth: "75ch" }}>
        Planned at {result.settings.cruiseKmh} km/h on open highway, {result.settings.ambientC} °C
        ({result.temperatureSource === "forecast" ? "from the forecast" : "as entered"}),{" "}
        {result.settings.passengers} on board, climbing {option.climbM} m in total.{" "}
        {plan.candidatesConsidered} chargers near this route were weighed, from{" "}
        {used.length ? used.map((r) => `${SOURCE_NAMES[r.source] ?? r.source} (${r.count})`).join(" and ") : "no source"}.
        {missing.map((r) => ` ${SOURCE_NAMES[r.source] ?? r.source} gave nothing: ${r.note}.`).join("")}
        {" "}Times are estimates; charger status changes daily, so check the operator app before each stop.
      </p>
    </>
  );
}
