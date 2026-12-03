import Anthropic from "@anthropic-ai/sdk";
import {
  assistantConfigured,
  describeFailure,
  runAssistant,
  type AssistantEvent,
  type ChatTurn,
  type TripDraft,
} from "@/lib/assistant";
import { currentUser } from "@/lib/auth";
import { listGarage, saveBrief } from "@/lib/garage";
import { normaliseBrief } from "@/lib/planner/brief";
import { searchPlaces } from "@/lib/providers/geocode";
import { listPlaces } from "@/lib/places";
import { getTrip, runTrip } from "@/lib/trips";

export const maxDuration = 300;

interface Body {
  history?: ChatTurn[];
  brief?: unknown;
  draft?: TripDraft;
  garageId?: number;
  tripId?: number;
  now?: string;
}

export async function GET() {
  if (!(await currentUser())) return Response.json({ error: "Sign in first." }, { status: 401 });
  return Response.json({ available: assistantConfigured() });
}

/** Streams the assistant's reply as newline-delimited JSON events. */
export async function POST(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in first." }, { status: 401 });
  if (!assistantConfigured())
    return Response.json(
      { error: "The assistant is not connected. Add ANTHROPIC_API_KEY to .env.local and restart." },
      { status: 503 },
    );
  const body = (await request.json()) as Body;
  const cars = listGarage(user.id);
  const car = cars.find((c) => c.id === body.garageId) ?? cars.find((c) => c.isDefault) ?? cars[0];
  if (!car) return Response.json({ error: "Add a car to your garage first." }, { status: 400 });
  const history = (body.history ?? [])
    .filter((t) => (t.role === "user" || t.role === "assistant") && typeof t.text === "string")
    .slice(-20)
    .map((t) => ({ role: t.role, text: t.text.slice(0, 4000) }));
  if (history.at(-1)?.role !== "user")
    return Response.json({ error: "Send a message first." }, { status: 400 });

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: AssistantEvent) => {
        // The brief is the reusable part: keep whatever the assistant set.
        if (event.type === "brief") saveBrief(user.id, event.brief);
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      try {
        await runAssistant(
          {
            history,
            userName: user.name,
            now: typeof body.now === "string" ? body.now.slice(0, 16) : new Date().toISOString().slice(0, 16),
            cars,
            garageId: car.id,
            brief: normaliseBrief(body.brief),
            draft: body.draft ?? {},
            openTrip: body.tripId ? getTrip(user.id, Number(body.tripId)) : null,
            savedPlaces: listPlaces(user.id),
          },
          {
            client: new Anthropic(),
            searchPlaces,
            runTrip: (req) => runTrip(user.id, req),
          },
          emit,
        );
      } catch (err) {
        emit({ type: "error", message: describeFailure(err) });
        emit({ type: "done" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
