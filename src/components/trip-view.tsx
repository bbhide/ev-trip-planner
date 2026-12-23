"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  BackIcon,
  BedIcon,
  BoltIcon,
  CupIcon,
  FlagIcon,
  FoodIcon,
  HomeChargerIcon,
  HomeIcon,
  PinIcon,
  ReturnIcon,
  ShareIcon,
} from "./icons";
import { RouteMap, type MapStop } from "./route-map";
import { pc, span, spanShort, when } from "@/lib/format";
import type { Advice, LegAdvice, WeatherSummary } from "@/lib/planner/advice";
import type { PlacedCharger, TripEvent, TripSettings } from "@/lib/planner/types";
import type { RoutePlan } from "@/lib/service";
import type { PlannedTrip } from "@/lib/trips";

type Charge = Extract<TripEvent, { type: "charge" }>;

const SOURCE_NAMES: Record<string, string> = {
  google: "Google Maps",
  import: "your saved charger list",
  ocm: "Open Charge Map",
  osm: "OpenStreetMap",
};

/** Dependability as a school grade: quicker to read on a phone than a number. */
function grade(score: number): { letter: string; cls: string; word: string } {
  if (score >= 85) return { letter: "A", cls: "", word: "Very dependable" };
  if (score >= 70) return { letter: "B", cls: "is-b", word: "Dependable" };
  if (score >= 55) return { letter: "C", cls: "is-c", word: "Some risk" };
  return { letter: "D", cls: "is-d", word: "Risky" };
}

const mapsLink = (lat: number, lng: number) =>
  `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
const chargerLink = (p: PlacedCharger) => p.charger.url ?? mapsLink(p.charger.lat, p.charger.lng);
const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10);
const short = (label: string) => label.split(",")[0];

/** Their own charger: dependable by definition, so it carries no grade or backups. */
const ownCharger = (e: Charge) => !!e.own && e.placed.score.kw !== undefined;
const noCharger = (e: Charge) => !!e.own && e.placed.score.kw === undefined;
const chargeName = (e: Charge) => (e.own ? short(e.placed.charger.name) : e.placed.charger.name);
const chargeTitle = (e: Charge) => `${noCharger(e) ? "Stop" : "Charge"} at ${chargeName(e)}`;
const isMeal = (reason: string) => /breakfast|lunch|dinner|meal|food|snack|eat/i.test(reason);

type Kind = "charge" | "own" | "stay" | "food" | "night" | "rest" | "start" | "end";

const KINDS: Record<Kind, { label: string; Icon: () => React.ReactNode }> = {
  charge: { label: "Charging", Icon: BoltIcon },
  own: { label: "Own charger", Icon: HomeChargerIcon },
  stay: { label: "Stay without charging", Icon: HomeIcon },
  food: { label: "Food stop", Icon: FoodIcon },
  night: { label: "Overnight stay", Icon: BedIcon },
  rest: { label: "Rest break", Icon: CupIcon },
  start: { label: "Start", Icon: PinIcon },
  end: { label: "Destination", Icon: FlagIcon },
};

function chargeKinds(e: Charge): Kind[] {
  const out: Kind[] = [ownCharger(e) ? "own" : noCharger(e) ? "stay" : "charge"];
  if (e.meal) out.push("food");
  if (e.overnight) out.push("night");
  return out;
}

/** A title with the icons that say what happens there. */
function Title({ kinds, children }: { kinds: Kind[]; children: React.ReactNode }) {
  return (
    <h3 className="stop-title">
      <span className="stop-icons">
        {kinds.map((k) => {
          const { label, Icon } = KINDS[k];
          return (
            <span key={k} role="img" aria-label={label} title={label}>
              <Icon />
            </span>
          );
        })}
      </span>
      <span>{children}</span>
    </h3>
  );
}

/** Battery and distance at a stop: the three things a driver checks. */
function Facts({ km, total, arrive, leave }: { km: number; total: number; arrive: number; leave?: number }) {
  return (
    <dl className={`facts ${leave === undefined ? "" : "is-four"}`}>
      <div>
        <dt>On arrival</dt>
        <dd>{pc(arrive)}</dd>
      </div>
      {leave === undefined ? null : (
        <div>
          <dt>On leaving</dt>
          <dd>{pc(leave)}</dd>
        </div>
      )}
      <div>
        <dt>Driven</dt>
        <dd>{Math.round(km)} km</dd>
      </div>
      <div>
        <dt>Left to go</dt>
        <dd>{Math.max(0, Math.round(total - km))} km</dd>
      </div>
    </dl>
  );
}

function Cell({ value }: { value: number }) {
  return (
    <span className="cell" aria-hidden="true">
      <i className={value < 25 ? "is-low" : ""} style={{ width: `${Math.max(6, Math.min(100, value)) * 0.28}px` }} />
    </span>
  );
}

function Stone({ km }: { km: number }) {
  return (
    <div className="kmstone" aria-label={`Kilometre ${Math.round(km)}`}>
      <b>km</b>
      <span>{Math.round(km)}</span>
    </div>
  );
}

function Backups({ e }: { e: Charge }) {
  return (
    <details>
      <summary>If it is busy or not working</summary>
      {e.backups.length === 0 ? (
        <p className="small" style={{ marginTop: 6 }}>
          No other dependable charger is within reach. Check the operator app before you commit to
          this stop.
        </p>
      ) : (
        <ul>
          {e.backups.map((b) => (
            <li key={b.placed.charger.id}>
              <a href={chargerLink(b.placed)} target="_blank" rel="noreferrer">
                {b.placed.charger.name}
              </a>
              , {b.placed.score.kw ? `${b.placed.score.kwEstimated ? "about " : ""}${b.placed.score.kw} kW, ` : ""}
              {Math.round(b.extraKm)} km {b.placed.km >= e.placed.km ? "further on" : "back"}. You
              would reach it with {pc(b.arrivalSoc)}. Grade {grade(b.placed.score.score).letter}.
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function StopCard({
  e,
  number,
  settings,
  total,
  theirs,
}: {
  e: Charge;
  /** "Stop 2 of 3", for public charging stops only. */
  number: string | null;
  settings: TripSettings;
  total: number;
  /** Someone else's plan, so their charger is not "yours". */
  theirs: boolean;
}) {
  const { charger, score, km } = e.placed;
  const g = grade(score.score);
  const own = ownCharger(e);
  const stay = noCharger(e);
  return (
    <article className="stop">
      <div className="stop-top">
        <div>
          <span className="stop-n">{number ? `${number}, km ${Math.round(km)}` : `km ${Math.round(km)}`}</span>
          <Title kinds={chargeKinds(e)}>{e.own ? chargeTitle(e) : charger.name}</Title>
          {!e.own && charger.address ? <p className="small muted">{charger.address}</p> : null}
        </div>
        {e.own ? null : (
          <span className={`grade ${g.cls}`} title={`${g.word}: ${score.score} out of 100`} aria-label={`Charging grade ${g.letter}, ${g.word}`}>
            {g.letter}
          </span>
        )}
      </div>
      <div className="tags">
        <span className="tag is-dark">{when(e.arriveAt)}</span>
        {own ? <span className="tag is-stone">{theirs ? "Their own charger" : "Your charger"}</span> : null}
        {stay ? <span className="tag is-stone">No charging here</span> : null}
        {e.overnight ? <span className="tag is-stone">Night halt</span> : null}
        {e.meal ? <span className="tag is-stone">{e.meal}</span> : null}
        {!e.own && score.lastReviewDays !== undefined ? (
          <span className="tag">
            Reviewed {score.lastReviewDays < 1 ? "today" : score.lastReviewDays === 1 ? "yesterday" : `${score.lastReviewDays} days ago`}
          </span>
        ) : null}
      </div>
      <Facts km={km} total={total} arrive={e.socIn} leave={stay ? undefined : e.socOut} />
      {stay ? null : (
        <>
          <div className={`tiles ${own ? "is-two" : ""}`}>
            <div>
              <small>Charging</small>
              <strong>{e.chargeMin < 2 ? "Optional" : spanShort(e.chargeMin)}</strong>
            </div>
            <div>
              <small>Power</small>
              <strong>{score.kw ? `${score.kwEstimated ? "About " : ""}${score.kw} kW` : "Not listed"}</strong>
            </div>
            {own ? null : (
              <div>
                <small>Plugs</small>
                <strong>{score.stalls ?? "?"}</strong>
              </div>
            )}
          </div>
          <div className="battery-bar" aria-hidden="true">
            <i className="gain" style={{ width: `${e.socOut}%` }} />
            <i className="had" style={{ width: `${e.socIn}%` }} />
            <i className="buffer" style={{ left: `${settings.minArrivalSoc}%` }} />
          </div>
        </>
      )}
      <p className="small">
        {e.overnight
          ? `Back on the road ${when(e.departAt)}. `
          : `Stopped ${span(e.dwellMin)}, leaving ${when(e.departAt, !sameDay(e.arriveAt, e.departAt))}. `}
        <a href={chargerLink(e.placed)} target="_blank" rel="noreferrer">
          Open in Google Maps
        </a>
        {e.overnight && !own ? (
          <>
            {" or "}
            <a href={`https://www.google.com/maps/search/hotels/@${charger.lat},${charger.lng},14z`} target="_blank" rel="noreferrer">
              find hotels nearby
            </a>
          </>
        ) : null}
      </p>
      {e.own ? (
        e.notes.map((note) => (
          <p className="small" key={note}>
            <strong>{note}</strong>
          </p>
        ))
      ) : (
        <>
          <details>
            <summary>
              Why grade {g.letter}: {g.word.toLowerCase()}
            </summary>
            <ul>
              {score.reasons.slice(0, 5).map((r) => (
                <li key={r}>{r}</li>
              ))}
              {e.notes.map((note) => (
                <li key={note}>
                  <strong>{note}</strong>
                </li>
              ))}
            </ul>
          </details>
          <Backups e={e} />
        </>
      )}
    </article>
  );
}

/** A break has no battery level of its own: it is where the drive before it ended. */
function socBefore(events: TripEvent[], index: number): number {
  const drive = events.slice(0, index).findLast((e) => e.type === "drive");
  return drive?.type === "drive" ? drive.socEnd : 0;
}

function Timeline({ option }: { option: RoutePlan }) {
  const legAt = new Map((option.advice?.legs ?? []).map((l) => [l.eventIndex, l]));
  const total = option.plan.summary.distanceKm;
  return (
    <div className="road">
      {option.plan.events.map((e, i) => {
        switch (e.type) {
          case "depart":
            return (
              <div className="halt is-end" key={i}>
                <Stone km={0} />
                <span className="halt-time">{when(e.at)}</span>
                <Title kinds={["start"]}>Leave {short(e.label)}</Title>
                <p className="small">Battery at {pc(e.soc)}.</p>
              </div>
            );
          case "drive":
            return (
              <p className="leg" key={i}>
                <strong>
                  Drive {Math.round(e.distanceKm)} km, {span(e.driveMin)}.
                </strong>{" "}
                Battery {pc(e.socStart)} to {pc(e.socEnd)}.
                {legAt.has(i) ? <span className={`pace is-${legAt.get(i)!.pace}`}>{legAt.get(i)!.headline}</span> : null}
              </p>
            );
          case "break":
            return (
              <div className="halt is-break" key={i}>
                <Stone km={e.km} />
                <span className="halt-time">
                  {when(e.at)}, {span(e.minutes)}
                </span>
                <Title kinds={[isMeal(e.reason) ? "food" : "rest"]}>{e.reason}</Title>
                <Facts km={e.km} total={total} arrive={socBefore(option.plan.events, i)} />
                <p className="small">
                  {e.place ? `Good place to pull over: ${e.place}. ` : "Pull over wherever looks good around here. "}
                  <a href={mapsLink(e.lat, e.lng)} target="_blank" rel="noreferrer">
                    Open in Google Maps
                  </a>
                </p>
              </div>
            );
          case "charge":
            return (
              <div className={`halt ${e.overnight ? "is-night" : ""}`} key={i}>
                <Stone km={e.placed.km} />
                <span className="halt-time">
                  {when(e.arriveAt)} to {when(e.departAt, !sameDay(e.arriveAt, e.departAt))}
                </span>
                <Title kinds={chargeKinds(e)}>
                  {e.own ? chargeTitle(e) : `${e.overnight ? "Night halt" : (e.meal ?? "Charge")}: ${e.placed.charger.name}`}
                </Title>
                <Facts km={e.placed.km} total={total} arrive={e.socIn} leave={noCharger(e) ? undefined : e.socOut} />
                {e.chargeMin >= 2 ? <p className="small">{span(e.chargeMin)} on the charger.</p> : null}
              </div>
            );
          case "arrive":
            return (
              <div className="halt is-end" key={i}>
                <Stone km={option.plan.summary.distanceKm} />
                <span className="halt-time">{when(e.at)}</span>
                <Title kinds={["end"]}>Arrive {short(e.label)}</Title>
                <p className="small">
                  Battery at {pc(e.soc)}, good for about {Math.round((e.soc / 100) * option.plan.summary.rangeKm)} km more.
                </p>
              </div>
            );
        }
      })}
    </div>
  );
}

const PACE_LABEL: Record<LegAdvice["pace"], string> = {
  ease: "Hold back",
  steady: "Drive to plan",
  spare: "Charge to spare",
};

function Weather({ weather }: { weather: WeatherSummary }) {
  const costs = weather.impactPct >= 0.5;
  const helps = weather.impactPct <= -0.5;
  return (
    <section className="weather" aria-label="Weather on the way">
      <div className="weather-strip">
        {weather.points.map((p) => (
          <div key={p.km}>
            <small>km {p.km}</small>
            <strong>{p.tempC}°</strong>
            <span>{when(p.at, false)}</span>
          </div>
        ))}
      </div>
      <p className="small">
        <strong>
          {weather.minC}° to {weather.maxC}° on the way.
        </strong>{" "}
        {costs
          ? `Heating or cooling at these temperatures costs about ${weather.impactPct}% more energy than a mild day, roughly ${weather.impactKm} km of range. The plan already includes it.`
          : helps
            ? `These temperatures are kinder than a mild day: about ${-weather.impactPct}% less energy.`
            : "That is close to ideal: temperature makes almost no difference to range on this trip."}{" "}
        <span className="muted">
          {weather.source === "forecast" ? "From the forecast." : "Based on the same dates last year, as the trip is beyond the forecast."}
        </span>
      </p>
    </section>
  );
}

function Driving({ advice }: { advice: Advice }) {
  const longest = Math.max(...advice.speedTable.map((r) => r.rangeKm));
  return (
    <>
      <h2 className="section-title" style={{ marginTop: 4 }}>Stretch by stretch</h2>
      {advice.legs.map((leg) => (
        <article key={leg.eventIndex} className={`leg-card is-${leg.pace}`}>
          <span className="stop-n">
            {PACE_LABEL[leg.pace]}, km {Math.round(leg.fromKm)} to {Math.round(leg.toKm)}
          </span>
          <h3>
            {leg.from} to {leg.to}
          </h3>
          <p className="small muted">
            {when(leg.startAt)} to {when(leg.endAt, leg.startAt.slice(0, 10) !== leg.endAt.slice(0, 10))}
          </p>
          <p style={{ marginTop: 6 }}>{leg.headline}</p>
          <ul>
            {leg.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </article>
      ))}

      <h2 className="section-title">What speed costs today</h2>
      <div className="panel">
        <div className="speeds" aria-label="Full-charge range by steady speed">
          {advice.speedTable.map((r) => (
            <div key={r.kmh}>
              <span>{r.kmh} km/h</span>
              <i style={{ width: `${(r.rangeKm / longest) * 100}%` }} />
              <span>{r.rangeKm} km</span>
            </div>
          ))}
        </div>
        <p className="hint" style={{ marginTop: 8 }}>
          Full-charge range at a steady speed with this trip&apos;s load and temperature.
        </p>
      </div>

      <h2 className="section-title">Getting the most from the battery</h2>
      <ul className="panel tips">
        {advice.technique.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>

      <h2 className="section-title">Road and traffic</h2>
      <ul className="panel tips">
        {advice.traffic.map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </>
  );
}

/**
 * One planned trip: map, headline numbers, charging stops and the full timeline.
 * The shared page reuses it without the owner's actions.
 */
export function TripView({
  trip,
  onBack,
  backHref,
  onReturn,
  onShare,
  shareExtra,
  theirs = false,
  byline,
  below,
}: {
  trip: PlannedTrip;
  /** With neither onBack nor backHref there is no back button. */
  onBack?: () => void;
  backHref?: string;
  onReturn?: () => void;
  onShare?: () => void;
  /** Sits beside the Share button. */
  shareExtra?: React.ReactNode;
  /** The viewer is not the person whose plan this is. */
  theirs?: boolean;
  /** A second line under the title, such as who shared the plan. */
  byline?: string;
  /** Shown under the plan. Gets the route being looked at. */
  below?: (option: RoutePlan | undefined) => React.ReactNode;
}) {
  const { result, request } = trip;
  const [picked, setPicked] = useState(0);
  const [tab, setTab] = useState<"stops" | "timeline" | "driving">("stops");
  const option: RoutePlan | undefined = result.options[Math.min(picked, result.options.length - 1)];

  const stops = useMemo<MapStop[]>(() => {
    if (!option) return [];
    const out: MapStop[] = [];
    const first = option.line[0];
    const last = option.line[option.line.length - 1];
    out.push({ lat: first[0], lng: first[1], label: "Start", kind: "end" });
    for (const e of option.plan.events) {
      if (e.type === "charge") {
        for (const b of e.backups)
          out.push({ lat: b.placed.charger.lat, lng: b.placed.charger.lng, label: `Backup: ${b.placed.charger.name}`, kind: "backup" });
        out.push({
          lat: e.placed.charger.lat,
          lng: e.placed.charger.lng,
          label: noCharger(e) ? chargeTitle(e) : `${chargeName(e)}: ${pc(e.socIn)} to ${pc(e.socOut)}`,
          kind: e.overnight ? "night" : noCharger(e) ? "break" : "charge",
        });
      } else if (e.type === "break") {
        out.push({ lat: e.lat, lng: e.lng, label: e.reason, kind: "break" });
      }
    }
    out.push({ lat: last[0], lng: last[1], label: "Destination", kind: "end" });
    return out;
  }, [option]);

  if (!option) {
    return (
      <>
        <TripBar trip={trip} onBack={onBack} backHref={backHref} byline={byline} />
        <div className="screen">
          <p className="error">No route was found between these places.</p>
          {below?.(undefined)}
        </div>
      </>
    );
  }

  const { plan } = option;
  const s = plan.summary;
  const charges = plan.events.filter((e): e is Charge => e.type === "charge");
  const publicStops = charges.filter((e) => !e.own);
  const used = option.sources.filter((r) => r.count > 0);
  const missing = option.sources.filter((r) => r.count === 0 && r.note);

  return (
    <>
      <TripBar trip={trip} onBack={onBack} backHref={backHref} byline={byline} />
      <div className="trip">
        {plan.feasible ? (
          <aside className="trip-map">
            <RouteMap line={option.line} stops={stops} />
          </aside>
        ) : null}
        <section className="trip-detail">
      {result.options.length > 1 ? (
        <div className="options" role="group" aria-label="Route options">
          {result.options.map((o, i) => (
            <button key={o.plan.route.id + i} type="button" className="option" aria-pressed={i === picked} onClick={() => setPicked(i)}>
              <strong>
                {o.plan.route.label}
                {i === 0 && o.plan.feasible ? " (best)" : ""}
              </strong>
              <span>
                {Math.round(o.plan.summary.distanceKm)} km,{" "}
                {o.plan.feasible ? `${span(o.plan.summary.totalMin)}, ${o.plan.summary.chargeStops} stops` : "no workable chargers"}
              </span>
            </button>
          ))}
        </div>
      ) : null}

      <div className={`screen ${below ? "" : "has-dock"}`}>
        {!plan.feasible ? (
          <div className="error" role="alert" style={{ marginTop: 14 }}>
            <strong>This route cannot be planned with the chargers we know about.</strong>
            {plan.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
            <p>Try another route option, or pass through a town on a busier highway.</p>
          </div>
        ) : (
          <>
            <dl className="trio">
              <div>
                <dt>Charging stops</dt>
                <dd>{s.chargeStops}</dd>
              </div>
              <div>
                <dt>Charging time</dt>
                <dd>{spanShort(s.chargeMin)}</dd>
              </div>
              <div>
                <dt>Drive time</dt>
                <dd>{spanShort(s.driveMin)}</dd>
              </div>
            </dl>
            <div className="ends">
              <div>
                <small>Leave</small>
                <strong>
                  <Cell value={result.settings.startSoc} />
                  {pc(result.settings.startSoc)}
                </strong>
                <span>{when(request.departAt)}</span>
              </div>
              <div>
                <small>Arrive</small>
                <strong>
                  <Cell value={s.arrivalSoc} />
                  {pc(s.arrivalSoc)}
                </strong>
                <span>{when(s.arriveAt)}</span>
              </div>
            </div>

            {option.weather ? <Weather weather={option.weather} /> : null}

            {onReturn || onShare ? (
              <div className="trip-actions">
                {onReturn ? (
                  <button type="button" className="btn-quiet is-wide" onClick={onReturn}>
                    <ReturnIcon /> Plan the return journey
                  </button>
                ) : null}
                {onShare ? (
                  <button type="button" className="btn-quiet is-wide" onClick={onShare}>
                    <ShareIcon /> Share
                  </button>
                ) : null}
                {shareExtra}
              </div>
            ) : null}

            {plan.relaxed.length > 0 ? (
              <p className="notice">
                <strong>Your limits did not allow a plan, so these were loosened:</strong> {plan.relaxed.join("; ")}.
              </p>
            ) : null}
            {plan.warnings.map((w) => (
              <p className="notice" key={w}>
                {w}
              </p>
            ))}

            <div className="segments" role="group" aria-label="View" style={{ margin: "16px 0 12px" }}>
              <button type="button" aria-pressed={tab === "stops"} onClick={() => setTab("stops")}>
                Stops
              </button>
              <button type="button" aria-pressed={tab === "timeline"} onClick={() => setTab("timeline")}>
                Hour by hour
              </button>
              {option.advice ? (
                <button type="button" aria-pressed={tab === "driving"} onClick={() => setTab("driving")}>
                  Driving
                </button>
              ) : null}
            </div>

            {tab === "stops" ? (
              charges.length === 0 ? (
                <div className="empty">
                  <h3>No charging needed</h3>
                  <p className="muted">You reach the destination on the charge you leave with.</p>
                </div>
              ) : (
                charges.map((e, i) => (
                  <StopCard
                    key={e.placed.charger.id + i}
                    e={e}
                    number={e.own ? null : `Stop ${publicStops.indexOf(e) + 1} of ${publicStops.length}`}
                    settings={result.settings}
                    total={s.distanceKm}
                    theirs={theirs}
                  />
                ))
              )
            ) : tab === "driving" && option.advice ? (
              <Driving advice={option.advice} />
            ) : (
              <Timeline option={option} />
            )}
          </>
        )}

        <details className="more">
          <summary>How this plan was worked out</summary>
          <div className="panel small">
            <ul style={{ listStyle: "disc", marginLeft: 18 }}>
              {trip.because.map((line) => (
                <li key={line}>{line}</li>
              ))}
              <li>
                {option.weather
                  ? `Weather looked up along the route (${option.weather.source === "forecast" ? "forecast" : "same dates last year"}): ${option.weather.minC} to ${option.weather.maxC} °C`
                  : `${result.settings.ambientC} °C throughout, as entered`}
                , {result.settings.traffic} traffic, {option.climbM} m of climbing
              </li>
              <li>
                Full-charge range in these conditions: about {Math.round(s.rangeKm)} km ({Math.round(s.avgWhPerKm)} Wh per km)
              </li>
              <li>
                {plan.candidatesConsidered} chargers near this route were weighed, from{" "}
                {used.length ? used.map((r) => `${SOURCE_NAMES[r.source] ?? r.source} (${r.count})`).join(" and ") : "no source"}
              </li>
              {missing.map((r) => (
                <li key={r.source}>
                  {SOURCE_NAMES[r.source] ?? r.source} gave nothing: {r.note}
                </li>
              ))}
            </ul>
            <p style={{ marginTop: 8 }}>
              Times are estimates. Charger status changes daily, so check the operator app before
              each stop.
            </p>
          </div>
        </details>
        {below?.(option)}
      </div>
        </section>
      </div>
    </>
  );
}

function TripBar({
  trip,
  onBack,
  backHref,
  byline,
}: {
  trip: PlannedTrip;
  onBack?: () => void;
  backHref?: string;
  byline?: string;
}) {
  return (
    <header className={`tripbar ${onBack || backHref ? "" : "is-plain"}`}>
      {onBack ? (
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back to planning">
          <BackIcon />
        </button>
      ) : backHref ? (
        <Link href={backHref} className="icon-btn" aria-label="Back to Explore">
          <BackIcon />
        </Link>
      ) : null}
      <div style={{ minWidth: 0 }}>
        <strong>{trip.title}</strong>
        <span>Leaving {when(trip.request.departAt)}</span>
        {byline ? <span className="byline">{byline}</span> : null}
      </div>
    </header>
  );
}
