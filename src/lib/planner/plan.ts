import { chargeMinutes, socAfterMinutes } from "./charging";
import { estimateRangeKm } from "./energy";
import { haversineKm } from "./geo";
import { hasFood, scoreCharger } from "./scoring";
import type {
  BackupOption,
  Charger,
  LatLng,
  Meal,
  PlacedCharger,
  PlannedStay,
  ProfilePoint,
  RouteData,
  TripEvent,
  TripPlan,
  TripSettings,
  Vehicle,
} from "./types";

/** Minutes lost per stop to parking, starting the session and paying. */
const STOP_OVERHEAD_MIN = 6;
/** Minutes of "expected trouble" charged per missing score point. */
const RISK_MIN_PER_POINT = 0.35;
/** Extra cost for a stop that has no reachable backup charger. */
const NO_BACKUP_PENALTY_MIN = 12;
/** Power assumed when a charger does not list its speed. */
const UNKNOWN_KW = 30;
/** Detours run on slow local roads. */
const DETOUR_KMH = 30;
const MIN_LEG_KM = 25;
/** Share of a home charger's power that reaches the battery. */
const AC_TO_BATTERY = 0.9;
/** How far past the usual end of the day it is worth driving to sleep at one's own place. */
const OWN_BED_GRACE_MIN = 120;
/** Cost of paying for a charge right before reaching one's own charger. */
const JUST_BEFORE_OWN_MIN = 15;
/** Rough length of a public charging stop, for looking ahead. */
const TYPICAL_STOP_MIN = 35;
/** Shortest time in which people can eat at a place they are staying. */
const QUICK_MEAL_MIN = 20;

// ---- time helpers: naive local timestamps, no timezone maths ---------------

const parseLocal = (iso: string) => new Date(`${iso.slice(0, 16)}:00Z`).getTime();
const fmtLocal = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};
const dayStartMs = (ms: number) => Math.floor(ms / 864e5) * 864e5;
const MIN = 60_000;

// ---- placing chargers on the route -----------------------------------------

/** Projects chargers onto the route profile and scores them. */
export function placeChargers(
  profile: ProfilePoint[],
  chargers: Charger[],
  vehicle: Vehicle,
  now: Date = new Date(),
): PlacedCharger[] {
  // Coarse grid over profile points so each charger checks only nearby ones.
  const cell = 0.1;
  const grid = new Map<string, number[]>();
  profile.forEach((p, i) => {
    const key = `${Math.floor(p.lat / cell)}:${Math.floor(p.lng / cell)}`;
    const list = grid.get(key);
    if (list) list.push(i);
    else grid.set(key, [i]);
  });
  const placed: PlacedCharger[] = [];
  for (const charger of chargers) {
    const cx = Math.floor(charger.lat / cell);
    const cy = Math.floor(charger.lng / cell);
    let best = -1;
    let bestD = Infinity;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of grid.get(`${cx + dx}:${cy + dy}`) ?? []) {
          const d = haversineKm(charger, profile[i]);
          if (d < bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    if (best < 0) continue;
    const detourKm = bestD * 2 * 1.3 + 0.3;
    placed.push({
      charger,
      score: scoreCharger(charger, vehicle.connector, now),
      km: profile[best].km,
      profileIndex: best,
      offRouteKm: bestD,
      detourKm,
      detourMin: (detourKm / DETOUR_KMH) * 60,
    });
  }
  return placed.sort((a, b) => a.km - b.km);
}

// ---- stop selection --------------------------------------------------------

interface Node {
  km: number;
  idx: number;
  /** Set for a public charger. */
  placed?: PlacedCharger;
  /** Set for a stop the traveller asked for. */
  stay?: Stay;
  /** Charge to arrive with here, where it differs from the usual buffer. */
  floor?: number;
}

/** A stop the traveller asked for: the plan has to include it, in this order. */
interface Stay {
  order: number;
  km: number;
  idx: number;
  /** Power reaching the battery, kW; 0 without a charger. */
  kw: number;
  overnight: boolean;
  /** Length of the stop. For a night this is the best estimate so far. */
  minutes: number;
  /** Stand-in for a public charger, so the plan's events all look alike. */
  placed: PlacedCharger;
}

interface Limits {
  minArrivalSoc: number;
  maxChargeSoc: number;
  maxOffRouteKm: number;
  minChargerKw: number;
}

interface Ctx {
  profile: ProfilePoint[];
  vehicle: Vehicle;
  settings: TripSettings;
  avgWhPerKm: number;
}

const stationKw = (p: PlacedCharger) => p.score.kw ?? UNKNOWN_KW;

function legEnergyKwh(ctx: Ctx, a: Node, b: Node): number {
  const route = ctx.profile[b.idx].kwh - ctx.profile[a.idx].kwh;
  const detourKm = (a.placed?.detourKm ?? 0) / 2 + (b.placed?.detourKm ?? 0) / 2;
  return route + (detourKm * ctx.avgWhPerKm * 0.8) / 1000;
}

function legDriveMin(ctx: Ctx, a: Node, b: Node): number {
  const route = ctx.profile[b.idx].min - ctx.profile[a.idx].min;
  return route + (a.placed?.detourMin ?? 0) / 2 + (b.placed?.detourMin ?? 0) / 2;
}

function usable(p: PlacedCharger, limits: Limits): boolean {
  if (p.charger.closed) return false;
  if (p.offRouteKm > limits.maxOffRouteKm) return false;
  if (p.score.score < 25) return false;
  if (p.score.kw !== undefined && p.score.kw < limits.minChargerKw) return false;
  return true;
}

/** Marks which candidates have another decent charger within emergency reach. */
function findBackupFlags(ctx: Ctx, cands: PlacedCharger[], limits: Limits): boolean[] {
  const reserveKwh =
    ((limits.minArrivalSoc - ctx.settings.hardFloorSoc) / 100) * ctx.vehicle.usableKwh;
  return cands.map((c, i) => {
    for (let j = 0; j < cands.length; j++) {
      if (j === i) continue;
      const o = cands[j];
      if (o.km < c.km - 15) continue;
      if (o.score.score < 45) continue;
      if (haversineKm(c.charger, o.charger) < 0.3) continue;
      const kwh =
        Math.abs(ctx.profile[o.profileIndex].kwh - ctx.profile[c.profileIndex].kwh) +
        ((o.detourKm / 2 + c.detourKm / 2) * ctx.avgWhPerKm) / 1000;
      if (kwh <= reserveKwh) return true;
      if (o.km > c.km && kwh > reserveKwh) break;
    }
    return false;
  });
}

/**
 * Picks the charging stops that minimise total trip time plus risk.
 *
 * Shortest path over a graph whose nodes are the origin, every usable
 * charger (in route order) and the destination. Leaving a charger, the car
 * takes on exactly enough to reach the next node at the planned arrival
 * level, so the charge state at each node is known and one label per node is
 * enough. Returns the chosen stops, or null when no chain reaches the end.
 *
 * Stays with the traveller's own charger cut the route into sections, and no
 * edge may jump over one. What such a stay adds is fixed by its length, so how
 * full the car arrives decides how far it gets afterwards. Each stay therefore
 * appears once per possible arrival level, and the path picks among them:
 * arriving low is cheapest unless the next section needs more.
 *
 * Stays without a charger are left out. Nothing changes there, so the leg
 * across one is held to the usual buffer at the next place that can charge.
 */
function solveStops(
  ctx: Ctx,
  placed: PlacedCharger[],
  limits: Limits,
  stays: Stay[],
  start: Node & { soc: number } = { km: 0, idx: 0, soc: ctx.settings.startSoc },
): { stops: Node[]; considered: number } | null {
  const { vehicle: v, settings: s, profile } = ctx;
  const cands = placed.filter((p) => usable(p, limits) && p.km > start.km);
  const backups = findBackupFlags(ctx, cands, limits);
  const last = profile.length - 1;

  const nodes: Node[] = [start];
  /** For each node, the last one it may drive to: the end of its section. */
  const until: number[] = [];
  const hasBackup = new Set<Node>();
  let sectionKm = -Infinity;
  const closeSection = (endKm: number, ends: Node[]) => {
    cands.forEach((p, i) => {
      if (p.km <= sectionKm || p.km > endKm) return;
      const node: Node = { km: p.km, idx: p.profileIndex, placed: p };
      if (backups[i]) hasBackup.add(node);
      nodes.push(node);
    });
    while (until.length < nodes.length) until.push(nodes.length + ends.length - 1);
    nodes.push(...ends);
    sectionKm = endKm;
  };
  for (const stay of stays) {
    if (!stay.kw) continue;
    const levels: Node[] = [];
    for (let floor = ownFloor(s); floor < 100; floor += 5)
      levels.push({ km: stay.km, idx: stay.idx, stay, floor });
    closeSection(stay.km, levels);
  }
  closeSection(Infinity, [{ km: profile[last].km, idx: last, floor: s.destinationMinSoc }]);

  const n = nodes.length;
  const pct = (kwh: number) => (kwh / v.usableKwh) * 100;
  const cost = new Array<number>(n).fill(Infinity);
  const rank = new Array<number>(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const arrSoc = new Array<number>(n).fill(0);
  cost[0] = 0;
  rank[0] = 0;
  arrSoc[0] = start.soc;

  for (let i = 0; i < n - 1; i++) {
    if (cost[i] === Infinity) continue;
    const from = nodes[i];
    /** Charge on leaving, where the stop itself decides it: the start and own chargers. */
    const leaveSoc =
      i === 0 ? start.soc : from.stay ? socAfterStay(ctx, from.stay, arrSoc[i], from.stay.minutes) : null;
    const end = nodes[until[i]];
    const lowestFloor = Math.min(limits.minArrivalSoc, end.stay ? ownFloor(s) : s.destinationMinSoc);
    for (let j = i + 1; j <= until[i]; j++) {
      const to = nodes[j];
      // The arrival levels of one stay are alternatives, not separate stops.
      if (to.stay && to.stay === from.stay) continue;
      if (to.placed && !from.stay && to.km - from.km < MIN_LEG_KM) continue;
      const need = pct(legEnergyKwh(ctx, from, to));
      const floor = to.floor ?? limits.minArrivalSoc;
      const ceiling = leaveSoc ?? limits.maxChargeSoc;
      if (need + floor > ceiling) {
        // Energy only grows with distance, so later nodes are out of reach too.
        if (profile[to.idx].kwh - profile[from.idx].kwh > (v.usableKwh * (100 - lowestFloor)) / 100)
          break;
        continue;
      }
      let charge = 0;
      let arrive: number;
      if (leaveSoc !== null) {
        arrive = leaveSoc - need;
      } else {
        const depart = floor + need;
        if (depart <= arrSoc[i] + 0.5) continue; // no reason to have stopped
        charge =
          chargeMinutes(v, arrSoc[i], depart, stationKw(from.placed!)) + STOP_OVERHEAD_MIN;
        arrive = floor;
      }
      const drive = legDriveMin(ctx, from, to);
      const extraStints = Math.max(0, Math.ceil(drive / s.maxStintMin) - 1);
      let c = cost[i] + charge + drive + extraStints * (s.restMin + 5);
      if (to.placed) {
        c += (100 - to.placed.score.score) * RISK_MIN_PER_POINT;
        if (!hasBackup.has(to)) c += NO_BACKUP_PENALTY_MIN;
      }
      if (to.stay && from.placed && to.km - from.km < MIN_LEG_KM) c += JUST_BEFORE_OWN_MIN;
      // Arriving with spare charge shortens the next session: credit it. After
      // a stay the next session is at some public charger not yet chosen.
      const spareKw = to.placed ? Math.min(stationKw(to.placed), 150) : to.stay ? 60 : Infinity;
      const spare = (((arrive - floor) / 100) * v.usableKwh * 60) / spareKw;
      if (c - spare < rank[j]) {
        rank[j] = c - spare;
        cost[j] = c;
        prev[j] = i;
        arrSoc[j] = arrive;
      }
    }
  }
  if (cost[n - 1] === Infinity) return null;
  const stops: Node[] = [];
  for (let k = prev[n - 1]; k > 0; k = prev[k]) stops.unshift(nodes[k]);
  return { stops, considered: cands.length };
}

// ---- stays the traveller asked for -----------------------------------------

/** Lowest planned level at their own charger: it is dependable, so no big buffer. */
const ownFloor = (s: TripSettings) => s.hardFloorSoc + 5;

function socAfterStay(ctx: Ctx, stay: Stay, soc: number, minutes: number): number {
  return Math.min(100, soc + ((stay.kw * minutes) / 60 / ctx.vehicle.usableKwh) * 100);
}

/** When the car leaves a stay it reached at `at`, having set off that day at `dayBegan`. */
function stayEnds(s: TripSettings, stay: Stay, at: number, dayBegan: number): number {
  if (!stay.overnight) return at + stay.minutes * MIN;
  // Arriving after midnight, the night being slept is the one that began yesterday.
  const pastMidnight = at - dayStartMs(at) < hhmm(s.dayStart) * MIN && dayStartMs(at) > dayStartMs(dayBegan);
  return dayStartMs(at) + (pastMidnight ? 0 : 864e5) + hhmm(s.dayStart) * MIN;
}

/** A long stay that runs past midnight rests the driver just as well as a planned night. */
const isNight = (stay: Stay, from: number, to: number) =>
  stay.overnight || (to - from >= 360 * MIN && dayStartMs(to) > dayStartMs(from));

function placeStays(ctx: Ctx, stays: PlannedStay[]): Stay[] {
  const { profile, vehicle: v, settings: s } = ctx;
  const out = stays.map((p, order): Stay => {
    const after = profile.findIndex((q) => q.km >= p.km);
    let idx = after < 0 ? profile.length - 1 : after;
    if (idx > 0 && p.km - profile[idx - 1].km < profile[idx].km - p.km) idx--;
    const kw = p.chargerKw;
    return {
      order,
      km: profile[idx].km,
      idx,
      kw: kw ? Math.min(kw, v.acMaxKw) * AC_TO_BATTERY : 0,
      overnight: !!p.overnight,
      minutes: p.stayMin ?? 0,
      placed: {
        charger: {
          id: `own-${order}`,
          source: "home",
          name: p.label,
          lat: p.lat,
          lng: p.lng,
          connectors: kw ? [{ type: "Type2", kw }] : [],
        },
        score: { score: 100, kw, reasons: [kw ? "Your own charger" : "A stop you asked for, with no charger"] },
        km: profile[idx].km,
        profileIndex: idx,
        offRouteKm: 0,
        detourKm: 0,
        detourMin: 0,
      },
    };
  });
  // How long a night lasts depends on when the car gets there, which depends
  // on the plan. Start from a rough timetable; planTrip corrects it afterwards.
  let clock = parseLocal(s.departAt);
  let dayBegan = clock;
  let fromMin = 0;
  for (const stay of out) {
    const dayEnd = dayStartMs(clock) + hhmm(s.dayEnd) * MIN;
    const at = clock + (profile[stay.idx].min - fromMin) * 1.25 * MIN;
    clock = Math.max(clock, Math.min(at, dayEnd));
    const leave = stayEnds(s, stay, clock, dayBegan);
    if (isNight(stay, clock, leave)) dayBegan = leave;
    stay.minutes = (leave - clock) / MIN;
    clock = leave;
    fromMin = profile[stay.idx].min;
  }
  return out;
}

/** Puts the stays that need no charging decision back among the chosen stops. */
function withPlainStays(stops: Node[], stays: Stay[]): Node[] {
  const out = [...stops];
  for (const stay of stays) {
    if (stay.kw) continue;
    const at = out.findIndex(
      (n) => n.km > stay.km || (n.km === stay.km && !!n.stay && n.stay.order > stay.order),
    );
    out.splice(at < 0 ? out.length : at, 0, { km: stay.km, idx: stay.idx, stay });
  }
  return out;
}

// ---- itinerary simulation --------------------------------------------------

function indexAtMin(profile: ProfilePoint[], target: number): number {
  let lo = 0;
  let hi = profile.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (profile[mid].min < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function pickBackups(
  ctx: Ctx,
  stop: PlacedCharger,
  socIn: number,
  all: PlacedCharger[],
): BackupOption[] {
  const { vehicle: v, settings: s, profile } = ctx;
  const options: (BackupOption & { rank: number })[] = [];
  for (const o of all) {
    if (o === stop || o.charger.closed) continue;
    if (o.km < stop.km - 15) continue;
    if (o.score.score < 45 || o.offRouteKm > Math.max(5, s.maxOffRouteKm)) continue;
    if (o.score.kw !== undefined && o.score.kw < 25) continue;
    if (haversineKm(stop.charger, o.charger) < 0.3) continue;
    const extraKm = Math.abs(o.km - stop.km) + o.detourKm / 2 + stop.detourKm / 2;
    const kwh =
      Math.abs(profile[o.profileIndex].kwh - profile[stop.profileIndex].kwh) +
      ((o.detourKm / 2 + stop.detourKm / 2) * ctx.avgWhPerKm) / 1000;
    const arrivalSoc = socIn - (kwh / v.usableKwh) * 100;
    if (arrivalSoc < s.hardFloorSoc) {
      if (o.km > stop.km) break;
      continue;
    }
    options.push({ placed: o, extraKm, arrivalSoc, rank: o.score.score - extraKm * 0.6 });
  }
  return options
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 2)
    .map((o) => ({ placed: o.placed, extraKm: o.extraKm, arrivalSoc: o.arrivalSoc }));
}

function simulate(
  ctx: Ctx,
  stops: Node[],
  stays: Stay[],
  all: PlacedCharger[],
  limits: Limits,
  labels: { origin: string; destination: string },
): { events: TripEvent[]; warnings: string[]; nights: Map<Stay, number> } {
  const { vehicle: v, settings: s, profile } = ctx;
  const pct = (kwh: number) => (kwh / v.usableKwh) * 100;
  const last = profile.length - 1;
  const destination: Node = { km: profile[last].km, idx: last, floor: s.destinationMinSoc };
  const nodes: Node[] = [{ km: 0, idx: 0 }, ...withPlainStays(stops, stays), destination];
  const events: TripEvent[] = [];
  const warnings: string[] = [];
  let clock = parseLocal(s.departAt);
  let soc = s.startSoc;
  let dayDriveMin = 0;
  /** When the current day's driving began. */
  let dayBegan = clock;
  /** End of the last night halt at a public charger; 0 when there was none. */
  let haltedUntil = 0;
  /** Actual length of each night at the traveller's own place, minutes. */
  const nights = new Map<Stay, number>();
  const eaten = new Set<string>();
  const mealKey = (m: Meal, at: number) => `${dayStartMs(at)}:${m.name}`;
  const windowOf = (m: Meal, at: number) => {
    const d = dayStartMs(at);
    return { from: d + hhmm(m.start) * MIN, to: d + hhmm(m.end) * MIN };
  };

  events.push({ type: "depart", at: fmtLocal(clock), soc, label: labels.origin });

  for (let k = 1; k < nodes.length; k++) {
    const from = nodes[k - 1];
    const to = nodes[k];
    const isDest = k === nodes.length - 1;
    const driveMin = legDriveMin(ctx, from, to);
    const legKwh = legEnergyKwh(ctx, from, to);
    const etaNoBreaks = clock + driveMin * MIN;

    // Breaks inside the leg: fatigue first, then any meal the leg would skip.
    const breaks: { atMin: number; minutes: number; reason: string }[] = [];
    const stints = Math.max(1, Math.ceil(driveMin / s.maxStintMin));
    for (let b = 1; b < stints; b++) {
      breaks.push({
        atMin: (driveMin * b) / stints,
        minutes: s.restMin,
        reason: "Rest stop: stretch, water, switch drivers",
      });
    }
    for (const m of s.meals) {
      if (eaten.has(mealKey(m, clock))) continue;
      const w = windowOf(m, clock);
      const overlaps = w.from < etaNoBreaks && w.to > clock;
      const reachesStopInWindow = etaNoBreaks >= w.from - 45 * MIN && etaNoBreaks <= w.to;
      if (!overlaps || reachesStopInWindow) continue;
      const wantMin = Math.min(
        driveMin - 15,
        Math.max(20, (w.from + (w.to - w.from) / 3 - clock) / MIN),
      );
      const near = breaks.find((b) => Math.abs(b.atMin - wantMin) <= 50);
      if (near) {
        near.minutes = Math.max(near.minutes, m.minutes);
        near.reason = `${m.name} break (doubles as your rest stop)`;
      } else {
        breaks.push({ atMin: wantMin, minutes: m.minutes, reason: `${m.name} break` });
      }
      eaten.add(mealKey(m, clock));
    }
    breaks.sort((a, b) => a.atMin - b.atMin);

    // Emit drive segments split at the breaks. (A stay can sit right at the
    // start or the destination, with no drive between them.)
    const startMinOnRoute = profile[from.idx].min;
    const routeMin = profile[to.idx].min - startMinOnRoute;
    let segStartFrac = 0;
    let segSoc = soc;
    const moves = driveMin > 0;
    const emitDrive = (endFrac: number) => {
      const frac = endFrac - segStartFrac;
      if (frac <= 0 || !moves) return;
      const minutes = driveMin * frac;
      const kwh = legKwh * frac;
      const fromKm = from.km + (to.km - from.km) * segStartFrac;
      const toKm = from.km + (to.km - from.km) * endFrac;
      const distanceKm = toKm - fromKm;
      events.push({
        type: "drive",
        startAt: fmtLocal(clock),
        endAt: fmtLocal(clock + minutes * MIN),
        fromKm,
        toKm,
        distanceKm,
        driveMin: minutes,
        kwh,
        socStart: segSoc,
        socEnd: segSoc - pct(kwh),
        whPerKm: distanceKm > 0 ? (kwh * 1000) / distanceKm : 0,
      });
      clock += minutes * MIN;
      segSoc -= pct(kwh);
      segStartFrac = endFrac;
    };
    for (const b of breaks) {
      const frac = Math.min(0.97, Math.max(0.03, b.atMin / driveMin));
      emitDrive(frac);
      const at = profile[indexAtMin(profile, startMinOnRoute + routeMin * frac)];
      // Prefer pulling over where there is food and a plug, if one is close.
      const spot = all
        .filter(
          (p) =>
            Math.abs(p.km - at.km) <= 20 &&
            p.km > from.km + 10 &&
            p.km < to.km - 10 &&
            p.offRouteKm <= 1.5 &&
            p.score.score >= 55 &&
            hasFood(p.charger),
        )
        .sort((a, b) => b.score.score - a.score.score)[0];
      events.push({
        type: "break",
        at: fmtLocal(clock),
        minutes: b.minutes,
        km: spot?.km ?? at.km,
        lat: spot?.charger.lat ?? at.lat,
        lng: spot?.charger.lng ?? at.lng,
        reason: b.reason,
        place: spot
          ? `${spot.charger.name}${spot.charger.address ? `, ${spot.charger.address}` : ""} (has a ${spot.score.kw ?? "?"} kW charger if you want a top-up)`
          : undefined,
      });
      clock += b.minutes * MIN;
    }
    emitDrive(1);
    soc -= pct(legKwh);
    dayDriveMin += driveMin;

    if (isDest) {
      events.push({ type: "arrive", at: fmtLocal(clock), soc, label: labels.destination });
      break;
    }

    /** What it takes to leave here for the next place that can charge. */
    const ahead = () => {
      let j = k + 1;
      // Stays without a charger lie on the way but give nothing.
      while (nodes[j].stay && !nodes[j].stay!.kw) j++;
      return {
        isLast: k + 1 === nodes.length - 1,
        driveMin: legDriveMin(ctx, to, nodes[k + 1]),
        required: (nodes[j].floor ?? limits.minArrivalSoc) + pct(legEnergyKwh(ctx, to, nodes[j])),
      };
    };
    /**
     * A meal, night halt or stay can leave more charge than the plan assumed.
     * Re-plan the rest of the trip from here so later stops that are no
     * longer needed drop out. The traveller's own stops always remain.
     */
    const replanFrom = (departSoc: number) => {
      const left = nodes.slice(k + 1).flatMap((x) => x.stay ?? []);
      const again = solveStops(ctx, all, limits, left, { ...to, soc: departSoc });
      if (again) nodes.splice(k + 1, nodes.length, ...withPlainStays(again.stops, left), destination);
    };

    // A stop the traveller asked for.
    if (to.stay) {
      const stay = to.stay;
      const arriveAt = clock;
      const socIn = soc;
      const notes: string[] = [];
      let departAt = stayEnds(s, stay, clock, dayBegan);
      const night = isNight(stay, arriveAt, departAt);
      // Recorded before any extension below, so that the next attempt can
      // charge more on the way instead of waiting here.
      if (night) nights.set(stay, (departAt - arriveAt) / MIN);
      let socOut = socAfterStay(ctx, stay, soc, (departAt - clock) / MIN);
      if (stay.kw) {
        replanFrom(socOut);
        const { required } = ahead();
        if (required > socOut + 0.5) {
          // A late arrival can make the night too short for the plan. Leaving
          // later is the one thing that always helps.
          const target = Math.min(100, required);
          departAt += ((((target - socOut) / 100) * v.usableKwh) / stay.kw) * 60 * MIN;
          socOut = target;
          notes.push(`Stay until ${fmtLocal(departAt).slice(11)}: the next stretch needs ${Math.round(target)}%`);
        }
        const listed = stay.placed.score.kw!;
        if (listed > v.acMaxKw) notes.push(`Your car takes at most ${v.acMaxKw} kW from this kind of charger`);
        if (socOut < 99.5) notes.push("Plug in as soon as you arrive: the plan counts on the whole stay");
      } else {
        notes.push("No charger here: you leave with the charge you arrive with");
      }

      const taken: string[] = [];
      for (let day = dayStartMs(arriveAt); day <= departAt; day += 864e5) {
        for (const m of s.meals) {
          const w = windowOf(m, day);
          // Arriving within the window is enough: the meal may run past its end.
          const start = Math.max(w.from, arriveAt);
          if (start > w.to || departAt - start < QUICK_MEAL_MIN * MIN) continue;
          if (eaten.has(mealKey(m, day))) continue;
          eaten.add(mealKey(m, day));
          if (!taken.includes(m.name)) taken.push(m.name);
        }
      }
      if (night) {
        // As at any night halt, nothing is left to eat on the day of arrival.
        // Someone who arrives after midnight still has that day's meals to come.
        if (dayStartMs(departAt) > dayStartMs(arriveAt))
          for (const m of s.meals) eaten.add(mealKey(m, arriveAt));
        if (stay.overnight && haltedUntil && dayStartMs(haltedUntil) === dayStartMs(arriveAt))
          warnings.push(
            `Your night stop at km ${Math.round(stay.km)} is too far for one day, so there is another night halt before it. Leaving earlier may avoid that.`,
          );
        dayDriveMin = 0;
        dayBegan = departAt;
      } else if (s.overnight) {
        const next = ahead();
        const dayEnd = dayStartMs(dayBegan) + hhmm(s.dayEnd) * MIN;
        const bed = nodes[k + 1].stay ? OWN_BED_GRACE_MIN : next.isLast ? 75 : 15;
        if (departAt + next.driveMin * MIN > dayEnd + bed * MIN)
          warnings.push(
            `After your stop at km ${Math.round(stay.km)} you would be driving late: you leave at ${fmtLocal(departAt).slice(11)}. Consider staying the night there.`,
          );
      }

      events.push({
        type: "charge",
        own: true,
        placed: stay.placed,
        arriveAt: fmtLocal(arriveAt),
        departAt: fmtLocal(departAt),
        socIn,
        socOut,
        kwh: ((socOut - socIn) / 100) * v.usableKwh,
        chargeMin: stay.kw ? ((((socOut - socIn) / 100) * v.usableKwh) / stay.kw) * 60 : 0,
        dwellMin: (departAt - arriveAt) / MIN,
        meal: taken.length ? taken.join(" and ") : undefined,
        overnight: night || undefined,
        backups: [],
        notes,
      });
      clock = departAt;
      soc = socOut;
      continue;
    }

    // Public charging stop.
    const stop = to.placed!;
    const kw = stationKw(stop);
    const notes: string[] = [];
    const socIn = soc;
    const arriveAt = clock;
    /** True when the traveller's own bed for tonight is close enough to push on to. */
    const ownBedAhead = (leaveAt: number, dayEnd: number) => {
      let t = leaveAt;
      let driven = dayDriveMin;
      for (let j = k + 1; j < nodes.length; j++) {
        const leg = legDriveMin(ctx, nodes[j - 1], nodes[j]);
        t += leg * MIN;
        driven += leg;
        const stay = nodes[j].stay;
        const leave = stay ? stayEnds(s, stay, t, dayBegan) : t + TYPICAL_STOP_MIN * MIN;
        if (stay && isNight(stay, t, leave))
          return (
            t <= dayEnd + OWN_BED_GRACE_MIN * MIN && driven <= s.maxDriveHoursPerDay * 60 + OWN_BED_GRACE_MIN
          );
        t = leave;
      }
      return false;
    };

    let next = ahead();
    let target = Math.max(next.required, soc);
    let chargeMin = chargeMinutes(v, soc, target, kw);
    let dwell = Math.max(chargeMin + STOP_OVERHEAD_MIN, s.restMin);

    let mealName: string | undefined;
    for (const m of s.meals) {
      if (eaten.has(mealKey(m, clock))) continue;
      const w = windowOf(m, clock);
      const inWindow = clock >= w.from && clock <= w.to;
      const early = clock >= w.from - 45 * MIN && clock < w.from;
      const nextStopTooLate = clock + (dwell + next.driveMin) * MIN > w.to - 20 * MIN;
      if (inWindow || (early && nextStopTooLate)) {
        mealName = m.name;
        eaten.add(mealKey(m, clock));
        if (m.minutes > dwell) {
          // The car keeps charging while you eat, so bank the extra energy.
          const ceiling = Math.max(limits.maxChargeSoc, 90);
          target = Math.max(
            target,
            socAfterMinutes(v, soc, m.minutes - STOP_OVERHEAD_MIN, kw, ceiling),
          );
          chargeMin = chargeMinutes(v, soc, target, kw);
          dwell = Math.max(m.minutes, chargeMin + STOP_OVERHEAD_MIN);
        }
        if (!hasFood(stop.charger))
          notes.push("No restaurant listed at this charger: check what is nearby or carry food");
        break;
      }
    }
    if (target > next.required + 3) {
      replanFrom(target);
      next = ahead();
    }

    let overnight = false;
    let departAt = clock + dwell * MIN;
    if (s.overnight) {
      const grace = next.isLast ? 75 : 15;
      const dayEnd = dayStartMs(clock) + hhmm(s.dayEnd) * MIN;
      const tooLate = departAt + next.driveMin * MIN > dayEnd + grace * MIN;
      const tooLong = dayDriveMin + next.driveMin > s.maxDriveHoursPerDay * 60 + grace;
      // After midnight the "day" being closed is the previous one.
      const pastMidnight = clock - dayStartMs(clock) < hhmm(s.dayStart) * MIN;
      const tonightEnds = pastMidnight ? dayEnd - 864e5 : dayEnd;
      if ((tooLate || tooLong || pastMidnight) && !ownBedAhead(departAt, tonightEnds)) {
        overnight = true;
        // No hurry at a night halt: fill up so the morning starts strong.
        const full = Math.max(limits.maxChargeSoc, 90);
        if (full > target) {
          target = full;
          replanFrom(target);
          next = ahead();
        }
        chargeMin = chargeMinutes(v, soc, target, kw);
        const resume =
          (pastMidnight ? dayStartMs(clock) : dayStartMs(clock) + 864e5) +
          hhmm(s.dayStart) * MIN;
        departAt = Math.max(resume, clock + (chargeMin + STOP_OVERHEAD_MIN) * MIN);
        dwell = (departAt - clock) / MIN;
        dayDriveMin = 0;
        dayBegan = departAt;
        haltedUntil = departAt;
        for (const m of s.meals) eaten.add(mealKey(m, clock));
        notes.push(
          `Night halt. Charge to ${Math.round(target)}% on arrival (${Math.round(chargeMin)} min), then free the bay and find a hotel nearby`,
        );
      }
    }

    const backups = pickBackups(ctx, stop, socIn, all);
    if (backups.length === 0) {
      notes.push("No backup charger within reach from here: confirm it is working before you commit");
      warnings.push(`${stop.charger.name} (km ${Math.round(stop.km)}) has no reachable backup charger.`);
    }
    if (stop.score.score < 50)
      warnings.push(
        `${stop.charger.name} (km ${Math.round(stop.km)}) is a weak link: score ${stop.score.score}/100.`,
      );
    if (stop.score.kw === undefined)
      notes.push(`Power not listed: time assumes ${UNKNOWN_KW} kW`);
    else if (stop.score.kwEstimated)
      notes.push(`Power not listed: time assumes ${stop.score.kw} kW, typical for this network`);
    if (target > limits.maxChargeSoc + 0.5 && !mealName && !overnight)
      notes.push(`Needs ${Math.round(target)}% to reach the next stop safely`);

    events.push({
      type: "charge",
      placed: stop,
      arriveAt: fmtLocal(arriveAt),
      departAt: fmtLocal(departAt),
      socIn,
      socOut: target,
      kwh: ((target - socIn) / 100) * v.usableKwh,
      chargeMin,
      dwellMin: dwell,
      meal: mealName,
      overnight: overnight || undefined,
      backups,
      notes,
    });
    clock = departAt;
    soc = target;
  }
  return { events, warnings, nights };
}

// ---- public entry point ----------------------------------------------------

export interface PlanInput {
  route: RouteData;
  profile: ProfilePoint[];
  chargers: Charger[];
  vehicle: Vehicle;
  settings: TripSettings;
  labels: { origin: string; destination: string };
  /** Stops the traveller asked for, in route order. The plan always includes them. */
  stays?: PlannedStay[];
  /** They can charge where they are going, so a missing public charger there is no problem. */
  chargeAtDestination?: boolean;
  now?: Date;
}

export function planTrip(input: PlanInput): TripPlan {
  const { route, profile, vehicle: v, settings: s } = input;
  const total = profile[profile.length - 1];
  const ctx: Ctx = {
    profile,
    vehicle: v,
    settings: s,
    avgWhPerKm: (total.kwh * 1000) / Math.max(1, total.km),
  };
  const placed = placeChargers(profile, input.chargers, v, input.now);
  const stays = placeStays(ctx, input.stays ?? []);

  // Try the user's limits first, then loosen one thing at a time.
  const limits: Limits = {
    minArrivalSoc: s.minArrivalSoc,
    maxChargeSoc: s.maxChargeSoc,
    maxOffRouteKm: s.maxOffRouteKm,
    minChargerKw: s.minChargerKw,
  };
  const ladder: [Partial<Limits>, string][] = [
    [{}, ""],
    [{ maxChargeSoc: Math.max(90, s.maxChargeSoc) }, "Charging up to 90% at some stops"],
    [{ maxChargeSoc: 100 }, "Charging up to 100% at some stops"],
    [
      { maxOffRouteKm: Math.max(8, s.maxOffRouteKm * 2) },
      "Using chargers further off the route",
    ],
    [{ minChargerKw: Math.min(25, s.minChargerKw) }, "Using slower chargers"],
    [
      { minArrivalSoc: Math.min(20, s.minArrivalSoc) },
      "Arriving at chargers with 20% instead of your buffer",
    ],
    [
      { minArrivalSoc: Math.min(12, s.minArrivalSoc) },
      "Arriving at chargers with only 12%",
    ],
  ];
  const relaxed: string[] = [];
  let solved: ReturnType<typeof solveStops> = null;
  for (const [change, label] of ladder) {
    const before = JSON.stringify(limits);
    Object.assign(limits, change);
    if (label && JSON.stringify(limits) === before) continue;
    if (label) relaxed.push(label);
    solved = solveStops(ctx, placed, limits, stays);
    if (solved) break;
  }

  const rangeKm = estimateRangeKm(v, s);
  const base = {
    route: { id: route.id, label: route.label, distanceKm: total.km },
    relaxed,
  };
  if (!solved) {
    return {
      ...base,
      feasible: false,
      events: [],
      warnings: [describeGap(ctx, placed, limits, stays)],
      candidatesConsidered: placed.filter((p) => usable(p, limits)).length,
      summary: {
        distanceKm: total.km,
        driveMin: total.min,
        chargeMin: 0,
        breakMin: 0,
        overnightMin: 0,
        totalMin: 0,
        kwh: total.kwh,
        avgWhPerKm: ctx.avgWhPerKm,
        chargeStops: 0,
        arrivalSoc: 0,
        arriveAt: "",
        avgChargerScore: 0,
        rangeKm,
      },
    };
  }

  let sim = simulate(ctx, solved.stops, stays, placed, limits, input.labels);
  const arrivalOf = (events: TripEvent[]) => events[events.length - 1] as Extract<TripEvent, { type: "arrive" }>;
  // The stops were chosen with a guess at how long each night lasts. Choose
  // again with the real lengths, and keep the result if it is no slower.
  for (let pass = 0; pass < 2; pass++) {
    const off = [...sim.nights].filter(([stay, min]) => stay.kw && Math.abs(stay.minutes - min) > 10);
    if (!off.length) break;
    for (const [stay, min] of off) stay.minutes = min;
    const again = solveStops(ctx, placed, limits, stays);
    if (!again) break;
    const next = simulate(ctx, again.stops, stays, placed, limits, input.labels);
    if (arrivalOf(next.events).at > arrivalOf(sim.events).at) break;
    sim = next;
  }
  const { events, warnings } = sim;
  const arrive = arrivalOf(events);
  const charges = events.filter(
    (e): e is Extract<TripEvent, { type: "charge" }> => e.type === "charge",
  );
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const driveMin = sum(events.map((e) => (e.type === "drive" ? e.driveMin : 0)));
  // Time at their own place is time they wanted to spend there, not time lost
  // to charging, so it counts as a night or a break.
  const publicStops = charges.filter((c) => !c.own);
  const ownStops = charges.filter((c) => c.own);
  const publicNightMin = sum(
    publicStops.map((c) => (c.overnight ? c.dwellMin - c.chargeMin - STOP_OVERHEAD_MIN : 0)),
  );
  const chargeMin = sum(publicStops.map((c) => c.dwellMin)) - publicNightMin;
  const overnightMin = publicNightMin + sum(ownStops.map((c) => (c.overnight ? c.dwellMin : 0)));
  const breakMin =
    sum(events.map((e) => (e.type === "break" ? e.minutes : 0))) +
    sum(ownStops.map((c) => (c.overnight ? 0 : c.dwellMin)));

  const nearDest = placed.filter(
    (p) => haversineKm(p.charger, total) <= 15 && p.score.score >= 45,
  ).length;
  if (nearDest === 0 && !input.chargeAtDestination)
    warnings.push(
      `No dependable charger found within 15 km of the destination. You arrive with ${Math.round(arrive.soc)}% (about ${Math.round((arrive.soc / 100) * rangeKm)} km).`,
    );

  return {
    ...base,
    feasible: true,
    events,
    warnings,
    candidatesConsidered: solved.considered,
    summary: {
      distanceKm: total.km,
      driveMin,
      chargeMin,
      breakMin,
      overnightMin,
      totalMin: (parseLocal(arrive.at) - parseLocal(s.departAt)) / MIN,
      kwh: sum(events.map((e) => (e.type === "drive" ? e.kwh : 0))),
      avgWhPerKm: ctx.avgWhPerKm,
      chargeStops: charges.filter((c) => c.placed.score.kw !== undefined || !c.own).length,
      arrivalSoc: arrive.soc,
      arriveAt: arrive.at,
      avgChargerScore: publicStops.length
        ? sum(publicStops.map((c) => c.placed.score.score)) / publicStops.length
        : 0,
      rangeKm,
    },
  };
}

/** Explains where the chain of chargers breaks when no plan exists. */
function describeGap(ctx: Ctx, placed: PlacedCharger[], limits: Limits, stays: Stay[]): string {
  const { profile, vehicle: v, settings: s } = ctx;
  const end = profile[profile.length - 1];
  const stops = placed.filter((p) => usable(p, limits)).map((p) => ({ km: p.km, kwh: profile[p.profileIndex].kwh }));
  const spend = (soc: number) => (soc / 100) * v.usableKwh;
  let posKwh = 0;
  let posKm = 0;
  let soc = s.startSoc;
  // Check each section between the traveller's own chargers in turn.
  const sections = [
    ...stays
      .filter((x) => x.kw)
      .map((x) => ({
        km: x.km,
        kwh: profile[x.idx].kwh,
        floor: ownFloor(s),
        name: "your stop",
        // The best case: they get there as full as the plan allows.
        leave: socAfterStay(ctx, x, limits.maxChargeSoc, x.minutes),
      })),
    { km: end.km, kwh: end.kwh, floor: s.destinationMinSoc, name: "the destination", leave: 0 },
  ];
  for (const to of sections) {
    while (to.kwh - posKwh > spend(soc - to.floor)) {
      const reachable = stops.filter(
        (c) => c.kwh > posKwh && c.km <= to.km && c.kwh - posKwh <= spend(soc - limits.minArrivalSoc),
      );
      if (reachable.length === 0) {
        const nextC = stops.find((c) => c.kwh > posKwh && c.km <= to.km);
        return nextC
          ? `No usable charger between km ${Math.round(posKm)} and km ${Math.round(nextC.km)}: that gap needs more charge than the plan allows.`
          : `No usable charger after km ${Math.round(posKm)}, and ${to.name} (km ${Math.round(to.km)}) is out of range from there.`;
      }
      const far = reachable[reachable.length - 1];
      posKwh = far.kwh;
      posKm = far.km;
      soc = limits.maxChargeSoc;
    }
    posKwh = to.kwh;
    posKm = to.km;
    soc = to.leave;
  }
  return "No chain of chargers satisfies the limits for this route.";
}

export type { LatLng };
