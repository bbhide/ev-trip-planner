import { DEFAULT_BRIEF } from "./planner/brief";
import { haversineKm } from "./planner/geo";
import type { LatLng, PlacedCharger, TripEvent } from "./planner/types";
import type { RoutePlan } from "./service";
import type { Place, PlannedTrip } from "./trips";

/** How much of each end is kept off the shared map. */
export const HIDE_KM = 2;

const START_AREA = "Start area";
const END_AREA = "Destination area";
const OWN_CHARGER = "Private charger";

const STATES = new Set(
  (
    "andhra pradesh,arunachal pradesh,assam,bihar,chhattisgarh,goa,gujarat,haryana,himachal pradesh,jharkhand," +
    "karnataka,kerala,madhya pradesh,maharashtra,manipur,meghalaya,mizoram,nagaland,odisha,punjab,rajasthan," +
    "sikkim,tamil nadu,telangana,tripura,uttar pradesh,uttarakhand,west bengal,andaman and nicobar islands," +
    "chandigarh,dadra and nagar haveli and daman and diu,delhi,jammu and kashmir,ladakh,lakshadweep,puducherry"
  ).split(","),
);

/** Words that mark a street, building or plot rather than a locality. */
const TOO_EXACT =
  /\d|\b(road|rd|street|st|marg|lane|gali|path|highway|cross|tower|towers|building|bldg|apartments?|apts?|society|chs|residency|heights|villa|flat|plot|wing|block|floor|house|near|opp|opposite|behind)\b/i;

/**
 * Turns a stored address into a locality fit to publish. The first part of an
 * address with several parts is never used, because that is where the building
 * or house name sits. When in doubt this errs towards the wider area:
 * "Jaipur, Rajasthan, India" becomes "Rajasthan", since nothing in the text
 * says whether "Jaipur" is a city or the name of a house.
 */
export function areaName(label: string, fallback: string): string {
  const parts = label
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 1) return TOO_EXACT.test(parts[0]) ? fallback : parts[0];

  const rest = parts
    .slice(1)
    // Drop postcodes, which sit next to the state: "Maharashtra 400091".
    .map((p) => p.replace(/\b\d{3}\s?\d{3}\b/g, "").trim())
    .filter((p) => p && p.toLowerCase() !== "india");
  const state = rest.find((p) => STATES.has(p.toLowerCase()));
  const local = rest.filter((p) => !STATES.has(p.toLowerCase()));
  // Two names only when a more exact third one is being left out. With just
  // two, the first is often a street or society.
  const picked = (local.length >= 3 ? local.slice(-2) : local.slice(-1)).filter((p) => !TOO_EXACT.test(p));
  return picked.length ? picked.join(", ") : (state ?? fallback);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const blur = (p: Place, label: string): Place => ({ lat: round2(p.lat), lng: round2(p.lng), label });
/** The same for a via point, keeping how long they stop and what they charge with. */
const blurVia = (p: Place, label: string): Place => ({ ...p, ...blur(p, label) });

/**
 * The public name for a place with someone's own charger. A name without an
 * address is usually one they made up ("Nani's house"), so it is not used.
 */
const ownArea = (label: string) => (label.includes(",") ? areaName(label, OWN_CHARGER) : OWN_CHARGER);

const blurPlaced = (p: PlacedCharger, name: string): PlacedCharger => ({
  ...p,
  charger: { ...p.charger, name, address: undefined, lat: round2(p.charger.lat), lng: round2(p.charger.lng) },
});

const withoutCharger = ({ lat, lng, label }: Place): Place => ({ lat, lng, label });

/** The title a shared trip is shown under. Also what Explore searches. */
export function sharedTitle(
  trip: { title: string; request: { origin: { label: string }; destination: { label: string } } },
  hideEnds: boolean,
): string {
  if (!hideEnds) return trip.title;
  const from = areaName(trip.request.origin.label, START_AREA);
  const to = areaName(trip.request.destination.label, END_AREA);
  return `${from} to ${to}`;
}

/** Drops the first and last stretch of the line. Never returns an empty line. */
function trimLine(line: [number, number][], origin: LatLng, destination: LatLng): [number, number][] {
  if (!line.length) return line;
  // The line starts where the road does, which can be some way from the
  // address itself, so keep clear of both.
  const clearOf = (points: LatLng[]) => ([lat, lng]: [number, number]) =>
    points.every((p) => haversineKm(p, { lat, lng }) >= HIDE_KM);
  const at = ([lat, lng]: [number, number]) => ({ lat, lng });
  const start = line.findIndex(clearOf([origin, at(line[0])]));
  const end = line.findLastIndex(clearOf([destination, at(line[line.length - 1])]));
  if (start >= 0 && end > start) return line.slice(start, end + 1);
  // Too short a trip to trim: a straight line between the blurred ends keeps
  // the map working without tracing the real roads.
  return [
    [round2(origin.lat), round2(origin.lng)],
    [round2(destination.lat), round2(destination.lng)],
  ];
}

function stripOption(o: RoutePlan): RoutePlan {
  return {
    ...o,
    // Provider notes can hold raw error text from our own servers.
    sources: o.sources.map(({ source, count }) => ({ source, count })),
    plan: {
      ...o.plan,
      events: o.plan.events.map((e): TripEvent => {
        if (e.type !== "charge") return e;
        // The screen shows the score and its reasons, never the raw reviews.
        const slim = <T extends typeof e.placed>(p: T): T => ({ ...p, charger: { ...p.charger, reviews: undefined } });
        return { ...e, placed: slim(e.placed), backups: e.backups.map((b) => ({ ...b, placed: slim(b.placed) })) };
      }),
    },
  };
}

/**
 * Hides where the traveller's own chargers are: each is somebody's home. The
 * map line is also cut near them, or it would lead to the door.
 */
function hideOwnChargers(o: RoutePlan): RoutePlan {
  const homes: LatLng[] = [];
  const names = new Map<string, string>();
  const events = o.plan.events.map((e): TripEvent => {
    if (e.type !== "charge" || !e.own || e.placed.score.kw === undefined) return e;
    const { name, lat, lng } = e.placed.charger;
    const area = ownArea(name);
    homes.push({ lat, lng });
    // The driving guidance uses the first part of the name only.
    names.set(name.split(",")[0].trim(), area);
    return { ...e, placed: blurPlaced(e.placed, area) };
  });
  if (!homes.length) return o;
  const rename = (name: string) => names.get(name) ?? name;
  return {
    ...o,
    line: o.line.filter(
      ([lat, lng], i) =>
        i === 0 || i === o.line.length - 1 || homes.every((h) => haversineKm(h, { lat, lng }) >= HIDE_KM),
    ),
    plan: { ...o.plan, events },
    advice: o.advice && {
      ...o.advice,
      legs: o.advice.legs.map((leg) => ({
        ...leg,
        from: rename(leg.from),
        to: rename(leg.to),
        notes: leg.notes.map((n) =>
          n.replace(`before you leave ${leg.from}.`, () => `before you leave ${rename(leg.from)}.`),
        ),
      })),
    },
  };
}

function hideOptionEnds(o: RoutePlan, origin: Place, destination: Place, from: string, to: string): RoutePlan {
  const line = trimLine(o.line, origin, destination);
  const ends: { points: LatLng[]; standIn: [number, number] }[] = o.line.length
    ? [
        { points: [origin, { lat: o.line[0][0], lng: o.line[0][1] }], standIn: line[0] },
        {
          points: [destination, { lat: o.line[o.line.length - 1][0], lng: o.line[o.line.length - 1][1] }],
          standIn: line[line.length - 1],
        },
      ]
    : [];
  const legs = o.advice?.legs ?? [];
  return {
    ...o,
    line,
    plan: {
      ...o.plan,
      events: o.plan.events.map((e): TripEvent => {
        if (e.type === "depart") return { ...e, label: from };
        if (e.type === "arrive") return { ...e, label: to };
        if (e.type === "charge" && e.own) {
          const at = e.placed.charger;
          return haversineKm(at, origin) < HIDE_KM || haversineKm(at, destination) < HIDE_KM
            ? { ...e, placed: blurPlaced(e.placed, areaName(at.name, "Stop")) }
            : e;
        }
        if (e.type !== "break") return e;
        const near = ends.find((x) => x.points.some((p) => haversineKm(p, e) < HIDE_KM));
        // Moved to where the visible line begins or ends rather than emptied:
        // the map and its links need a real coordinate.
        return near ? { ...e, lat: near.standIn[0], lng: near.standIn[1], place: undefined } : e;
      }),
    },
    advice: o.advice && {
      ...o.advice,
      // The guidance quotes the start and destination by their short names.
      legs: legs.map((leg, i) => {
        const first = i === 0;
        const last = i === legs.length - 1;
        return {
          ...leg,
          from: first ? from : leg.from,
          to: last ? to : leg.to,
          notes: first ? leg.notes.map((n) => n.replace(`before you leave ${leg.from}.`, () => `before you leave ${from}.`)) : leg.notes,
        };
      }),
    },
  };
}

/**
 * The copy of a trip that other people may see. Pure: the input is untouched.
 *
 * Always removed: the trip and garage ids (both become 0), who is in the car,
 * the owner's settings changes and range calibration, raw charger reviews and
 * provider error text. Stops at a private charger lose their name, address and
 * exact position.
 *
 * With `hideEnds`, also: both ends become a locality name with coordinates
 * rounded to about a kilometre, about 2 km is cut from each end of every map
 * line, and breaks or via points inside that zone are moved out or blurred.
 */
export function sanitiseTrip(trip: PlannedTrip, hideEnds: boolean): PlannedTrip {
  const { request, result } = trip;
  const base: PlannedTrip = {
    id: 0,
    title: sharedTitle(trip, hideEnds),
    request: {
      origin: withoutCharger(request.origin),
      destination: withoutCharger(request.destination),
      via: request.via.map((v) => (v.charger ? blurVia(v, ownArea(v.label)) : v)),
      departAt: request.departAt,
      garageId: 0,
      brief: { ...request.brief, party: DEFAULT_BRIEF.party },
      overrides: {},
    },
    result: {
      options: result.options.map((o) => hideOwnChargers(stripOption(o))),
      settings: { ...result.settings, calibration: 1 },
      temperatureSource: result.temperatureSource,
    },
    because: trip.because,
    createdAt: trip.createdAt,
    // Set by the caller, which knows which link is being viewed.
    shareToken: "",
  };
  if (!hideEnds) return base;

  const { origin, destination } = request;
  const from = areaName(origin.label, START_AREA);
  const to = areaName(destination.label, END_AREA);
  return {
    ...base,
    request: {
      ...base.request,
      origin: blur(origin, from),
      destination: blur(destination, to),
      via: base.request.via.map((v, i) => {
        // Measured from the exact place; private chargers are blurred already.
        const exact = request.via[i];
        return !v.charger && (haversineKm(exact, origin) < HIDE_KM || haversineKm(exact, destination) < HIDE_KM)
          ? blurVia(v, areaName(v.label, "Stop"))
          : v;
      }),
    },
    result: {
      ...base.result,
      options: base.result.options.map((o) => hideOptionEnds(o, origin, destination, from, to)),
    },
  };
}
