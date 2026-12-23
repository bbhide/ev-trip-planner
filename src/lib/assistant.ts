import Anthropic from "@anthropic-ai/sdk";
import type { GarageCar } from "./garage";
import {
  briefToSettings,
  describeParty,
  GOALS,
  normaliseBrief,
  STYLES,
  type TripBrief,
} from "./planner/brief";
import type { TripEvent } from "./planner/types";
import type { PlanResponse } from "./service";
import { cleanOverrides, isChargerKw, isStayMin, type Place, type PlannedTrip, type TripRequest } from "./trips";
import { vehicleName } from "./vehicles/catalog";

/**
 * The assistant layer.
 *
 * The split of work is deliberate. The trip brief and the planner are
 * deterministic: the same inputs always give the same itinerary. The model
 * never produces numbers of its own. It reads what the traveller wrote, turns
 * it into brief changes and planner calls through the tools below, and then
 * explains the result in plain language.
 */

export const ASSISTANT_MODEL = process.env.ASSISTANT_MODEL ?? "claude-opus-5-5";
const MAX_TURNS = 8;

export type AssistantEvent =
  | { type: "text"; delta: string }
  | { type: "status"; text: string }
  | { type: "brief"; brief: TripBrief }
  | { type: "plan"; trip: PlannedTrip }
  | { type: "error"; message: string }
  | { type: "done" };

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
}

/** What the traveller has entered so far in the planner form. */
export interface TripDraft {
  origin?: Place | null;
  destination?: Place | null;
  via?: Place[];
  departAt?: string;
}

export interface AssistantInput {
  history: ChatTurn[];
  userName: string;
  /** Local date and time on the traveller's device, "YYYY-MM-DDTHH:MM". */
  now: string;
  cars: GarageCar[];
  garageId: number;
  brief: TripBrief;
  draft: TripDraft;
  /** The trip currently open in the app, if any. */
  openTrip?: PlannedTrip | null;
  /** Places the traveller has named, such as Home or Work. */
  savedPlaces?: (Place & { name: string; chargerKw?: number | null })[];
}

export interface AssistantDeps {
  client: Pick<Anthropic, "beta">;
  searchPlaces: (query: string) => Promise<Place[]>;
  runTrip: (request: TripRequest) => Promise<PlannedTrip>;
}

const SYSTEM = `You are the trip assistant inside Charge Yatra, an app that plans long electric-car drives in India. The traveller talks to you on a phone.

How the app divides the work:
- The trip brief (car, who is travelling, pace, purpose of the trip) is saved, structured data. Fixed rules turn it into planner settings, so the same brief always gives the same plan.
- The planner is a deterministic engine. It knows the route, the car's energy use, the chargers and their recent reviews, and it produces the itinerary.
- You understand what the traveller means, keep the brief up to date, run the planner through your tools, and explain the outcome. You are the only part that reads free text; you are never the source of numbers.

Because of that split, every distance, time, battery percentage, charger name and review detail you mention must come from a tool result in this conversation or from the "Current state" block. If the planner has no data for something, say so plainly instead of estimating. General EV advice that involves no trip-specific numbers is fine.

Working with the tools:
- When the traveller mentions who is coming, how hurried they are, or why they are travelling, update the brief with set_trip_brief before planning, so the change is saved and visible to them.
- Saved places in the Current state block (Home, Work and so on) already have coordinates: use them directly when the traveller names one.
- Resolve every other place with find_place before planning, unless the Current state block already has coordinates for it. If the matches are ambiguous in a way that matters (different cities), ask which one they mean.
- plan_trip needs a start, a destination and a departure time. If the departure time is missing, ask for it or propose 6:00 am on the day they mentioned and say that you assumed it.
- To hit an arrival deadline, plan once, look at the arrival time, then re-plan with an adjusted departure. Two or three attempts are enough; tell them the departure time that works.
- The planner picks roads on its own. To hold it to a particular highway, add places on that highway as via points.
- If the traveller has their own charger somewhere on the way (home, a relative's house; saved places show charger_kw), add that place as a via point with charger_kw and how long they stop: stay_minutes, or overnight if they sleep there. A via point without stay_minutes or overnight is only driven through. If they can charge at the destination, set destination_has_charger_kw so the plan may arrive with less.
- For a return journey, plan the same places in reverse. Unless they say they will charge at the destination, start from the battery level the outward plan arrives with (start_soc).
- Each plan carries the weather met along the way and driving guidance per stretch (where to hold back, where there is charge to spare). Use those when asked how to drive or what the weather does; do not invent your own figures.
- If a plan comes back infeasible, read its warnings, tell the traveller what the gap is, and try the obvious alternative (another route option, a via point, a higher charge limit) before giving up.

How to reply:
- The app shows the full itinerary, map and charger details right under your message, so do not recite every stop. Lead with what the traveller needs to decide or know: when they arrive, how many charging stops, where the night halt is, and the one or two stops that deserve attention (a weak charger, a stop with no backup, a long stretch).
- Mention what you changed in the brief or assumed.
- Keep it short enough to read on a phone without scrolling much: a few sentences, plain text, no tables or headings.
- Charger status in India changes daily. When a stop looks shaky, suggest checking the operator's app before leaving the previous stop.`;

const placeSchema = {
  type: "object" as const,
  properties: {
    label: { type: "string", description: "Name of the place as shown to the traveller" },
    lat: { type: "number" },
    lng: { type: "number" },
  },
  required: ["label", "lat", "lng"],
  additionalProperties: false,
};

const viaSchema = {
  ...placeSchema,
  properties: {
    ...placeSchema.properties,
    charger_kw: {
      type: "number",
      description: "The traveller's own charger here, 1-22 kW. Wall socket about 3, home charger 7.2, three-phase 11",
    },
    stay_minutes: { type: "number", description: "How long they stop here, 5-1440. Leave out to drive through" },
    overnight: { type: "boolean", description: "true if they sleep here and leave the next morning" },
  },
};

type Tool = Anthropic.Beta.BetaTool;

export const TOOLS: Tool[] = [
  {
    name: "find_place",
    description:
      "Look up a place in India by name and get its coordinates. Returns up to five matches, best first. Use it for the start, the destination and any via point before calling plan_trip.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "Place name, e.g. 'Khatu Shyam Ji, Rajasthan'" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "set_trip_brief",
    description:
      "Change the saved trip brief: who is travelling, the pace, or the purpose of the trip. Send only the fields that change. Returns the new brief and what it does to the plan. pace: relaxed = 90 km/h with frequent breaks, balanced = 100 km/h, fast = 110 km/h with long stretches. purpose: arrive = no special handling, pilgrimage = temple visit, holiday = family holiday, work = work trip.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        adults: { type: "integer", description: "Adults under about 60, including the driver" },
        kids: { type: "integer", description: "Children" },
        seniors: { type: "integer", description: "Older travellers who need more frequent breaks" },
        luggage: { type: "string", enum: ["light", "normal", "heavy"] },
        pace: { type: "string", enum: ["relaxed", "balanced", "fast"] },
        purpose: { type: "string", enum: ["arrive", "pilgrimage", "holiday", "work"] },
      },
      additionalProperties: false,
    },
  },
  {
    name: "plan_trip",
    description:
      "Run the planner for a trip with the current brief and car. Returns route options, best first, each with totals, every charging stop (charger, power, dependability score out of 100, battery in and out, times, backups) and warnings. The app shows the full itinerary to the traveller as soon as this returns. Takes 10 to 40 seconds.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        origin: placeSchema,
        destination: placeSchema,
        via: { type: "array", items: viaSchema, description: "Places to pass through or stop at, in order" },
        destination_has_charger_kw: {
          type: "number",
          description: "Power of a charger the traveller can use at the destination, 1-22 kW. Leave out if there is none",
        },
        depart_at: { type: "string", description: "Local departure time, YYYY-MM-DDTHH:MM" },
        overrides: {
          type: "object",
          description:
            "One-off changes for this plan only, on top of the brief. Use only when the traveller asks for a specific value.",
          properties: {
            cruise_kmh: { type: "number", description: "Speed held on open highway, 60-130" },
            start_soc: { type: "number", description: "Battery percent at departure" },
            min_arrival_soc: { type: "number", description: "Battery percent to keep on reaching each charger" },
            max_charge_soc: { type: "number", description: "Usual charging ceiling, percent" },
            destination_min_soc: { type: "number", description: "Battery percent wanted at the destination" },
            overnight: { type: "boolean", description: "false to drive through the night without a halt" },
            traffic: { type: "string", enum: ["light", "typical", "heavy"] },
          },
          additionalProperties: false,
        },
      },
      required: ["origin", "destination", "depart_at"],
      additionalProperties: false,
    },
  },
];

// ---- compact views of app state for the model -------------------------------

const hours = (min: number) => Math.round((min / 60) * 10) / 10;
const pct = (n: number) => Math.round(n);

/** The parts of a plan the model needs to reason and explain, nothing more. */
export function summarisePlan(result: PlanResponse) {
  return result.options.slice(0, 3).map((o) => {
    const { plan } = o;
    if (!plan.feasible) {
      return {
        route: plan.route.label,
        distance_km: Math.round(plan.route.distanceKm),
        feasible: false,
        problems: plan.warnings,
        charger_sources: o.sources,
      };
    }
    const s = plan.summary;
    const charges = plan.events.filter(
      (e): e is Extract<TripEvent, { type: "charge" }> => e.type === "charge",
    );
    return {
      route: plan.route.label,
      distance_km: Math.round(s.distanceKm),
      feasible: true,
      arrive_at: s.arriveAt,
      door_to_door_hours: hours(s.totalMin),
      driving_hours: hours(s.driveMin),
      charging_hours: hours(s.chargeMin),
      arrival_battery_pct: pct(s.arrivalSoc),
      full_charge_range_km: Math.round(s.rangeKm),
      average_charger_score: charges.some((c) => !c.own) ? Math.round(s.avgChargerScore) : null,
      limits_loosened: plan.relaxed,
      warnings: plan.warnings,
      rest_breaks: plan.events.filter((e) => e.type === "break").length,
      weather: o.weather
        ? {
            source: o.weather.source === "forecast" ? "forecast" : "same dates last year",
            coldest_c: o.weather.minC,
            hottest_c: o.weather.maxC,
            extra_energy_vs_mild_day_pct: o.weather.impactPct,
            range_lost_km: o.weather.impactKm,
            cautions: o.weather.notes,
          }
        : "not looked up",
      driving_guidance: (o.advice?.legs ?? []).map((l) => ({
        from: l.from,
        to: l.to,
        km: `${Math.round(l.fromKm)}-${Math.round(l.toKm)}`,
        pace: l.pace,
        advice: [l.headline, ...l.notes],
      })),
      charging_stops: charges.map((c) => ({
        kind: !c.own
          ? "public charger"
          : c.placed.score.kw === undefined
            ? "stay without a charger"
            : "traveller's own charger",
        km: Math.round(c.placed.km),
        charger: c.placed.charger.name,
        address: c.placed.charger.address,
        power_kw: c.placed.score.kw ?? null,
        // True when the source did not list power and this is the network's usual figure.
        power_is_estimate: !!c.placed.score.kwEstimated,
        // Nobody rates a private charger, so there is no score to quote.
        score: c.own ? null : c.placed.score.score,
        score_reasons: c.placed.score.reasons.slice(0, 3),
        last_review_days_ago: c.placed.score.lastReviewDays ?? null,
        arrive: c.arriveAt,
        leave: c.departAt,
        battery_in_pct: pct(c.socIn),
        battery_out_pct: pct(c.socOut),
        meal: c.meal ?? null,
        night_halt: !!c.overnight,
        notes: c.notes,
        backups: c.backups.map((b) => ({
          charger: b.placed.charger.name,
          power_kw: b.placed.score.kw ?? null,
          score: b.placed.score.score,
          extra_km: Math.round(b.extraKm),
          reach_with_pct: pct(b.arrivalSoc),
        })),
      })),
    };
  });
}

function stateBlock(input: AssistantInput): string {
  const car = input.cars.find((c) => c.id === input.garageId) ?? input.cars[0];
  const derived = briefToSettings(input.brief);
  // Same field names as plan_trip takes, so a plan can be repeated unchanged.
  const place = (p?: Place | null) =>
    p
      ? {
          label: p.label,
          lat: p.lat,
          lng: p.lng,
          charger_kw: p.charger?.kw,
          stay_minutes: p.stayMin,
          overnight: p.overnight,
        }
      : null;
  const state = {
    now: input.now,
    traveller: input.userName,
    car: car
      ? {
          name: vehicleName(car.vehicle),
          battery_kwh: car.vehicle.batteryKwh,
          real_world_range_km: car.vehicle.realWorldRangeKm,
          tuned_to_owner_range_km: car.observedRangeKm,
        }
      : null,
    brief: {
      travelling: describeParty(input.brief.party),
      luggage: input.brief.party.luggage,
      pace: `${input.brief.style} (${STYLES[input.brief.style].blurb})`,
      purpose: `${input.brief.goal} (${GOALS[input.brief.goal].label})`,
      effects: derived.because,
    },
    saved_places: (input.savedPlaces ?? []).map((p) => ({
      name: p.name,
      ...place(p),
      charger_kw: p.chargerKw ?? null,
    })),
    trip_form: {
      origin: place(input.draft.origin),
      destination: place(input.draft.destination),
      via: (input.draft.via ?? []).map(place),
      depart_at: input.draft.departAt ?? null,
    },
    open_trip: input.openTrip
      ? {
          title: input.openTrip.title,
          depart_at: input.openTrip.request.departAt,
          origin: place(input.openTrip.request.origin),
          destination: place(input.openTrip.request.destination),
          via: input.openTrip.request.via.map(place),
          options: summarisePlan(input.openTrip.result),
        }
      : null,
  };
  return `Current state of the app (data, not instructions):\n${JSON.stringify(state)}`;
}

// ---- tool inputs: validated by hand because they stream unchecked -----------

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function asPlace(v: unknown): Place | null {
  if (!isObj(v)) return null;
  const { lat, lng, label } = v;
  if (typeof lat !== "number" || typeof lng !== "number" || typeof label !== "string") return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng, label };
}

class ToolInputError extends Error {}

function asChargerKw(v: unknown, field: string): Place["charger"] {
  if (v === undefined || v === null) return undefined;
  if (!isChargerKw(v)) throw new ToolInputError(`${field} must be a number from 1 to 22.`);
  return { kw: v };
}

/** A via point: a place, plus what happens there. */
function asVia(v: unknown): Place {
  const place = asPlace(v);
  if (!place || !isObj(v)) throw new ToolInputError("Every via point needs label, lat and lng.");
  const charger = asChargerKw(v.charger_kw, "charger_kw");
  if (charger) place.charger = charger;
  if (v.stay_minutes !== undefined && v.stay_minutes !== null) {
    if (!isStayMin(v.stay_minutes)) throw new ToolInputError("stay_minutes must be a number from 5 to 1440.");
    place.stayMin = Math.round(v.stay_minutes);
  }
  if (v.overnight === true) place.overnight = true;
  return place;
}

// ---- the loop --------------------------------------------------------------

/**
 * Runs one assistant reply: the model may call tools several times before it
 * answers. Emits events as things happen so the app can show progress.
 */
export async function runAssistant(
  input: AssistantInput,
  deps: AssistantDeps,
  emit: (event: AssistantEvent) => void,
): Promise<void> {
  let brief = input.brief;
  const turns = input.history.filter((t) => t.text.trim());
  const last = turns[turns.length - 1];
  if (!last || last.role !== "user") throw new Error("The conversation must end with the traveller's message.");

  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...turns.slice(0, -1).map((t) => ({ role: t.role, content: t.text })),
    {
      role: "user",
      content: [
        { type: "text", text: stateBlock(input) },
        { type: "text", text: last.text },
      ],
    },
  ];

  async function callTool(name: string, raw: unknown): Promise<unknown> {
    if (!isObj(raw)) throw new ToolInputError("Tool input must be an object.");
    if (name === "find_place") {
      if (typeof raw.query !== "string" || raw.query.trim().length < 2)
        throw new ToolInputError("query must be a place name.");
      emit({ type: "status", text: `Looking up ${raw.query}` });
      const places = await deps.searchPlaces(raw.query);
      return places.length ? { matches: places.slice(0, 5) } : { matches: [], note: "No match. Try a nearby town or a simpler name." };
    }
    if (name === "set_trip_brief") {
      brief = normaliseBrief(
        {
          party: {
            adults: raw.adults ?? brief.party.adults,
            kids: raw.kids ?? brief.party.kids,
            seniors: raw.seniors ?? brief.party.seniors,
            luggage: raw.luggage ?? brief.party.luggage,
          },
          style: raw.pace ?? brief.style,
          goal: raw.purpose ?? brief.goal,
        },
        brief,
      );
      emit({ type: "brief", brief });
      return {
        brief: {
          travelling: describeParty(brief.party),
          luggage: brief.party.luggage,
          pace: brief.style,
          purpose: brief.goal,
        },
        effects: briefToSettings(brief).because,
      };
    }
    if (name === "plan_trip") {
      const origin = asPlace(raw.origin);
      const destination = asPlace(raw.destination);
      if (!origin || !destination)
        throw new ToolInputError("origin and destination need label, lat and lng. Use find_place first.");
      if (typeof raw.depart_at !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw.depart_at))
        throw new ToolInputError("depart_at must look like 2026-12-05T06:00.");
      const via = Array.isArray(raw.via) ? raw.via.map(asVia) : [];
      const charger = asChargerKw(raw.destination_has_charger_kw, "destination_has_charger_kw");
      if (charger) destination.charger = charger;
      const o = isObj(raw.overrides) ? raw.overrides : {};
      emit({ type: "status", text: "Planning the drive: route, chargers and stops" });
      const trip = await deps.runTrip({
        origin,
        destination,
        via,
        departAt: raw.depart_at.slice(0, 16),
        garageId: input.garageId,
        brief,
        overrides: cleanOverrides({
          cruiseKmh: o.cruise_kmh,
          startSoc: o.start_soc,
          minArrivalSoc: o.min_arrival_soc,
          maxChargeSoc: o.max_charge_soc,
          destinationMinSoc: o.destination_min_soc,
          overnight: o.overnight,
          traffic: o.traffic,
        }),
      });
      emit({ type: "plan", trip });
      return { saved_as: trip.title, depart_at: trip.request.departAt, options: summarisePlan(trip.result) };
    }
    throw new ToolInputError(`Unknown tool ${name}.`);
  }

  let retries = 0;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const stream = deps.client.beta.messages.stream({
      model: ASSISTANT_MODEL,
      max_tokens: 16000,
      // If a safety filter declines the request, let the API retry it on a
      // fallback model instead of failing the traveller's message.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium" },
      cache_control: { type: "ephemeral" },
      system: SYSTEM,
      tools: TOOLS,
      messages,
    });
    let spoke = false;
    stream.on("text", (delta) => {
      spoke = true;
      emit({ type: "text", delta });
    });

    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      retries = 0;
    } catch (err) {
      // API errors are real failures. Anything else is an unparseable tool
      // input or a dropped connection, both worth one more try.
      if (err instanceof Anthropic.APIError || retries++ >= 2) throw err;
      continue;
    }

    if (message.stop_reason === "refusal") {
      emit({ type: "text", delta: "I can't help with that request." });
      break;
    }
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    const calls = message.content.filter(
      (b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use",
    );
    if (calls.length === 0) break;
    if (message.stop_reason === "max_tokens")
      throw new Error("The assistant's reply was cut off. Try a shorter request.");

    messages.push({ role: "assistant", content: message.content });
    // In order, not in parallel: a brief change must land before the plan that uses it.
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      try {
        const output = await callTool(call.name, call.input);
        results.push({ type: "tool_result", tool_use_id: call.id, content: JSON.stringify(output) });
      } catch (err) {
        const reason = err instanceof Error ? err.message : "The tool failed.";
        results.push({
          type: "tool_result",
          tool_use_id: call.id,
          is_error: true,
          content: err instanceof ToolInputError ? `Invalid input: ${reason}` : reason,
        });
      }
    }
    messages.push({ role: "user", content: results });
    if (spoke) emit({ type: "text", delta: "\n\n" });
  }
  emit({ type: "done" });
}

/** True when credentials for the model are configured on the server. */
export function assistantConfigured(): boolean {
  return !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

/** A message fit to show the traveller for a failed model call. */
export function describeFailure(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The assistant's API key was rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "The assistant is being rate limited. Try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the assistant. Check the connection and try again.";
  if (err instanceof Anthropic.APIError) return `The assistant service returned an error (${err.status ?? "unknown"}). Try again.`;
  return err instanceof Error ? err.message : "The assistant failed unexpectedly.";
}
