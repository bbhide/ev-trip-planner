import { describe, expect, it } from "vitest";
import { scoreCharger, typicalNetworkKw } from "./scoring";
import type { Charger } from "./types";

const at = (name: string, connectors: Charger["connectors"] = []): Charger => ({
  id: name,
  source: "google",
  name,
  lat: 21,
  lng: 74,
  connectors,
});

describe("power when the source does not list it", () => {
  it("assumes the network's usual power and says it is an estimate", () => {
    const s = scoreCharger(at("ChargeZone x TATA.ev MegaCharger"), "CCS2");
    expect(s.kw).toBe(120);
    expect(s.kwEstimated).toBe(true);
    expect(s.reasons.join(" ")).toMatch(/About 120 kW, typical for TATA\.ev MegaCharger \(not listed\)/);
    expect(scoreCharger(at("ChargeZone Charging Station"), "CCS2").kw).toBe(60);
    expect(scoreCharger(at("BPCL Charging Station"), "CCS2").kw).toBe(30);
  });

  it("leaves an unknown network without a figure", () => {
    const s = scoreCharger(at("Electric Vehicle Charging Station"), "CCS2");
    expect(s.kw).toBeUndefined();
    expect(s.kwEstimated).toBeUndefined();
    expect(typicalNetworkKw(at("Hotel Sai Palace charger"))).toBeUndefined();
  });

  it("prefers a listed figure, and never invents a plug the site does not have", () => {
    const listed = scoreCharger(at("ChargeZone Charging Station", [{ type: "CCS2", kw: 240, count: 2 }]), "CCS2");
    expect(listed.kw).toBe(240);
    expect(listed.kwEstimated).toBeUndefined();
    const wrongPlug = scoreCharger(at("ChargeZone Charging Station", [{ type: "Type2", kw: 7 }]), "CCS2");
    expect(wrongPlug.kw).toBeUndefined();
    expect(wrongPlug.reasons.join(" ")).toMatch(/No CCS2 plug listed/);
  });

  it("gives an estimate less credit than the same power listed", () => {
    const guessed = scoreCharger(at("ChargeJet Ultra Fast"), "CCS2").score;
    const listed = scoreCharger(at("ChargeJet Ultra Fast", [{ type: "CCS2", kw: 120 }]), "CCS2").score;
    expect(guessed).toBeLessThan(listed);
  });
});
