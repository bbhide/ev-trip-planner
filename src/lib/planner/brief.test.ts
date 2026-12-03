import { describe, expect, it } from "vitest";
import { briefToSettings, DEFAULT_BRIEF, normaliseBrief, type TripBrief } from "./brief";

const brief = (over: Partial<TripBrief>): TripBrief => ({ ...DEFAULT_BRIEF, ...over });

describe("trip brief", () => {
  it("is deterministic: the same brief gives the same settings", () => {
    const b = brief({ style: "relaxed", goal: "holiday" });
    expect(briefToSettings(b)).toEqual(briefToSettings(structuredClone(b)));
  });

  it("orders pace by style", () => {
    const relaxed = briefToSettings(brief({ style: "relaxed" })).settings;
    const balanced = briefToSettings(brief({ style: "balanced" })).settings;
    const fast = briefToSettings(brief({ style: "fast" })).settings;
    expect(relaxed.cruiseKmh!).toBeLessThan(balanced.cruiseKmh!);
    expect(balanced.cruiseKmh!).toBeLessThan(fast.cruiseKmh!);
    expect(relaxed.maxStintMin!).toBeLessThan(fast.maxStintMin!);
    expect(relaxed.minArrivalSoc!).toBeGreaterThan(fast.minArrivalSoc!);
  });

  it("matches the default planner settings for a balanced trip for two", () => {
    const s = briefToSettings(DEFAULT_BRIEF).settings;
    expect(s.cruiseKmh).toBe(100);
    expect(s.minArrivalSoc).toBe(30);
    expect(s.maxStintMin).toBe(150);
    expect(s.passengers).toBe(2);
  });

  it("slows a fast trip down when children or seniors travel", () => {
    const s = briefToSettings(
      brief({ style: "fast", party: { adults: 2, kids: 1, seniors: 1, luggage: "normal" } }),
    );
    expect(s.settings.maxStintMin).toBe(120);
    expect(s.settings.dayEnd).toBe("21:00");
    expect(s.settings.passengers).toBe(4);
    expect(s.because.join(" ")).toMatch(/children and seniors/);
  });

  it("applies the purpose of the trip", () => {
    expect(briefToSettings(brief({ goal: "pilgrimage" })).settings.destinationMinSoc).toBe(40);
    const holiday = briefToSettings(brief({ goal: "holiday" })).settings;
    expect(holiday.dayEnd).toBe("19:30");
    expect(holiday.maxDriveHoursPerDay).toBe(8);
    expect(briefToSettings(brief({ goal: "work", style: "relaxed" })).settings.dayEnd).toBe("22:30");
  });

  it("cleans up untrusted input", () => {
    const b = normaliseBrief({ party: { adults: 0, kids: 99, seniors: -2, luggage: "tons" }, style: "warp", goal: "holiday" });
    expect(b.party.adults).toBe(1);
    expect(b.party.kids).toBe(6);
    expect(b.party.seniors).toBe(0);
    expect(b.party.luggage).toBe("normal");
    expect(b.style).toBe("balanced");
    expect(b.goal).toBe("holiday");
  });
});
