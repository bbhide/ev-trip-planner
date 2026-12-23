import { buildAdvice, type Advice, type WeatherSummary } from "./planner/advice";
import { DEFAULT_SETTINGS } from "./planner/defaults";
import { applyElevation, buildProfile } from "./planner/energy";
import { thinPath } from "./planner/geo";
import { planTrip } from "./planner/plan";
import type { LatLng, PlannedStay, ProfilePoint, TripPlan, TripSettings, Vehicle } from "./planner/types";
import { fetchChargers, type ChargerSources } from "./providers/chargers";
import { fetchRoutes } from "./providers/routing";
import { fetchElevations } from "./providers/terrain";
import { conditionsAt, fetchRouteWeather, type RouteWeather } from "./providers/weather";

/** A point the traveller chose. The fields mean the same as on Place in trips.ts. */
export interface PlanPoint extends LatLng {
  label: string;
  charger?: { kw: number };
  stayMin?: number;
  overnight?: boolean;
}

export interface PlanRequest {
  origin: PlanPoint;
  destination: PlanPoint;
  /** Points to pass through. One with `stayMin` or `overnight` is also a stop. */
  via?: PlanPoint[];
  vehicle: Vehicle;
  settings: Partial<TripSettings>;
  /** Look up the weather for the travel dates instead of one fixed temperature. */
  autoTemperature?: boolean;
}

export interface RoutePlan {
  plan: TripPlan;
  /** Route line for the map, about one point per kilometre. */
  line: [number, number][];
  /** Climb and descent along the route, metres. */
  climbM: number;
  descentM: number;
  sources: ChargerSources["report"];
  /** Temperatures met along the way and what they cost; null when not looked up. */
  weather: WeatherSummary | null;
  /** Driving guidance; null when the route could not be planned. */
  advice: Advice | null;
}

export interface PlanResponse {
  options: RoutePlan[];
  settings: TripSettings;
  temperatureSource: "forecast" | "last-year" | "manual";
}

const MIN = 60_000;
const DAY = 864e5;
const MILD_C = 22;
const parseLocal = (iso: string) => new Date(`${iso.slice(0, 16)}:00Z`).getTime();
const fmtLocal = (ms: number) => new Date(ms).toISOString().slice(0, 16);
const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};

type Clock = (km: number) => number;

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

/**
 * First guess at when the car passes each point, before any plan exists:
 * driving time stretched by 30% for stops, and cut into days by the hours
 * the traveller is willing to be on the road. Time spent at places they asked
 * to stay is added on top, counting a night as ten hours.
 */
function roughClock(profile: ProfilePoint[], s: TripSettings, stays: PlannedStay[]): Clock {
  const depart = parseLocal(s.departAt);
  const dayStart = hhmm(s.dayStart);
  const dayEnd = hhmm(s.dayEnd);
  const driving: Clock = (km) => {
    let left = profile[indexAtKm(profile, km)].min * 1.3;
    let clock = depart;
    for (let day = 0; day < 6; day++) {
      const midnight = Math.floor(clock / DAY) * DAY;
      const untilEnd = s.overnight ? Math.max(60, (midnight + dayEnd * MIN - clock) / MIN) : Infinity;
      const today = Math.min(untilEnd, s.overnight ? s.maxDriveHoursPerDay * 78 : Infinity);
      if (left <= today) return clock + left * MIN;
      left -= today;
      clock = midnight + DAY + dayStart * MIN;
    }
    return clock;
  };
  return (km) =>
    stays.reduce((t, p) => (p.km < km ? t + (p.overnight ? 600 : (p.stayMin ?? 0)) * MIN : t), driving(km));
}

/** When the car passes each point according to a finished plan. */
function clockFromPlan(plan: TripPlan): Clock | null {
  const drives = plan.events.flatMap((e) =>
    e.type === "drive"
      ? [{ a: e.fromKm, b: e.toKm, t0: parseLocal(e.startAt), t1: parseLocal(e.endAt) }]
      : [],
  );
  if (!drives.length) return null;
  return (km) => {
    const d = drives.find((x) => km <= x.b) ?? drives[drives.length - 1];
    const f = d.b > d.a ? Math.min(1, Math.max(0, (km - d.a) / (d.b - d.a))) : 0;
    return d.t0 + (d.t1 - d.t0) * f;
  };
}

function summariseWeather(
  weather: RouteWeather,
  clock: Clock,
  profile: ProfilePoint[],
  mild: ProfilePoint[],
  vehicle: Vehicle,
): WeatherSummary {
  const total = profile[profile.length - 1];
  const steps = Math.max(8, Math.round(total.km / 25));
  let minC = Infinity;
  let maxC = -Infinity;
  const flags = { fog: "", rain: "", wind: "", heat: "" };
  for (let i = 0; i <= steps; i++) {
    const km = (total.km * i) / steps;
    const at = clock(km);
    const c = conditionsAt(weather, km, at);
    minC = Math.min(minC, c.tempC);
    maxC = Math.max(maxC, c.tempC);
    const where = `around km ${Math.round(km / 10) * 10} near ${fmtLocal(at).slice(11)}`;
    if (!flags.fog && c.visibilityM !== undefined && c.visibilityM < 1000) flags.fog = where;
    if (!flags.rain && c.rainMm >= 1) flags.rain = where;
    if (!flags.wind && c.windKmh >= 35) flags.wind = where;
    if (!flags.heat && c.tempC >= 38) flags.heat = where;
  }
  const notes: string[] = [];
  if (flags.fog) notes.push(`Fog is forecast ${flags.fog}. Slow right down, use low beam and fog lamps, and expect to lose time there.`);
  if (flags.rain) notes.push(`Rain is expected ${flags.rain}. Wet roads add drag and braking distance; the plan's energy does not include it, so keep a little extra in hand.`);
  if (flags.wind) notes.push(`Strong wind is expected ${flags.wind}. A headwind at speed costs range the plan does not model; ease off if consumption climbs.`);
  if (flags.heat) notes.push(`Very hot ${flags.heat}. Chargers and batteries both slow down in extreme heat, so charging may take longer than shown.`);

  const picks = 5;
  const points = Array.from({ length: picks }, (_, i) => {
    const km = (total.km * i) / (picks - 1);
    const at = clock(km);
    return { km: Math.round(km), at: fmtLocal(at), tempC: Math.round(conditionsAt(weather, km, at).tempC) };
  });
  const mildTotal = mild[mild.length - 1];
  const whActual = (total.kwh * 1000) / total.km;
  const whMild = (mildTotal.kwh * 1000) / mildTotal.km;
  return {
    source: weather.source,
    minC: Math.round(minC),
    maxC: Math.round(maxC),
    points,
    impactPct: Math.round(((whActual - whMild) / whMild) * 1000) / 10,
    impactKm: Math.round((vehicle.usableKwh * 1000) / whMild - (vehicle.usableKwh * 1000) / whActual),
    notes,
  };
}

/** Plans every route alternative and returns them best first. */
export async function planRoutes(req: PlanRequest): Promise<PlanResponse> {
  const base: TripSettings = { ...DEFAULT_SETTINGS, ...req.settings };
  const via = req.via ?? [];
  const points = [req.origin, ...via, req.destination];
  const daysStaying = via.reduce((d, p) => d + (p.overnight ? 1 : (p.stayMin ?? 0) / 1440), 0);
  const routes = await fetchRoutes(points);

  const planned = await Promise.all(
    routes.map(async (route) => {
      const stays = via.flatMap((p, i): PlannedStay[] => {
        const km = route.viaKm?.[i];
        if (km === undefined || (!p.overnight && !p.stayMin)) return [];
        const { label, lat, lng, stayMin, overnight } = p;
        return [{ label, lat, lng, km, chargerKw: p.charger?.kw, stayMin, overnight }];
      });
      const flat = buildProfile(route, req.vehicle, base);
      const samples = flat.filter((_, i) => i % 180 === 0 || i === flat.length - 1);
      const [elev, found, weather] = await Promise.all([
        fetchElevations(flat),
        fetchChargers(route.path),
        req.autoTemperature ? fetchRouteWeather(samples, base.departAt, Math.ceil(daysStaying)) : null,
      ]);
      const build = (s: TripSettings, tempAtKm?: (km: number) => number) => {
        const p = buildProfile(route, req.vehicle, s, 0.5, tempAtKm);
        applyElevation(p, elev, req.vehicle, s);
        return p;
      };
      const total = flat[flat.length - 1].km;
      const run = (s: TripSettings, profile: ProfilePoint[]) =>
        planTrip({
          route,
          profile,
          chargers: found.chargers,
          vehicle: req.vehicle,
          settings: s,
          labels: { origin: req.origin.label, destination: req.destination.label },
          stays,
          chargeAtDestination: !!req.destination.charger,
        });

      // Temperature depends on when the car is where, and that depends on the
      // plan. Plan once with a rough timetable, then again with the real one.
      let clock = roughClock(flat, base, stays);
      let settings = base;
      let tempAtKm: ((km: number) => number) | undefined;
      let profile = build(base);
      let plan = run(base, profile);
      if (weather) {
        for (let pass = 0; pass < 2; pass++) {
          const when = clock;
          tempAtKm = (km) => conditionsAt(weather, km, when(km)).tempC;
          let sum = 0;
          for (let i = 0; i <= 20; i++) sum += tempAtKm((total * i) / 20);
          settings = { ...base, ambientC: Math.round(sum / 21) };
          profile = build(settings, tempAtKm);
          plan = run(settings, profile);
          const real = plan.feasible ? clockFromPlan(plan) : null;
          if (!real) break;
          clock = real;
        }
      }

      let climbM = 0;
      let descentM = 0;
      for (let i = 1; i < elev.length; i++) {
        const a = elev[i - 1];
        const b = elev[i];
        if (a === undefined || b === undefined) continue;
        if (b > a) climbM += b - a;
        else descentM += a - b;
      }
      const summary = weather
        ? summariseWeather(weather, clock, profile, build({ ...settings, ambientC: MILD_C }), req.vehicle)
        : null;
      const option: RoutePlan = {
        plan,
        line: thinPath(route.path, 1).map((p) => [p.lat, p.lng]),
        climbM: Math.round(climbM),
        descentM: Math.round(descentM),
        sources: found.report,
        weather: summary,
        advice: plan.feasible
          ? buildAdvice({
              plan,
              profile,
              slower: build({ ...settings, cruiseKmh: settings.cruiseKmh - 10 }, tempAtKm),
              faster: build({ ...settings, cruiseKmh: settings.cruiseKmh + 10 }, tempAtKm),
              vehicle: req.vehicle,
              settings,
              weather: summary,
              tempAtKm,
            })
          : null,
      };
      return { option, settings };
    }),
  );

  // Feasible plans first; among them, least time plus a penalty for shaky chargers.
  // Without any public charger there is no score to hold against the plan.
  const shaky = (p: TripPlan) =>
    p.events.some((e) => e.type === "charge" && !e.own) ? (100 - p.summary.avgChargerScore) * 3 : 0;
  const rank = (o: RoutePlan) =>
    o.plan.feasible
      ? o.plan.summary.totalMin + shaky(o.plan) + o.plan.relaxed.length * 60
      : Infinity;
  planned.sort((a, b) => rank(a.option) - rank(b.option));
  return {
    options: planned.map((p) => p.option),
    settings: planned[0]?.settings ?? base,
    temperatureSource: planned[0]?.option.weather?.source ?? "manual",
  };
}
