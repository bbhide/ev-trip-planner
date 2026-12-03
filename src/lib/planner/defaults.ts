import type { TripSettings } from "./types";

/** Starting point for every trip; the planner form overrides these. */
export const DEFAULT_SETTINGS: TripSettings = {
  departAt: "2026-01-01T06:00",
  startSoc: 100,
  minArrivalSoc: 30,
  hardFloorSoc: 10,
  maxChargeSoc: 80,
  destinationMinSoc: 30,
  cruiseKmh: 100,
  traffic: "typical",
  passengers: 2,
  luggageKg: 40,
  ambientC: 30,
  acOn: true,
  maxStintMin: 150,
  restMin: 15,
  meals: [
    { name: "Breakfast", start: "08:00", end: "10:00", minutes: 30 },
    { name: "Lunch", start: "12:30", end: "14:30", minutes: 45 },
    { name: "Dinner", start: "19:30", end: "21:30", minutes: 45 },
  ],
  overnight: true,
  dayStart: "06:00",
  dayEnd: "22:00",
  maxDriveHoursPerDay: 11,
  maxOffRouteKm: 3,
  minChargerKw: 30,
  calibration: 1,
};
