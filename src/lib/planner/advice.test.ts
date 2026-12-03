import { describe, expect, it } from "vitest";
import { getVehicle } from "../vehicles/catalog";
import { buildAdvice } from "./advice";
import { DEFAULT_SETTINGS } from "./defaults";
import { buildProfile } from "./energy";
import { planTrip } from "./plan";
import type { Charger, LatLng, RouteData, TripSettings } from "./types";

const xev = getVehicle("mahindra-xev9s-79")!;

function straightRoute(km: number): RouteData {
  const path: LatLng[] = [];
  const segSpeedKmh: number[] = [];
  const n = Math.ceil(km / 0.25);
  for (let i = 0; i <= n; i++) {
    path.push({ lat: 19 + ((km / n) * i) / 111.195, lng: 73 });
    segSpeedKmh.push(85);
  }
  return { id: "t", label: "test", distanceKm: km, routerMinutes: km, path, segSpeedKmh };
}

const chargerAt = (km: number): Charger => ({
  id: `c${km}`,
  source: "test",
  name: `Charger ${km}`,
  lat: 19 + km / 111.195,
  lng: 73.002,
  connectors: [{ type: "CCS2", kw: 120, count: 4 }],
  rating: 4.5,
  ratingCount: 30,
});

function advise(km: number, chargers: Charger[], over: Partial<TripSettings> = {}) {
  const settings = { ...DEFAULT_SETTINGS, departAt: "2026-12-05T06:00", ...over };
  const route = straightRoute(km);
  const at = (cruiseKmh: number) => buildProfile(route, xev, { ...settings, cruiseKmh });
  const profile = at(settings.cruiseKmh);
  const plan = planTrip({
    route,
    profile,
    chargers,
    vehicle: xev,
    settings,
    labels: { origin: "Mumbai, Maharashtra", destination: "Khatu, Rajasthan" },
    now: new Date("2026-12-02T00:00:00Z"),
  });
  return {
    plan,
    advice: buildAdvice({
      plan,
      profile,
      slower: at(settings.cruiseKmh - 10),
      faster: at(settings.cruiseKmh + 10),
      vehicle: xev,
      settings,
    }),
  };
}

describe("driving guidance", () => {
  it("gives one piece of guidance per stretch between stops", () => {
    const { plan, advice } = advise(700, [chargerAt(250), chargerAt(450)]);
    const stops = plan.events.filter((e) => e.type === "charge").length;
    expect(advice.legs).toHaveLength(stops + 1);
    expect(advice.legs[0].from).toBe("Mumbai");
    expect(advice.legs.at(-1)!.to).toBe("Khatu");
    for (const leg of advice.legs) expect(plan.events[leg.eventIndex].type).toBe("drive");
  });

  it("says to ease off on a stretch that ends on the buffer", () => {
    // One charger just inside range: the car reaches it close to 30%.
    const { advice } = advise(600, [chargerAt(300)]);
    const tight = advice.legs.find((l) => l.arriveSoc < 34);
    expect(tight?.pace).toBe("ease");
    expect(tight?.headline).toMatch(/or less/);
  });

  it("says there is charge to spare on a short first hop", () => {
    const { advice } = advise(150, []);
    expect(advice.legs).toHaveLength(1);
    expect(advice.legs[0].pace).toBe("spare");
    expect(advice.legs[0].notes[0]).toMatch(/110 km\/h/);
  });

  it("shows range falling as speed rises, with this car's numbers", () => {
    const { advice } = advise(150, []);
    const ranges = advice.speedTable.map((r) => r.rangeKm);
    expect([...ranges].sort((a, b) => b - a)).toEqual(ranges);
    expect(advice.technique[0]).toMatch(/\d+ km on a full charge/);
  });

  it("warns about night driving when the stretch runs late", () => {
    const { advice } = advise(150, [], { departAt: "2026-12-05T22:30", overnight: false });
    expect(advice.legs[0].notes.join(" ")).toMatch(/Night stretch/);
  });
});
