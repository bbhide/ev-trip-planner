import { currentUser } from "@/lib/auth";
import { saveBrief } from "@/lib/garage";
import { cleanRequest, runTrip } from "@/lib/trips";

export const maxDuration = 120;

export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  let trip;
  try {
    trip = cleanRequest(await request.json(), user.id);
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "Check the trip details." }, { status: 400 });
  }
  try {
    const planned = await runTrip(user.id, trip);
    // The brief is the reusable part: next trip starts from it.
    saveBrief(user.id, trip.brief);
    return Response.json(planned);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return Response.json({ error: `Could not plan this trip: ${message}` }, { status: 502 });
  }
}
