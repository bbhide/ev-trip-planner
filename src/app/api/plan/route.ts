import { currentUser } from "@/lib/auth";
import { listGarage, savePrefs } from "@/lib/garage";
import type { LatLng, TripSettings } from "@/lib/planner/types";
import { planRoutes } from "@/lib/service";

export const maxDuration = 120;

interface Body {
  origin: LatLng & { label: string };
  destination: LatLng & { label: string };
  via?: LatLng[];
  garageId: number;
  settings: Partial<TripSettings>;
  autoTemperature?: boolean;
}

const isPoint = (p: unknown): p is LatLng =>
  !!p &&
  typeof (p as LatLng).lat === "number" &&
  typeof (p as LatLng).lng === "number" &&
  Math.abs((p as LatLng).lat) <= 90 &&
  Math.abs((p as LatLng).lng) <= 180;

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const body = (await request.json()) as Body;
  if (!isPoint(body.origin) || !isPoint(body.destination))
    return Response.json({ error: "Choose a start and a destination." }, { status: 400 });
  const car = listGarage(user.id).find((c) => c.id === body.garageId);
  if (!car) return Response.json({ error: "Choose a car from your garage." }, { status: 400 });

  try {
    const result = await planRoutes({
      origin: body.origin,
      destination: body.destination,
      via: (body.via ?? []).filter(isPoint),
      vehicle: car.vehicle,
      settings: { ...body.settings, calibration: car.calibration },
      autoTemperature: body.autoTemperature,
    });
    // Remember how this person likes to travel; the trip itself is not kept.
    const prefs = { ...body.settings };
    delete prefs.departAt;
    delete prefs.calibration;
    savePrefs(user.id, prefs);
    return Response.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return Response.json({ error: `Could not plan this trip: ${message}` }, { status: 502 });
  }
}
