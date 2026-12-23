import { describe, expect, it } from "vitest";
import { kwFromName } from "./google";

describe("kwFromName", () => {
  it("reads the power operators put in a station's name", () => {
    expect(kwFromName("ChargeJet 120kW Ultra Fast Charging Station")).toBe(120);
    expect(kwFromName("Rudved 120 kW fast EV charging station")).toBe(120);
    expect(kwFromName("180 KW | ChargeArena Private Limited")).toBe(180);
    expect(kwFromName("Zerovolt Charging Station (120 kWh) - J19 Residency")).toBe(120);
  });

  it("returns nothing when the name carries no believable power", () => {
    expect(kwFromName("BPCL Charging Station")).toBeUndefined();
    expect(kwFromName("Tata Power Charging Station, NH 48")).toBeUndefined();
    expect(kwFromName("3 kW socket at Hotel Sai")).toBeUndefined();
    expect(kwFromName("Plot 1200 kW Road")).toBeUndefined();
  });
});
