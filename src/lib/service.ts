import { DEFAULT_SETTINGS } from "./planner/defaults";
import { applyElevation, buildProfile } from "./planner/energy";
import { thinPath } from "./planner/geo";
import { planTrip } from "./planner/plan";
import type { LatLng, TripPlan, TripSettings, Vehicle } from "./planner/types";
import { fetchChargers, type ChargerSources } from "./providers/chargers";
import { fetchRoutes } from "./providers/routing";
import { fetchDaytimeTempC, fetchElevations } from "./providers/terrain";

export interface PlanRequest {
  origin: LatLng & { label: string };
  destination: LatLng & { label: string };
  via?: LatLng[];
  vehicle: Vehicle;
  settings: Partial<TripSettings>;
  /** Use the forecast temperature when the travel date allows. */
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
}

export interface PlanResponse {
  options: RoutePlan[];
  settings: TripSettings;
  temperatureSource: "forecast" | "manual";
}

/** Plans every route alternative and returns them best first. */
export async function planRoutes(req: PlanRequest): Promise<PlanResponse> {
  const settings: TripSettings = { ...DEFAULT_SETTINGS, ...req.settings };
  const points = [req.origin, ...(req.via ?? []), req.destination];
  const routes = await fetchRoutes(points);

  let temperatureSource: PlanResponse["temperatureSource"] = "manual";
  if (req.autoTemperature) {
    const mid = routes[0].path[Math.floor(routes[0].path.length / 2)];
    const forecast = await fetchDaytimeTempC([req.origin, mid, req.destination], settings.departAt);
    if (forecast !== null) {
      settings.ambientC = forecast;
      temperatureSource = "forecast";
    }
  }

  const options = await Promise.all(
    routes.map(async (route): Promise<RoutePlan> => {
      const profile = buildProfile(route, req.vehicle, settings);
      const [elev, found] = await Promise.all([fetchElevations(profile), fetchChargers(route.path)]);
      applyElevation(profile, elev, req.vehicle, settings);
      let climbM = 0;
      let descentM = 0;
      for (let i = 1; i < elev.length; i++) {
        const a = elev[i - 1];
        const b = elev[i];
        if (a === undefined || b === undefined) continue;
        if (b > a) climbM += b - a;
        else descentM += a - b;
      }
      const plan = planTrip({
        route,
        profile,
        chargers: found.chargers,
        vehicle: req.vehicle,
        settings,
        labels: { origin: req.origin.label, destination: req.destination.label },
      });
      return {
        plan,
        line: thinPath(route.path, 1).map((p) => [p.lat, p.lng]),
        climbM: Math.round(climbM),
        descentM: Math.round(descentM),
        sources: found.report,
      };
    }),
  );

  // Feasible plans first; among them, least time plus a penalty for shaky chargers.
  const rank = (o: RoutePlan) =>
    o.plan.feasible
      ? o.plan.summary.totalMin + (100 - o.plan.summary.avgChargerScore) * 3 + o.plan.relaxed.length * 60
      : Infinity;
  options.sort((a, b) => rank(a) - rank(b));
  return { options, settings, temperatureSource };
}
