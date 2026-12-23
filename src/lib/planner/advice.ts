import { chargeMinutes } from "./charging";
import { consumptionWhPerKm } from "./energy";
import type { ProfilePoint, TripEvent, TripPlan, TripSettings, Vehicle } from "./types";

/**
 * Driving guidance for a finished plan.
 *
 * Everything here is worked out from the plan itself: how much charge each
 * stretch leaves in hand, what ten km/h either way would do to it, the climb,
 * the temperature and the time of day. Nothing is free-written.
 */

export type Pace = "ease" | "steady" | "spare";

export interface LegAdvice {
  /** Index in plan.events of the first drive of this stretch. */
  eventIndex: number;
  from: string;
  to: string;
  fromKm: number;
  toKm: number;
  startAt: string;
  endAt: string;
  arriveSoc: number;
  /** ease = hold back, steady = drive to plan, spare = room to go faster. */
  pace: Pace;
  headline: string;
  notes: string[];
}

export interface WeatherSummary {
  source: "forecast" | "last-year";
  minC: number;
  maxC: number;
  /** Temperature when and where the car is expected to be. */
  points: { km: number; at: string; tempC: number }[];
  /** Extra energy against a mild 22 °C day, percent (negative if it helps). */
  impactPct: number;
  /** The same, as kilometres of full-charge range. */
  impactKm: number;
  notes: string[];
}

export interface Advice {
  legs: LegAdvice[];
  /** Full-charge range at a steady speed in this trip's load and weather. */
  speedTable: { kmh: number; rangeKm: number }[];
  /** Habits that stretch range, with this car's numbers where they exist. */
  technique: string[];
  /** What to expect from the road and other traffic. */
  traffic: string[];
}

export interface AdviceInput {
  plan: TripPlan;
  profile: ProfilePoint[];
  /** The same route at 10 km/h under and over the planned cruise speed. */
  slower: ProfilePoint[];
  faster: ProfilePoint[];
  vehicle: Vehicle;
  settings: TripSettings;
  weather?: WeatherSummary | null;
  /** Temperature at a route position, when weather is known. */
  tempAtKm?: (km: number) => number;
}

const hourOf = (iso: string) => Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60;
const shortName = (label: string) => label.split(",")[0].trim();

function indexAtKm(profile: ProfilePoint[], km: number): number {
  let lo = 0;
  let hi = profile.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (profile[mid].km < km) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

type Stop = Extract<TripEvent, { type: "charge" }>;

export function buildAdvice(input: AdviceInput): Advice {
  const { plan, profile, slower, faster, vehicle: v, settings: s } = input;
  const pct = (kwh: number) => (kwh / v.usableKwh) * 100;
  const legs: LegAdvice[] = [];

  /**
   * The charge a stretch has to arrive with. At a public charger or the end
   * that is the traveller's buffer. At one of their own stops it is whatever
   * the road after it needs, less what the stay can still add.
   */
  const floorAt = (i: number): number => {
    const e = plan.events[i];
    if (e.type === "arrive") return s.destinationMinSoc;
    if (e.type !== "charge" || !e.own) return s.minArrivalSoc;
    const n = plan.events.findIndex((x, j) => j > i && (x.type === "charge" || x.type === "arrive"));
    const next = plan.events[n];
    const nextIn = next.type === "charge" ? next.socIn : next.type === "arrive" ? next.soc : 0;
    const needed = floorAt(n) + e.socOut - nextIn;
    if (e.placed.score.kw === undefined) return Math.max(s.hardFloorSoc, needed);
    // A battery that filled up early had time to take on more than it did.
    const could = e.chargeMin > 0 ? ((e.socOut - e.socIn) * e.dwellMin) / e.chargeMin : 100;
    return Math.max(s.hardFloorSoc + 5, needed - could);
  };

  // A stretch runs from one departure (start or charger) to the next arrival.
  let from = "";
  let fromKm = 0;
  let first = -1;
  let startAt = "";
  for (let i = 0; i < plan.events.length; i++) {
    const e = plan.events[i];
    if (e.type === "depart") {
      from = shortName(e.label);
      fromKm = 0;
    } else if (e.type === "drive" && first < 0) {
      first = i;
      startAt = e.startAt;
    } else if (e.type === "charge" && first < 0) {
      // No drive before it: the stop is right where the car already was.
      from = e.own ? shortName(e.placed.charger.name) : e.placed.charger.name;
    } else if ((e.type === "charge" || e.type === "arrive") && first >= 0) {
      const isEnd = e.type === "arrive";
      const own = !isEnd && !!e.own;
      const toKm = isEnd ? plan.summary.distanceKm : e.placed.km;
      const to = isEnd ? shortName(e.label) : own ? shortName(e.placed.charger.name) : e.placed.charger.name;
      const arriveSoc = isEnd ? e.soc : e.socIn;
      const endAt = isEnd ? e.at : e.arriveAt;
      const floor = floorAt(i);
      const goal = own ? `the ${Math.round(floor)}% you need there` : `your ${floor}% buffer`;
      const a = indexAtKm(profile, fromKm);
      const b = indexAtKm(profile, toKm);
      const used = profile[b].kwh - profile[a].kwh;
      const gain = Math.max(0, pct(used - (slower[b].kwh - slower[a].kwh)));
      const cost = Math.max(0, pct(faster[b].kwh - faster[a].kwh - used));
      const margin = arriveSoc - floor;
      const distance = Math.round(toKm - fromKm);
      const notes: string[] = [];

      let pace: Pace;
      let headline: string;
      if (margin < 4) {
        pace = "ease";
        headline = `Hold ${s.cruiseKmh} km/h or less: you arrive with ${Math.round(arriveSoc)}%, right on ${goal}.`;
        notes.push(
          `Easing to ${s.cruiseKmh - 10} km/h on the open stretches adds about ${Math.max(1, Math.round(gain))}% on arrival.`,
        );
      } else if (margin - cost >= 8) {
        pace = "spare";
        headline = `Charge to spare: you arrive with ${Math.round(arriveSoc)}%, ${Math.round(margin)}% above ${own ? "what you need there" : "your buffer"}.`;
        notes.push(
          `Cruising at ${s.cruiseKmh + 10} km/h would still leave about ${Math.round(arriveSoc - cost)}%.`,
        );
      } else {
        pace = "steady";
        headline = `Drive to plan at ${s.cruiseKmh} km/h: you arrive with ${Math.round(arriveSoc)}%.`;
        notes.push(
          `Ten km/h faster costs about ${Math.max(1, Math.round(cost))}% over these ${distance} km; ten slower gives about ${Math.max(1, Math.round(gain))}% back.`,
        );
      }

      const ea = profile[a].elevM;
      const eb = profile[b].elevM;
      if (ea !== undefined && eb !== undefined) {
        const net = Math.round((eb - ea) / 10) * 10;
        if (net >= 250) notes.push(`Climbs ${net} m overall, so consumption runs high until the top.`);
        else if (net <= -250) notes.push(`Drops ${-net} m overall. Regeneration on the descents wins some charge back.`);
      }

      if (input.tempAtKm) {
        const t = Math.round(input.tempAtKm((fromKm + toKm) / 2));
        if (t >= 36) notes.push(`Around ${t} °C here. Cool the cabin while still plugged in so the battery does not pay for it.`);
        else if (t <= 10) notes.push(`Around ${t} °C here. Heat the cabin while still plugged in; a cold battery also gives a little less.`);
      }

      const startH = hourOf(startAt);
      const endH = hourOf(endAt);
      const crossesMidnight = endAt.slice(0, 10) !== startAt.slice(0, 10);
      if (crossesMidnight || startH >= 21.5 || endH <= 5 || startH < 4.5)
        notes.push("Night stretch: slow trucks, unlit vehicles and animals on the road. Stay near 80 km/h and use high beam with care.");
      else if (endH > 18 && startH < 20.5)
        notes.push("Runs into the evening: towns along the highway get busy from about 5 to 8 pm, and oncoming glare starts after sunset.");
      else if (startH >= 7.5 && startH < 10.5 && fromKm < 5)
        notes.push("Leaving in the morning rush: the first 20 to 30 km out of the city will be slower than the rest.");

      if (!isEnd && !own && (e as Stop).backups.length === 0)
        notes.push(`${to} has no backup charger within reach. Check it in the operator app before you leave ${from}.`);

      legs.push({
        eventIndex: first,
        from,
        to,
        fromKm,
        toKm,
        startAt,
        endAt,
        arriveSoc,
        pace,
        headline,
        notes: notes.slice(0, 4),
      });
      from = to;
      fromKm = toKm;
      first = -1;
    }
  }

  const payloadKg = s.passengers * 70 + s.luggageKg;
  const speedTable = [80, 90, 100, 110, 120].map((kmh) => ({
    kmh,
    rangeKm: Math.round(
      (v.usableKwh * 1000) /
        consumptionWhPerKm(v, {
          speedKmh: kmh,
          payloadKg,
          ambientC: s.ambientC,
          acOn: s.acOn,
          calibration: s.calibration,
        }),
    ),
  }));
  const at = (kmh: number) => speedTable.find((r) => r.kmh === kmh)!.rangeKm;
  const fastKw = Math.max(120, v.dcMaxKw);
  const bulk = Math.round(chargeMinutes(v, 30, 80, fastKw));
  const top = Math.round(chargeMinutes(v, 80, 100, fastKw));

  const technique = [
    `Speed is the biggest lever. Holding 90 instead of 110 km/h is worth about ${at(90) - at(110)} km on a full charge in today's conditions.`,
    "Hold a steady speed and lift early for slow traffic. Braking late and accelerating hard to regain speed spends energy that regeneration only partly returns.",
    `Charge from low to about 80% and move on. On a fast charger this car takes about ${bulk} minutes from 30 to 80%, but about ${top} more to go from 80 to 100%.`,
    "Set the cabin temperature while plugged in, then keep the climate on recirculate. Heating or cooling a soaked cabin from the battery costs several kilometres.",
    "Check tyre pressures cold before you leave. Soft tyres and a roof load both cost range at highway speed.",
    "Trust the car's own range estimate less in the first 20 km: it has not yet seen today's speed, load and weather.",
  ];

  const traffic = [
    "Leave by 6 am if you can. You clear city traffic before it builds and do the longest stretch in cool air.",
    "On national highways the right lane is often held by slow trucks. Expect to average 60 to 70 km/h even when you cruise at 100; the plan's times already assume this.",
    "Access-controlled expressways let you hold a steady speed, but chargers sit only at wayside amenities, often far apart. Do not pass one below your buffer.",
    "Towns, toll plazas and flyover construction are where time goes. Keep FASTag balance topped up and use the tagged lanes.",
    "Charging bays at popular food stops fill up from about noon to 2 pm and again after 7 pm. Arriving a little before the meal rush usually means no queue.",
  ];
  if (plan.events.some((e) => e.type === "charge" && e.overnight && !e.own))
    traffic.push("At the night halt, charge when you arrive, not in the morning: bays are free late in the evening and you leave with a full plan.");
  for (const note of input.weather?.notes ?? []) traffic.push(note);

  return { legs, speedTable, technique, traffic };
}
