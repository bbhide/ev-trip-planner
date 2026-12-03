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
  placed?: PlacedCharger;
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
 * enough. Returns the chosen chargers, or null when no chain reaches the end.
 */
function solveStops(
  ctx: Ctx,
  placed: PlacedCharger[],
  limits: Limits,
  start: Node & { soc: number } = { km: 0, idx: 0, soc: ctx.settings.startSoc },
): { stops: PlacedCharger[]; considered: number } | null {
  const { vehicle: v, settings: s, profile } = ctx;
  const cands = placed.filter((p) => usable(p, limits) && p.km > start.km);
  const backups = findBackupFlags(ctx, cands, limits);
  const last = profile.length - 1;
  const nodes: Node[] = [
    start,
    ...cands.map((p) => ({ km: p.km, idx: p.profileIndex, placed: p })),
    { km: profile[last].km, idx: last },
  ];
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
    for (let j = i + 1; j < n; j++) {
      const to = nodes[j];
      const isDest = j === n - 1;
      if (!isDest && to.km - from.km < MIN_LEG_KM) continue;
      const need = pct(legEnergyKwh(ctx, from, to));
      const floor = isDest ? s.destinationMinSoc : limits.minArrivalSoc;
      const ceiling = i === 0 ? start.soc : limits.maxChargeSoc;
      if (need + floor > ceiling) {
        // Energy only grows with distance, so later nodes are out of reach too.
        if (profile[to.idx].kwh - profile[from.idx].kwh > (v.usableKwh * (100 - floor)) / 100)
          break;
        continue;
      }
      let charge = 0;
      let arrive: number;
      if (i === 0) {
        arrive = start.soc - need;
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
        if (!backups[j - 1]) c += NO_BACKUP_PENALTY_MIN;
      }
      // Arriving with spare charge shortens the next session: credit it.
      const spare = to.placed
        ? (((arrive - floor) / 100) * v.usableKwh * 60) / Math.min(stationKw(to.placed), 150)
        : 0;
      if (c - spare < rank[j]) {
        rank[j] = c - spare;
        cost[j] = c;
        prev[j] = i;
        arrSoc[j] = arrive;
      }
    }
  }
  if (cost[n - 1] === Infinity) return null;
  const stops: PlacedCharger[] = [];
  for (let k = prev[n - 1]; k > 0; k = prev[k]) stops.unshift(nodes[k].placed!);
  return { stops, considered: cands.length };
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
  stops: PlacedCharger[],
  all: PlacedCharger[],
  limits: Limits,
  labels: { origin: string; destination: string },
): { events: TripEvent[]; warnings: string[] } {
  const { vehicle: v, settings: s, profile } = ctx;
  const pct = (kwh: number) => (kwh / v.usableKwh) * 100;
  const last = profile.length - 1;
  const toNode = (p: PlacedCharger): Node => ({ km: p.km, idx: p.profileIndex, placed: p });
  const destination: Node = { km: profile[last].km, idx: last };
  const nodes: Node[] = [{ km: 0, idx: 0 }, ...stops.map(toNode), destination];
  const events: TripEvent[] = [];
  const warnings: string[] = [];
  let clock = parseLocal(s.departAt);
  let soc = s.startSoc;
  let dayDriveMin = 0;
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

    // Emit drive segments split at the breaks.
    const startMinOnRoute = profile[from.idx].min;
    const routeMin = profile[to.idx].min - startMinOnRoute;
    let segStartFrac = 0;
    let segSoc = soc;
    const emitDrive = (endFrac: number) => {
      const frac = endFrac - segStartFrac;
      if (frac <= 0) return;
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

    // Charging stop.
    const stop = to.placed!;
    const kw = stationKw(stop);
    const notes: string[] = [];
    const socIn = soc;
    const arriveAt = clock;
    /** What the leg after this stop demands, given the current plan. */
    const ahead = () => {
      const next = nodes[k + 1];
      const isLast = k + 1 === nodes.length - 1;
      const floor = isLast ? s.destinationMinSoc : limits.minArrivalSoc;
      return {
        isLast,
        driveMin: legDriveMin(ctx, to, next),
        required: floor + pct(legEnergyKwh(ctx, to, next)),
      };
    };
    /**
     * A meal or night halt can leave more charge than the plan assumed.
     * Re-plan the rest of the trip from here so later stops that are no
     * longer needed drop out.
     */
    const replanFrom = (departSoc: number) => {
      const again = solveStops(ctx, all, limits, { ...to, soc: departSoc });
      if (again) nodes.splice(k + 1, nodes.length, ...again.stops.map(toNode), destination);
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
      if (tooLate || tooLong || pastMidnight) {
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
  return { events, warnings };
}

// ---- public entry point ----------------------------------------------------

export interface PlanInput {
  route: RouteData;
  profile: ProfilePoint[];
  chargers: Charger[];
  vehicle: Vehicle;
  settings: TripSettings;
  labels: { origin: string; destination: string };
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
    solved = solveStops(ctx, placed, limits);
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
      warnings: [describeGap(ctx, placed, limits)],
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

  const { events, warnings } = simulate(ctx, solved.stops, placed, limits, input.labels);
  const arrive = events[events.length - 1] as Extract<TripEvent, { type: "arrive" }>;
  const charges = events.filter(
    (e): e is Extract<TripEvent, { type: "charge" }> => e.type === "charge",
  );
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const driveMin = sum(events.map((e) => (e.type === "drive" ? e.driveMin : 0)));
  const breakMin = sum(events.map((e) => (e.type === "break" ? e.minutes : 0)));
  const overnightMin = sum(
    charges.map((c) => (c.overnight ? c.dwellMin - c.chargeMin - STOP_OVERHEAD_MIN : 0)),
  );
  const chargeMin = sum(charges.map((c) => c.dwellMin)) - overnightMin;

  const nearDest = placed.filter(
    (p) => haversineKm(p.charger, total) <= 15 && p.score.score >= 45,
  ).length;
  if (nearDest === 0)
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
      chargeStops: charges.length,
      arrivalSoc: arrive.soc,
      arriveAt: arrive.at,
      avgChargerScore: charges.length
        ? sum(charges.map((c) => c.placed.score.score)) / charges.length
        : 0,
      rangeKm,
    },
  };
}

/** Explains where the chain of chargers breaks when no plan exists. */
function describeGap(ctx: Ctx, placed: PlacedCharger[], limits: Limits): string {
  const cands = placed.filter((p) => usable(p, limits));
  const { profile, vehicle: v, settings: s } = ctx;
  const end = profile[profile.length - 1];
  const reachKwh = (soc: number) => ((soc - limits.minArrivalSoc) / 100) * v.usableKwh;
  let posKwh = 0;
  let posKm = 0;
  let budget = reachKwh(s.startSoc);
  for (;;) {
    if (end.kwh - posKwh <= budget + ((limits.minArrivalSoc - s.destinationMinSoc) / 100) * v.usableKwh)
      break;
    const reachable = cands.filter((c) => {
      const k = profile[c.profileIndex].kwh;
      return k > posKwh && k - posKwh <= budget;
    });
    if (reachable.length === 0) {
      const nextC = cands.find((c) => profile[c.profileIndex].kwh > posKwh);
      return nextC
        ? `No usable charger between km ${Math.round(posKm)} and km ${Math.round(nextC.km)}: that gap needs more charge than the plan allows.`
        : `No usable charger after km ${Math.round(posKm)}, and the destination (km ${Math.round(end.km)}) is out of range from there.`;
    }
    const far = reachable[reachable.length - 1];
    posKwh = profile[far.profileIndex].kwh;
    posKm = far.km;
    budget = reachKwh(limits.maxChargeSoc);
  }
  return "No chain of chargers satisfies the limits for this route.";
}

export type { LatLng };
