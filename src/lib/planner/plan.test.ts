import { describe, expect, it } from "vitest";
import { getVehicle } from "../vehicles/catalog";
import { buildAdvice } from "./advice";
import { carPowerKw, chargeMinutes, socAfterMinutes } from "./charging";
import { DEFAULT_SETTINGS } from "./defaults";
import {
  buildProfile,
  calibrationFromObservedRange,
  consumptionWhPerKm,
  estimateRangeKm,
} from "./energy";
import { decodePolyline, encodePolyline, haversineKm } from "./geo";
import { planTrip } from "./plan";
import { scoreCharger } from "./scoring";
import type { Charger, LatLng, PlannedStay, RouteData, TripEvent, TripSettings } from "./types";

const xev = getVehicle("mahindra-xev9s-79")!;
const NOW = new Date("2026-12-02T00:00:00Z");

/** A straight north-south highway of the given length. */
function straightRoute(km: number, speedKmh = 85): RouteData {
  const path: LatLng[] = [];
  const segSpeedKmh: number[] = [];
  const n = Math.ceil(km / 0.25);
  for (let i = 0; i <= n; i++) {
    path.push({ lat: 19 + ((km / n) * i) / 111.195, lng: 73 });
    segSpeedKmh.push(speedKmh);
  }
  return { id: "t", label: "test", distanceKm: km, routerMinutes: (km / speedKmh) * 60, path, segSpeedKmh };
}

function chargerAt(km: number, over: Partial<Charger> = {}): Charger {
  return {
    id: `c${km}`,
    source: "test",
    name: `Charger ${km}`,
    lat: 19 + km / 111.195,
    lng: 73.002,
    connectors: [{ type: "CCS2", kw: 60, count: 2 }],
    rating: 4.3,
    ratingCount: 20,
    ...over,
  };
}

/** A place on the straight route where the traveller stops. */
const stayAt = (km: number, over: Partial<PlannedStay>): PlannedStay => ({
  km,
  lat: 19 + km / 111.195,
  lng: 73,
  label: "Village house, Dahanu, Maharashtra, India",
  ...over,
});

function run(
  km: number,
  chargers: Charger[],
  over: Partial<TripSettings> = {},
  extra: { stays?: PlannedStay[]; chargeAtDestination?: boolean } = {},
) {
  const settings = { ...DEFAULT_SETTINGS, departAt: "2026-12-05T06:00", ...over };
  const route = straightRoute(km);
  const profile = buildProfile(route, xev, settings);
  return planTrip({
    route,
    profile,
    chargers,
    vehicle: xev,
    settings,
    labels: { origin: "A", destination: "B" },
    now: NOW,
    ...extra,
  });
}

/** Checks that every event starts with the charge and time the last one ended with. */
function expectContinuous(events: TripEvent[]) {
  let soc = NaN;
  let t = 0;
  const at = (iso: string) => new Date(`${iso}:00Z`).getTime() / 60_000;
  // Times are printed in whole minutes, so allow for rounding.
  const sameTime = (iso: string) => expect(Math.abs(at(iso) - t)).toBeLessThanOrEqual(1);
  for (const e of events) {
    if (e.type === "depart") {
      soc = e.soc;
      t = at(e.at);
    } else if (e.type === "drive") {
      expect(e.socStart).toBeCloseTo(soc, 5);
      sameTime(e.startAt);
      soc = e.socEnd;
      t = at(e.endAt);
    } else if (e.type === "break") {
      sameTime(e.at);
      t = at(e.at) + e.minutes;
    } else if (e.type === "charge") {
      expect(e.socIn).toBeCloseTo(soc, 5);
      sameTime(e.arriveAt);
      soc = e.socOut;
      t = at(e.departAt);
    } else {
      expect(e.soc).toBeCloseTo(soc, 5);
      sameTime(e.at);
    }
  }
}

const charges = (events: TripEvent[]) =>
  events.filter((e): e is Extract<TripEvent, { type: "charge" }> => e.type === "charge");

describe("geo", () => {
  it("round-trips polylines", () => {
    const pts = [
      { lat: 19.23416, lng: 72.8389 },
      { lat: 27.36437, lng: 75.40316 },
    ];
    expect(decodePolyline(encodePolyline(pts))).toEqual(pts);
  });
  it("measures distance", () => {
    expect(haversineKm({ lat: 19, lng: 73 }, { lat: 20, lng: 73 })).toBeCloseTo(111.2, 0);
  });
});

describe("energy model for the XEV 9S 79 kWh", () => {
  const cond = { payloadKg: 140, ambientC: 30, acOn: true };
  const range = (speedKmh: number) =>
    (xev.usableKwh * 1000) / consumptionWhPerKm(xev, { ...cond, speedKmh });

  it("matches published real-world range by speed", () => {
    expect(range(80)).toBeGreaterThan(440);
    expect(range(80)).toBeLessThan(520);
    expect(range(100)).toBeGreaterThan(350);
    expect(range(100)).toBeLessThan(420);
    expect(range(120)).toBeGreaterThan(270);
    expect(range(120)).toBeLessThan(345);
  });
  it("lands in the owner's 400-500 km band on a typical highway", () => {
    const r = estimateRangeKm(xev, DEFAULT_SETTINGS);
    expect(r).toBeGreaterThan(400);
    expect(r).toBeLessThan(500);
  });
  it("uses more energy with more load and more speed", () => {
    const light = consumptionWhPerKm(xev, { ...cond, speedKmh: 100 });
    const loaded = consumptionWhPerKm(xev, { ...cond, speedKmh: 100, payloadKg: 600 });
    expect(loaded).toBeGreaterThan(light);
    expect(consumptionWhPerKm(xev, { ...cond, speedKmh: 110 })).toBeGreaterThan(light);
  });
  it("calibrates to an observed range", () => {
    const k = calibrationFromObservedRange(xev, 380, 90);
    const wh = consumptionWhPerKm(xev, { ...cond, speedKmh: 90, calibration: k });
    expect((xev.usableKwh * 1000) / wh).toBeCloseTo(380, 0);
  });
});

describe("charging", () => {
  it("does 20-80% in about 20 minutes on a powerful charger", () => {
    const m = chargeMinutes(xev, 20, 80, 240);
    expect(m).toBeGreaterThan(17);
    expect(m).toBeLessThan(24);
  });
  it("is limited by a 60 kW station", () => {
    const m = chargeMinutes(xev, 30, 80, 60);
    expect(m).toBeGreaterThan(38);
    expect(m).toBeLessThan(46);
  });
  it("inverts consistently", () => {
    const m = chargeMinutes(xev, 30, 72, 60);
    expect(socAfterMinutes(xev, 30, m, 60)).toBeCloseTo(72, 0);
    expect(carPowerKw(xev, 95)).toBeLessThan(carPowerKw(xev, 50));
  });
});

describe("charger scoring", () => {
  const base = chargerAt(0);
  it("punishes recent failure reports more than old ones", () => {
    const recent = scoreCharger(
      { ...base, reviews: [{ rating: 1, text: "Charger not working", time: "2026-11-20T00:00:00Z" }] },
      "CCS2",
      NOW,
    );
    const old = scoreCharger(
      { ...base, reviews: [{ rating: 1, text: "Charger not working", time: "2024-06-01T00:00:00Z" }] },
      "CCS2",
      NOW,
    );
    const none = scoreCharger(base, "CCS2", NOW);
    expect(recent.score).toBeLessThan(old.score);
    expect(recent.score).toBeLessThan(none.score - 10);
  });
  it("prefers fast, well-rated, multi-plug sites", () => {
    const good = scoreCharger(
      chargerAt(0, { connectors: [{ type: "CCS2", kw: 120, count: 4 }], rating: 4.7, ratingCount: 80 }),
      "CCS2",
      NOW,
    );
    const poor = scoreCharger(
      chargerAt(0, { connectors: [{ type: "CCS2", kw: 30, count: 1 }], rating: 1, ratingCount: 2 }),
      "CCS2",
      NOW,
    );
    expect(good.score).toBeGreaterThan(80);
    expect(poor.score).toBeLessThan(45);
  });
});

describe("trip planning", () => {
  const every50 = Array.from({ length: 23 }, (_, i) => chargerAt((i + 1) * 50));

  it("needs no stop on a short trip", () => {
    const plan = run(150, every50);
    expect(plan.feasible).toBe(true);
    expect(plan.summary.chargeStops).toBe(0);
    expect(plan.summary.arrivalSoc).toBeGreaterThan(30);
  });

  it("never plans to reach a charger below the arrival buffer", () => {
    const plan = run(1200, every50);
    expect(plan.feasible).toBe(true);
    expect(plan.relaxed).toEqual([]);
    const stops = charges(plan.events);
    expect(stops.length).toBeGreaterThanOrEqual(4);
    for (const c of stops) {
      expect(c.socIn).toBeGreaterThanOrEqual(29.5);
      expect(c.socOut).toBeLessThanOrEqual(90.5);
    }
    expect(plan.summary.arrivalSoc).toBeGreaterThanOrEqual(29.5);
  });

  it("keeps the clock and battery continuous across events", () => {
    const plan = run(1200, every50);
    let soc = 100;
    let t = "";
    for (const e of plan.events) {
      if (e.type === "drive") {
        expect(e.socStart).toBeCloseTo(soc, 5);
        expect(e.startAt >= t).toBe(true);
        soc = e.socEnd;
        t = e.endAt;
      } else if (e.type === "charge") {
        expect(e.socIn).toBeCloseTo(soc, 5);
        expect(e.arriveAt >= t).toBe(true);
        soc = e.socOut;
        t = e.departAt;
      }
    }
  });

  it("avoids a badly reviewed charger when a good one is nearby", () => {
    const chargers = every50.map((c) =>
      c.id === "c250" || c.id === "c300"
        ? { ...c, rating: 1.2, ratingCount: 30, reviews: [{ rating: 1, text: "not working", time: "2026-11-25T00:00:00Z" }] }
        : c,
    );
    const plan = run(600, chargers);
    const ids = charges(plan.events).map((c) => c.placed.charger.id);
    expect(ids).not.toContain("c250");
    expect(ids).not.toContain("c300");
  });

  it("offers a reachable backup for each stop", () => {
    const plan = run(900, every50);
    for (const c of charges(plan.events)) {
      expect(c.backups.length).toBeGreaterThan(0);
      for (const b of c.backups) expect(b.arrivalSoc).toBeGreaterThanOrEqual(10);
    }
  });

  it("splits a long day with a night halt and feeds people", () => {
    const plan = run(1200, every50);
    const stops = charges(plan.events);
    expect(stops.some((c) => c.overnight)).toBe(true);
    const meals = [
      ...stops.map((c) => c.meal),
      ...plan.events.map((e) => (e.type === "break" ? e.reason : undefined)),
    ].filter(Boolean).join(" ");
    expect(meals).toMatch(/Lunch/);
    for (const e of plan.events) {
      if (e.type === "drive") expect(e.driveMin).toBeLessThanOrEqual(151);
    }
  });

  it("loosens limits, and says so, when chargers are sparse", () => {
    const sparse = [chargerAt(230), chargerAt(480), chargerAt(730)];
    const plan = run(950, sparse);
    expect(plan.feasible).toBe(true);
    expect(plan.relaxed.length).toBeGreaterThan(0);
  });

  it("reports the gap when the trip cannot be done", () => {
    const plan = run(900, [chargerAt(100)]);
    expect(plan.feasible).toBe(false);
    expect(plan.warnings[0]).toMatch(/No usable charger/);
  });
});

describe("the traveller's own stops", () => {
  const every50 = Array.from({ length: 23 }, (_, i) => chargerAt((i + 1) * 50));
  const publicStops = (events: TripEvent[]) => charges(events).filter((c) => !c.own);
  const ownStops = (events: TripEvent[]) => charges(events).filter((c) => c.own);
  const sum = (s: ReturnType<typeof run>["summary"]) => s.driveMin + s.chargeMin + s.breakMin + s.overnightMin;

  it("charges during a stay and drops the public stop it replaces", () => {
    const without = run(320, every50, { startSoc: 70, maxStintMin: 300 });
    expect(publicStops(without.events)).toHaveLength(1);
    const plan = run(320, every50, { startSoc: 70, maxStintMin: 300 }, { stays: [stayAt(160, { chargerKw: 7.2, stayMin: 300 })] });
    expect(plan.relaxed).toEqual([]);
    expect(publicStops(plan.events)).toHaveLength(0);
    const [stay] = ownStops(plan.events);
    expect(stay.placed.charger).toMatchObject({ source: "home", connectors: [{ type: "Type2", kw: 7.2 }] });
    expect(stay.placed.score.kw).toBe(7.2);
    expect(stay.socOut - stay.socIn).toBeCloseTo(((7.2 * 0.9 * 5) / xev.usableKwh) * 100, 5);
    expect(stay.kwh).toBeCloseTo(7.2 * 0.9 * 5, 5);
    expect(stay.dwellMin).toBeCloseTo(300, 5);
    expect(stay.meal).toBe("Breakfast and Lunch");
    expect(stay.backups).toEqual([]);
    expect(plan.warnings.join(" ")).not.toMatch(/Village|backup|weak link/);
    expectContinuous(plan.events);
    expect(sum(plan.summary)).toBeCloseTo(plan.summary.totalMin, -1);
  });

  it("limits the power to what the car accepts and stops at full", () => {
    const [stay] = ownStops(run(300, every50, {}, { stays: [stayAt(100, { chargerKw: 22, stayMin: 720 })] }).events);
    expect(stay.socOut).toBe(100);
    expect(stay.kwh / (stay.chargeMin / 60)).toBeCloseTo(xev.acMaxKw * 0.9, 5);
  });

  it("charges more on the way when a short stay cannot cover the next section", () => {
    // No public charger for 250 km after the stay, and an hour adds little.
    const chargers = every50.filter((c) => !["c300", "c350", "c400", "c450", "c500"].includes(c.id));
    const plan = run(800, chargers, {}, { stays: [stayAt(290, { chargerKw: 3, stayMin: 60 })] });
    expect(plan.feasible).toBe(true);
    const all = charges(plan.events);
    const i = all.findIndex((c) => c.own);
    expect(i).toBeGreaterThan(0);
    expect(all[i].socIn).toBeGreaterThan(50);
    expect(all[i + 1].socIn).toBeGreaterThanOrEqual(plan.relaxed.length ? 11.5 : 29.5);
    expectContinuous(plan.events);
  });

  it("sleeps at an overnight stay, leaves at the day start, and adds no other halt", () => {
    expect(charges(run(1100, every50).events).some((c) => c.overnight)).toBe(true);
    const plan = run(1100, every50, {}, { stays: [stayAt(620, { chargerKw: 7.2, overnight: true, stayMin: 30 })] });
    const nights = charges(plan.events).filter((c) => c.overnight);
    expect(nights).toHaveLength(1);
    expect(nights[0].own).toBe(true);
    expect(nights[0].departAt).toBe("2026-12-06T06:00");
    expect(nights[0].socIn).toBeGreaterThanOrEqual(14.5);
    expect(nights[0].socOut).toBeGreaterThan(nights[0].socIn + 50);
    expectContinuous(plan.events);
    expect(sum(plan.summary)).toBeCloseTo(plan.summary.totalMin, -1);
  });

  it("drives a little past the usual day end to reach its own bed", () => {
    // Find the public halt first, then offer a bed an hour and a half beyond it.
    const halt = charges(run(1100, every50).events).find((c) => c.overnight)!;
    const plan = run(1100, every50, {}, { stays: [stayAt(halt.placed.km + 90, { overnight: true })] });
    const nights = charges(plan.events).filter((c) => c.overnight);
    expect(nights.map((c) => c.own)).toEqual([true]);
  });

  it("says so when the overnight stop cannot be reached the same day", () => {
    const plan = run(1200, every50, {}, { stays: [stayAt(1100, { chargerKw: 7.2, overnight: true })] });
    expect(charges(plan.events).filter((c) => c.overnight)).toHaveLength(2);
    expect(plan.warnings.join(" ")).toMatch(/too far for one day/);
  });

  it("adds only time for a stay without a charger", () => {
    const without = run(400, every50);
    const plan = run(400, every50, {}, { stays: [stayAt(210, { stayMin: 60 })] });
    const [stay] = ownStops(plan.events);
    expect(stay).toMatchObject({ kwh: 0, chargeMin: 0, own: true });
    expect(stay.socOut).toBe(stay.socIn);
    expect(stay.placed.score.kw).toBeUndefined();
    expect(stay.notes[0]).toMatch(/No charger here/);
    expect(publicStops(plan.events).map((c) => c.placed.charger.id)).toEqual(
      publicStops(without.events).map((c) => c.placed.charger.id),
    );
    expect(plan.summary.chargeStops).toBe(without.summary.chargeStops);
    expect(plan.summary.kwh).toBeCloseTo(without.summary.kwh, 5);
    expect(plan.summary.arrivalSoc).toBeGreaterThanOrEqual(29.5);
    expect(plan.summary.totalMin).toBeGreaterThan(without.summary.totalMin);
    expectContinuous(plan.events);
  });

  it("keeps the public buffer across a stay without a charger", () => {
    for (const km of [180, 260, 330, 420]) {
      const plan = run(900, every50, {}, { stays: [stayAt(km, { stayMin: 45 })] });
      expect(plan.relaxed).toEqual([]);
      for (const c of publicStops(plan.events)) expect(c.socIn).toBeGreaterThanOrEqual(29.5);
      expect(ownStops(plan.events)).toHaveLength(1);
      expectContinuous(plan.events);
    }
  });

  it("keeps several stops in order, including at the very start and end", () => {
    const stays = [
      stayAt(0, { stayMin: 30 }),
      stayAt(200, { chargerKw: 3, stayMin: 90 }),
      stayAt(200, { stayMin: 20 }),
      stayAt(700, { chargerKw: 11, overnight: true }),
      stayAt(1000, { chargerKw: 3, stayMin: 45 }),
    ];
    const plan = run(1000, every50, {}, { stays });
    expect(ownStops(plan.events).map((c) => c.placed.charger.id)).toEqual(["own-0", "own-1", "own-2", "own-3", "own-4"]);
    expect(plan.events.every((e) => e.type !== "drive" || e.driveMin > 0)).toBe(true);
    expectContinuous(plan.events);
  });

  it("keeps fixed stops when limits are loosened, and explains a gap", () => {
    const sparse = [chargerAt(230), chargerAt(480), chargerAt(730)];
    const plan = run(950, sparse, {}, { stays: [stayAt(600, { chargerKw: 3, stayMin: 60 })] });
    expect(plan.feasible).toBe(true);
    expect(plan.relaxed.length).toBeGreaterThan(0);
    expect(ownStops(plan.events)).toHaveLength(1);
    const stuck = run(900, [], {}, { stays: [stayAt(200, { chargerKw: 3, stayMin: 60 })] });
    expect(stuck.feasible).toBe(false);
    expect(stuck.warnings[0]).toMatch(/after km 200/);
  });

  it("does not ask for a public charger where the traveller can charge on arrival", () => {
    const far = every50.filter((c) => c.id !== "c400");
    const over = { destinationMinSoc: 15 };
    expect(run(400, far).warnings.join(" ")).toMatch(/of the destination/);
    const plan = run(400, far, over, { chargeAtDestination: true });
    expect(plan.warnings).toEqual([]);
    expect(plan.summary.arrivalSoc).toBeGreaterThanOrEqual(14.5);
    expect(plan.summary.arrivalSoc).toBeLessThan(30);
  });

  it("gives driving guidance to and from the stay", () => {
    const settings = { ...DEFAULT_SETTINGS, departAt: "2026-12-05T06:00" };
    const plan = run(320, every50, { startSoc: 70, maxStintMin: 300 }, { stays: [stayAt(160, { chargerKw: 7.2, stayMin: 300 })] });
    const profile = buildProfile(straightRoute(320), xev, settings);
    const { legs } = buildAdvice({ plan, profile, slower: profile, faster: profile, vehicle: xev, settings });
    expect(legs.map((l) => [l.from, l.to])).toEqual([["A", "Village house"], ["Village house", "B"]]);
    expect(JSON.stringify(legs)).not.toMatch(/no backup/);
  });
});
