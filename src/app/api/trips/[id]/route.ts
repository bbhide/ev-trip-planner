import { currentUser } from "@/lib/auth";
import { deleteTrip, getTrip } from "@/lib/trips";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Ctx) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  const trip = getTrip(user.id, Number((await params).id));
  return trip ? Response.json(trip) : Response.json({ error: "That trip is no longer saved." }, { status: 404 });
}

export async function DELETE(_request: Request, { params }: Ctx) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  deleteTrip(user.id, Number((await params).id));
  return Response.json({ ok: true });
}
