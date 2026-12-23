import { describe, expect, it } from "vitest";
import { runAssistant, summarisePlan, type AssistantDeps, type AssistantEvent, type AssistantInput } from "./assistant";
import type { GarageCar } from "./garage";
import { DEFAULT_BRIEF } from "./planner/brief";
import { DEFAULT_SETTINGS } from "./planner/defaults";
import type { PlanResponse } from "./service";
import type { PlannedTrip, TripRequest } from "./trips";
import { getVehicle } from "./vehicles/catalog";

type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown };

/** A stand-in for the model that replays scripted replies and records requests. */
function scriptedClient(script: { content: Block[]; stop_reason: string }[]) {
  const requests: { messages: { role: string; content: unknown }[] }[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: { messages: { role: string; content: unknown }[] }) {
          requests.push(structuredClone(params));
          const reply = script[requests.length - 1];
          const listeners: ((delta: string) => void)[] = [];
          return {
            on(_event: string, cb: (delta: string) => void) {
              listeners.push(cb);
              return this;
            },
            async finalMessage() {
              for (const b of reply.content) if (b.type === "text") listeners.forEach((cb) => cb(b.text));
              return reply;
            },
          };
        },
      },
    },
  };
  return { client: client as unknown as AssistantDeps["client"], requests };
}

const car: GarageCar = {
  id: 1,
  vehicleId: "mahindra-xev9s-79",
  nickname: null,
  observedRangeKm: null,
  observedSpeedKmh: null,
  isDefault: true,
  vehicle: getVehicle("mahindra-xev9s-79")!,
  calibration: 1,
  hasPhoto: false,
};

const emptyResult: PlanResponse = { options: [], settings: DEFAULT_SETTINGS, temperatureSource: "manual" };

function harness(script: Parameters<typeof scriptedClient>[0]) {
  const { client, requests } = scriptedClient(script);
  const events: AssistantEvent[] = [];
  const planned: TripRequest[] = [];
  const deps: AssistantDeps = {
    client,
    searchPlaces: async (q) => [{ label: `${q} (found)`, lat: 27.36, lng: 75.4 }],
    runTrip: async (request) => {
      planned.push(request);
      return { id: 7, title: "A to B", request, result: emptyResult, because: [], shareToken: "t", createdAt: "" } as PlannedTrip;
    },
  };
  const input: AssistantInput = {
    history: [{ role: "user", text: "Mumbai to Khatu Shyam on Saturday with my parents, no rush" }],
    userName: "Dev",
    now: "2026-12-03T10:00",
    cars: [car],
    garageId: 1,
    brief: DEFAULT_BRIEF,
    draft: {},
  };
  return { deps, input, events, planned, requests, run: () => runAssistant(input, deps, (e) => events.push(e)) };
}

const toolResults = (request: { messages: { role: string; content: unknown }[] }) =>
  (request.messages.at(-1)!.content as { type: string; is_error?: boolean; content: string }[]).filter(
    (b) => b.type === "tool_result",
  );

describe("assistant loop", () => {
  it("updates the brief, plans with it, and streams the reply", async () => {
    const place = { label: "X", lat: 19.2, lng: 72.8 };
    const h = harness([
      {
        stop_reason: "tool_use",
        content: [
          { type: "tool_use", id: "t1", name: "set_trip_brief", input: { seniors: 2, pace: "relaxed", purpose: "pilgrimage" } },
          { type: "tool_use", id: "t2", name: "find_place", input: { query: "Khatu Shyam Ji" } },
        ],
      },
      {
        stop_reason: "tool_use",
        content: [
          { type: "text", text: "Planning now." },
          {
            type: "tool_use",
            id: "t3",
            name: "plan_trip",
            input: { origin: place, destination: { ...place, lat: 27.36 }, depart_at: "2026-12-05T06:00", overrides: { cruise_kmh: 95, bogus: 1 } },
          },
        ],
      },
      { stop_reason: "end_turn", content: [{ type: "text", text: "You arrive Sunday afternoon." }] },
    ]);
    await h.run();

    // The brief change is saved-and-shown before the plan that depends on it.
    const kinds = h.events.map((e) => e.type);
    expect(kinds.indexOf("brief")).toBeLessThan(kinds.indexOf("plan"));
    expect(kinds.at(-1)).toBe("done");
    expect(h.planned).toHaveLength(1);
    expect(h.planned[0].brief.style).toBe("relaxed");
    expect(h.planned[0].brief.goal).toBe("pilgrimage");
    expect(h.planned[0].brief.party.seniors).toBe(2);
    expect(h.planned[0].overrides).toEqual({ cruiseKmh: 95 });
    expect(h.planned[0].departAt).toBe("2026-12-05T06:00");

    const text = h.events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    expect(text).toContain("Planning now.");
    expect(text).toContain("You arrive Sunday afternoon.");

    // Both tool results from the first turn go back in one message.
    expect(toolResults(h.requests[1])).toHaveLength(2);
    // The app state rides along with the traveller's message, not the system prompt.
    const first = h.requests[0].messages[0].content as { text: string }[];
    expect(first[0].text).toContain("Current state of the app");
    expect(first[1].text).toContain("Khatu Shyam");
  });

  it("returns bad tool input to the model as an error instead of planning", async () => {
    const h = harness([
      {
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "t1", name: "plan_trip", input: { origin: "Mumbai", destination: "Khatu", depart_at: "Saturday" } }],
      },
      { stop_reason: "end_turn", content: [{ type: "text", text: "Which Saturday?" }] },
    ]);
    await h.run();
    expect(h.planned).toHaveLength(0);
    const [result] = toolResults(h.requests[1]);
    expect(result.is_error).toBe(true);
    expect(result.content).toMatch(/find_place/);
  });

  it("passes on where the traveller can charge and stay", async () => {
    const place = { label: "X", lat: 19.2, lng: 72.8 };
    const plan = (id: string, via: object[], extra = {}) => ({
      stop_reason: "tool_use",
      content: [
        { type: "tool_use" as const, id, name: "plan_trip", input: { origin: place, destination: place, depart_at: "2026-12-05T06:00", via, ...extra } },
      ],
    });
    const h = harness([
      plan("t1", [{ ...place, charger_kw: 40 }]),
      plan("t2", [{ ...place, charger_kw: 7.2, stay_minutes: 90 }, { ...place, overnight: true }], { destination_has_charger_kw: 3 }),
      { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] },
    ]);
    h.input.savedPlaces = [{ ...place, name: "Home", chargerKw: 3 }];
    await h.run();
    expect(toolResults(h.requests[1])[0]).toMatchObject({ is_error: true, content: expect.stringMatching(/1 to 22/) });
    expect(h.planned).toHaveLength(1);
    expect(h.planned[0].via).toEqual([{ ...place, charger: { kw: 7.2 }, stayMin: 90 }, { ...place, overnight: true }]);
    expect(h.planned[0].destination.charger).toEqual({ kw: 3 });
    expect(JSON.stringify(h.requests[0].messages)).toContain('\\"charger_kw\\":3');
  });

  it("stops on a refusal without running tools", async () => {
    const h = harness([
      { stop_reason: "refusal", content: [{ type: "tool_use", id: "t1", name: "find_place", input: { query: "x" } }] },
    ]);
    await h.run();
    expect(h.requests).toHaveLength(1);
    expect(h.events.some((e) => e.type === "status")).toBe(false);
  });

  it("gives the model nothing to recite when a plan has no options", () => {
    expect(summarisePlan(emptyResult)).toEqual([]);
  });
});
