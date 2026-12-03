import { currentUser } from "@/lib/auth";
import { parseGoogleMapsLink, searchPlaces } from "@/lib/providers/geocode";

export async function GET(request: Request) {
  if (!(await currentUser())) return Response.json({ error: "Sign in first." }, { status: 401 });
  const q = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  if (q.length < 3) return Response.json({ places: [] });
  try {
    return Response.json({ places: await searchPlaces(q) });
  } catch {
    return Response.json({ error: "Place search is unavailable. Try again, or enter coordinates as lat, lng." }, { status: 502 });
  }
}

/** Reads the stops out of a pasted Google Maps directions link. */
export async function POST(request: Request) {
  if (!(await currentUser())) return Response.json({ error: "Sign in first." }, { status: 401 });
  const { link } = (await request.json()) as { link?: string };
  const stops = parseGoogleMapsLink(link ?? "");
  if (stops.length < 2)
    return Response.json(
      { error: "That link has no start and destination in it. Copy the full link from the address bar of a directions page." },
      { status: 400 },
    );
  return Response.json({ stops });
}
