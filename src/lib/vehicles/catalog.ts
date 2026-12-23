import type { Vehicle } from "../planner/types";

/**
 * Seed vehicle catalogue.
 *
 * Battery size, claimed range and charge power come from the manufacturer.
 * Mass, drag area, rolling resistance and usable capacity are estimates,
 * tuned so the energy model reproduces published real-world range tests.
 * Owners can correct the result with their own observed range in the garage.
 */

/** Shape of an INGLO-platform DC curve, scaled to each pack's peak power. */
const ingloCurve = (peakKw: number): [number, number][] => [
  [0, peakKw * 0.85],
  [10, peakKw],
  [40, peakKw],
  [50, peakKw * 0.95],
  [60, peakKw * 0.86],
  [70, peakKw * 0.73],
  [80, peakKw * 0.57],
  [90, peakKw * 0.27],
  [100, peakKw * 0.07],
];

const genericCurve = (peakKw: number): [number, number][] => [
  [0, peakKw * 0.9],
  [10, peakKw],
  [50, peakKw * 0.95],
  [70, peakKw * 0.75],
  [80, peakKw * 0.5],
  [90, peakKw * 0.28],
  [100, peakKw * 0.08],
];

const base = {
  crr: 0.009,
  drivetrainEff: 0.88,
  regenEff: 0.65,
  auxKw: 0.5,
  hvacKw: 1.1,
  connector: "CCS2" as const,
};

// Official maker images, loaded from their sites.
const MAHINDRA = "https://www.mahindraelectricsuv.com/on/demandware.static/-/Sites-esuv-product-catalog/default";
const mahindra = (path: string) => ({ url: `${MAHINDRA}/${path}`, credit: "Mahindra" });
const xev9s = mahindra("dwa8f28381/images/XEV9/hires/PackThreeTech_Everest_White_1366x600.png");

export const VEHICLES: Vehicle[] = [
  {
    ...base,
    id: "mahindra-xev9s-79",
    image: xev9s,
    make: "Mahindra",
    model: "XEV 9S",
    variant: "79 kWh",
    batteryKwh: 79,
    usableKwh: 76,
    kerbKg: 2260,
    cdA: 0.8,
    dcMaxKw: 175,
    acMaxKw: 11.2,
    dcCurve: ingloCurve(175),
    claimedRangeKm: 679,
    realWorldRangeKm: { min: 400, max: 500 },
    sources: [
      "Mahindra: 79 kWh pack, 679 km MIDC, 20-80% in about 20 min on a high-power DC charger",
      "CarDekho real-world test: 480-500 km",
      "Owner reports: about 430 km on highways",
      "EVKX model: 336 km at a steady 120 km/h",
    ],
  },
  {
    ...base,
    id: "mahindra-xev9s-59",
    image: xev9s,
    make: "Mahindra",
    model: "XEV 9S",
    variant: "59 kWh",
    batteryKwh: 59,
    usableKwh: 56.5,
    kerbKg: 2130,
    cdA: 0.8,
    dcMaxKw: 140,
    acMaxKw: 11.2,
    dcCurve: ingloCurve(140),
    claimedRangeKm: 521,
    realWorldRangeKm: { min: 320, max: 420 },
    sources: [
      "Mahindra: 59 kWh pack, 521 km MIDC, 140 kW DC",
      "CarDekho real-world test: 400-420 km",
    ],
  },
  {
    ...base,
    id: "mahindra-xev9e-79",
    image: mahindra("dwbbf758ff/images/XEV9E/hires/Pack4/Pack4_OceanicBlue_Matte_1366x600.png"),
    make: "Mahindra",
    model: "XEV 9e",
    variant: "79 kWh",
    batteryKwh: 79,
    usableKwh: 76,
    kerbKg: 2180,
    cdA: 0.72,
    dcMaxKw: 175,
    acMaxKw: 11.2,
    dcCurve: ingloCurve(175),
    claimedRangeKm: 656,
    realWorldRangeKm: { min: 420, max: 520 },
    sources: ["Mahindra: 79 kWh pack, 656 km MIDC, 175 kW DC"],
  },
  {
    ...base,
    id: "mahindra-be6-79",
    image: mahindra("dwd42a8942/images/BE6/hires/LE/LE_GalaxyGrey_1366x600.png"),
    make: "Mahindra",
    model: "BE 6",
    variant: "79 kWh",
    batteryKwh: 79,
    usableKwh: 76,
    kerbKg: 2090,
    cdA: 0.7,
    dcMaxKw: 175,
    acMaxKw: 11.2,
    dcCurve: ingloCurve(175),
    claimedRangeKm: 683,
    realWorldRangeKm: { min: 430, max: 540 },
    sources: ["Mahindra: 79 kWh pack, 683 km MIDC, 175 kW DC"],
  },
  {
    ...base,
    id: "tata-harrier-ev-75",
    image: { url: "https://s7ap1.scene7.com/is/image/tatapassenger/ar-sn-tata-harrier-eturna-ev-sideshot-v2-1", credit: "Tata Motors" },
    make: "Tata",
    model: "Harrier EV",
    variant: "75 kWh RWD",
    batteryKwh: 75,
    usableKwh: 71.5,
    kerbKg: 2235,
    cdA: 0.85,
    dcMaxKw: 120,
    acMaxKw: 7.2,
    dcCurve: genericCurve(120),
    claimedRangeKm: 627,
    realWorldRangeKm: { min: 380, max: 480 },
    sources: ["Tata Motors: 75 kWh pack, 627 km MIDC, 120 kW DC"],
  },
  {
    ...base,
    id: "tata-nexon-ev-45",
    image: { url: "https://s7ap1.scene7.com/is/image/tatapassenger/City-10-5?wid=1200", credit: "Tata Motors" },
    make: "Tata",
    model: "Nexon EV",
    variant: "45 kWh",
    batteryKwh: 45,
    usableKwh: 43,
    kerbKg: 1580,
    cdA: 0.78,
    dcMaxKw: 60,
    acMaxKw: 7.2,
    dcCurve: genericCurve(60),
    claimedRangeKm: 489,
    realWorldRangeKm: { min: 260, max: 350 },
    sources: ["Tata Motors: 45 kWh pack, 489 km MIDC, 60 kW DC"],
  },
  {
    ...base,
    id: "hyundai-creta-electric-51",
    image: {
      url: "https://www.hyundai.com/content/dam/hyundai/in/en/data/find-a-car/creta-electric/exterior/creta-electric-side1.jpg",
      credit: "Hyundai",
    },
    make: "Hyundai",
    model: "Creta Electric",
    variant: "51.4 kWh",
    batteryKwh: 51.4,
    usableKwh: 49,
    kerbKg: 1680,
    cdA: 0.74,
    dcMaxKw: 100,
    acMaxKw: 11,
    dcCurve: genericCurve(100),
    claimedRangeKm: 473,
    realWorldRangeKm: { min: 300, max: 390 },
    sources: ["Hyundai: 51.4 kWh pack, 473 km ARAI, 10-80% in 58 min on 50 kW DC"],
  },
  {
    ...base,
    id: "mg-windsor-ev-53",
    image: { url: "https://mgmotor.scene7.com/is/image/mgmotor/002-windsor-pro-exterior?wid=1200", credit: "MG Motor" },
    make: "MG",
    model: "Windsor EV",
    variant: "Pro 52.9 kWh",
    batteryKwh: 52.9,
    usableKwh: 50.5,
    kerbKg: 1700,
    cdA: 0.78,
    dcMaxKw: 60,
    acMaxKw: 7.4,
    dcCurve: genericCurve(60),
    claimedRangeKm: 449,
    realWorldRangeKm: { min: 300, max: 380 },
    sources: ["MG: 52.9 kWh pack, 449 km ARAI, 60 kW DC"],
  },
];

export function getVehicle(id: string): Vehicle | undefined {
  return VEHICLES.find((v) => v.id === id);
}

export const vehicleName = (v: Vehicle) => `${v.make} ${v.model} ${v.variant}`;
