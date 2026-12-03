import { DEFAULT_SETTINGS } from "./defaults";
import type { Meal, TripSettings } from "./types";

/**
 * The trip brief: the few reusable facts about a journey that a person
 * decides once and reuses. Everything here maps to planner settings by fixed
 * rules, so the same brief always produces the same plan.
 */

export type TripStyle = "relaxed" | "balanced" | "fast";
export type TripGoal = "arrive" | "pilgrimage" | "holiday" | "work";
export type Luggage = "light" | "normal" | "heavy";

export interface Party {
  adults: number;
  kids: number;
  seniors: number;
  luggage: Luggage;
}

export interface TripBrief {
  party: Party;
  style: TripStyle;
  goal: TripGoal;
}

export const DEFAULT_BRIEF: TripBrief = {
  party: { adults: 2, kids: 0, seniors: 0, luggage: "normal" },
  style: "balanced",
  goal: "arrive",
};

export const STYLES: Record<TripStyle, { label: string; blurb: string }> = {
  relaxed: { label: "Relaxed", blurb: "90 km/h, a break every 2 hours, off the road by 8 pm" },
  balanced: { label: "Balanced", blurb: "100 km/h, a break every 2.5 hours, off the road by 10 pm" },
  fast: { label: "Make time", blurb: "110 km/h, a break every 3 hours, drive until 11 pm" },
};

export const GOALS: Record<TripGoal, { label: string; blurb: string }> = {
  arrive: { label: "Just get there", blurb: "No special handling" },
  pilgrimage: { label: "Temple visit", blurb: "Arrive with spare charge for getting around, no late-night driving" },
  holiday: { label: "Family holiday", blurb: "Daylight driving, unhurried meals, shorter days" },
  work: { label: "Work trip", blurb: "Quick meals and longer days to keep to the clock" },
};

export const LUGGAGE: Record<Luggage, string> = {
  light: "Light: a bag each",
  normal: "Normal: boot mostly full",
  heavy: "Heavy: boot full plus roof or cabin",
};

const clampInt = (n: unknown, lo: number, hi: number, fallback: number) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
};

/** Cleans up a brief that came from storage, a form or the assistant. */
export function normaliseBrief(input: unknown, base: TripBrief = DEFAULT_BRIEF): TripBrief {
  const raw = (input ?? {}) as { party?: Partial<Party>; style?: TripStyle; goal?: TripGoal };
  const p: Partial<Party> = raw.party ?? {};
  const party: Party = {
    adults: clampInt(p.adults, 0, 8, base.party.adults),
    kids: clampInt(p.kids, 0, 6, base.party.kids),
    seniors: clampInt(p.seniors, 0, 6, base.party.seniors),
    luggage: p.luggage && p.luggage in LUGGAGE ? p.luggage : base.party.luggage,
  };
  // Someone has to drive.
  if (party.adults + party.seniors === 0) party.adults = 1;
  return {
    party,
    style: raw.style && raw.style in STYLES ? raw.style : base.style,
    goal: raw.goal && raw.goal in GOALS ? raw.goal : base.goal,
  };
}

export function partySize(p: Party): number {
  return p.adults + p.kids + p.seniors;
}

export function describeParty(p: Party): string {
  const parts = [
    p.adults ? `${p.adults} adult${p.adults === 1 ? "" : "s"}` : "",
    p.kids ? `${p.kids} child${p.kids === 1 ? "" : "ren"}` : "",
    p.seniors ? `${p.seniors} senior${p.seniors === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return parts.join(", ");
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const earlier = (a: string, b: string) => (toMin(a) <= toMin(b) ? a : b);
const later = (a: string, b: string) => (toMin(a) >= toMin(b) ? a : b);

const STYLE_RULES: Record<TripStyle, Partial<TripSettings> & { mealMinutes: [number, number, number] }> = {
  relaxed: {
    cruiseKmh: 90,
    maxStintMin: 120,
    restMin: 20,
    dayEnd: "20:00",
    maxDriveHoursPerDay: 9,
    minArrivalSoc: 35,
    mealMinutes: [40, 60, 60],
  },
  balanced: {
    cruiseKmh: 100,
    maxStintMin: 150,
    restMin: 15,
    dayEnd: "22:00",
    maxDriveHoursPerDay: 11,
    minArrivalSoc: 30,
    mealMinutes: [30, 45, 45],
  },
  fast: {
    cruiseKmh: 110,
    maxStintMin: 180,
    restMin: 10,
    dayEnd: "23:00",
    maxDriveHoursPerDay: 13,
    minArrivalSoc: 25,
    mealMinutes: [20, 30, 30],
  },
};

const LUGGAGE_KG_PER_PERSON: Record<Luggage, number> = { light: 8, normal: 15, heavy: 28 };
/** The energy model counts every traveller as 70 kg; children weigh about half. */
const CHILD_WEIGHT_CREDIT_KG = 35;

export interface DerivedSettings {
  settings: Partial<TripSettings>;
  /** Plain-language account of what each part of the brief changed. */
  because: string[];
}

/**
 * Turns a brief into planner settings. Style sets the baseline; who is
 * travelling and the purpose of the trip then tighten it, never loosen it
 * past what the style allows, except a work trip, which may lengthen the day.
 */
export function briefToSettings(brief: TripBrief): DerivedSettings {
  const { party, style, goal } = brief;
  const rule = STYLE_RULES[style];
  const because: string[] = [];
  const people = partySize(party);

  const s: Partial<TripSettings> = {
    cruiseKmh: rule.cruiseKmh,
    maxStintMin: rule.maxStintMin,
    restMin: rule.restMin,
    dayStart: DEFAULT_SETTINGS.dayStart,
    dayEnd: rule.dayEnd,
    maxDriveHoursPerDay: rule.maxDriveHoursPerDay,
    minArrivalSoc: rule.minArrivalSoc,
    destinationMinSoc: rule.minArrivalSoc,
    passengers: people,
    luggageKg: Math.max(
      0,
      people * LUGGAGE_KG_PER_PERSON[party.luggage] - party.kids * CHILD_WEIGHT_CREDIT_KG,
    ),
  };
  let meals: Meal[] = DEFAULT_SETTINGS.meals.map((m, i) => ({ ...m, minutes: rule.mealMinutes[i] }));
  because.push(
    `${STYLES[style].label} pace: ${s.cruiseKmh} km/h on open highway, a break at least every ${s.maxStintMin! / 60} h, reach chargers with ${s.minArrivalSoc}%`,
  );
  because.push(`${people} on board with ${party.luggage} luggage`);

  if (party.kids > 0 || party.seniors > 0) {
    const who = [party.kids ? "children" : "", party.seniors ? "seniors" : ""].filter(Boolean).join(" and ");
    s.maxStintMin = Math.min(s.maxStintMin!, 120);
    s.restMin = Math.max(s.restMin!, 20);
    s.dayEnd = earlier(s.dayEnd!, "21:00");
    s.maxDriveHoursPerDay = Math.min(s.maxDriveHoursPerDay!, 10);
    because.push(`With ${who} on board: a 20 minute break every 2 hours and off the road by ${s.dayEnd}`);
  }

  if (goal === "pilgrimage") {
    s.destinationMinSoc = Math.max(s.destinationMinSoc!, 40);
    s.dayEnd = earlier(s.dayEnd!, "21:00");
    because.push("Temple visit: arrive with at least 40% for getting around, and no driving after 9 pm");
  } else if (goal === "holiday") {
    s.dayEnd = earlier(s.dayEnd!, "19:30");
    s.maxDriveHoursPerDay = Math.min(s.maxDriveHoursPerDay!, 8);
    meals = meals.map((m) => ({ ...m, minutes: m.minutes + 15 }));
    because.push("Family holiday: daylight driving only, at most 8 hours a day, longer meal stops");
  } else if (goal === "work") {
    s.dayEnd = later(s.dayEnd!, "22:30");
    meals = meals.map((m) => ({ ...m, minutes: Math.max(20, m.minutes - 10) }));
    because.push("Work trip: shorter meal stops and driving until at least 10:30 pm if needed");
  }

  s.meals = meals;
  return { settings: s, because };
}
