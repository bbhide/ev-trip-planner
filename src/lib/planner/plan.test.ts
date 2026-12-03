import { describe, expect, it } from "vitest";
import { getVehicle } from "../vehicles/catalog";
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
import type { Charger, LatLng, RouteData, TripEvent, TripSettings } from "./types";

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

function run(km: number, chargers: Charger[], over: Partial<TripSettings> = {}) {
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
  });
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
