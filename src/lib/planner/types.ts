export interface LatLng {
  lat: number;
  lng: number;
}

/** A vehicle as the energy and charging models need it. */
export interface Vehicle {
  id: string;
  make: string;
  model: string;
  variant: string;
  /** The maker's own picture of the model, hotlinked. */
  image?: { url: string; credit: string };
  batteryKwh: number;
  /** Energy actually available between 100% and 0% displayed. */
  usableKwh: number;
  kerbKg: number;
  /** Drag coefficient x frontal area, m². */
  cdA: number;
  /** Rolling resistance coefficient. */
  crr: number;
  /** Battery-to-wheel efficiency (0-1). */
  drivetrainEff: number;
  /** Fraction of downhill potential energy recovered into the battery. */
  regenEff: number;
  /** Always-on electrical load, kW. */
  auxKw: number;
  /** Cabin cooling load at ~35 °C ambient, kW. */
  hvacKw: number;
  dcMaxKw: number;
  acMaxKw: number;
  connector: ConnectorType;
  /** DC charge power the car accepts, as [state of charge %, kW] points. */
  dcCurve: [number, number][];
  claimedRangeKm: number;
  /** Published real-world range band on a full charge. */
  realWorldRangeKm: { min: number; max: number };
  /** Where the numbers come from, shown to the user. */
  sources: string[];
}

export type ConnectorType = "CCS2" | "CHAdeMO" | "Type2" | "GBT" | "Other";

export interface Connector {
  type: ConnectorType;
  kw?: number;
  count?: number;
  available?: number;
}

export interface Review {
  rating?: number;
  text?: string;
  /** ISO timestamp, when the source gives one. */
  time?: string;
}

export interface Charger {
  id: string;
  /** Which provider it came from: "google", "osm", "ocm", "import"; "home" for the traveller's own. */
  source: string;
  name: string;
  operator?: string;
  lat: number;
  lng: number;
  address?: string;
  connectors: Connector[];
  rating?: number;
  ratingCount?: number;
  reviews?: Review[];
  open24h?: boolean;
  amenities?: string[];
  url?: string;
  closed?: boolean;
}

export interface ChargerScore {
  /** 0-100, higher is a safer bet. */
  score: number;
  /** Best CCS2/DC power on site, kW (undefined when the source does not say). */
  kw?: number;
  /** True when `kw` is the network's usual power, not a figure listed for this site. */
  kwEstimated?: boolean;
  stalls?: number;
  /** Human-readable reasons behind the score, strongest first. */
  reasons: string[];
  /** Days since the newest dated review, when known. */
  lastReviewDays?: number;
}

export interface RouteData {
  id: string;
  label: string;
  distanceKm: number;
  /** Router's own free-flow duration, minutes. */
  routerMinutes: number;
  /** Full-resolution path. */
  path: LatLng[];
  /** Router speed (km/h) for the segment ending at path[i]; path[0] is unused. */
  segSpeedKmh: number[];
  /** Kilometres from the start to each via point, in order. Absent when the route has none. */
  viaKm?: number[];
}

/**
 * A place where the traveller has said they will stop, already located on the
 * route. The plan has to pass through it, unlike a public charger, which the
 * planner is free to pick or skip.
 */
export interface PlannedStay extends LatLng {
  label: string;
  /** Position along the route. */
  km: number;
  /** Rating of the traveller's own charger here, kW. Absent when there is none. */
  chargerKw?: number;
  /** How long they stop, minutes. Ignored when `overnight` is set. */
  stayMin?: number;
  /** They sleep here and leave at the day-start time next morning. */
  overnight?: boolean;
}

/** One sample along the route, cumulative from the origin. */
export interface ProfilePoint extends LatLng {
  km: number;
  /** Driving minutes from the origin, breaks excluded. */
  min: number;
  /** Battery energy used from the origin, kWh. */
  kwh: number;
  elevM?: number;
}

export interface Meal {
  name: string;
  /** Local window, "HH:MM". */
  start: string;
  end: string;
  minutes: number;
}

export type Traffic = "light" | "typical" | "heavy";

export interface TripSettings {
  /** ISO local departure time, e.g. "2026-12-05T06:00". */
  departAt: string;
  startSoc: number;
  /** Planned charge level on reaching any charger. */
  minArrivalSoc: number;
  /** Absolute floor used when checking that a backup charger is reachable. */
  hardFloorSoc: number;
  /** Normal DC charging ceiling. */
  maxChargeSoc: number;
  destinationMinSoc: number;
  cruiseKmh: number;
  traffic: Traffic;
  passengers: number;
  luggageKg: number;
  ambientC: number;
  acOn: boolean;
  /** Longest stretch at the wheel before a break, minutes. */
  maxStintMin: number;
  restMin: number;
  meals: Meal[];
  overnight: boolean;
  /** Earliest and latest time on the road, "HH:MM". */
  dayStart: string;
  dayEnd: string;
  maxDriveHoursPerDay: number;
  /** How far off the route a charger may be, km (straight line). */
  maxOffRouteKm: number;
  minChargerKw: number;
  /** Multiplier on modelled consumption from the user's own observed range. */
  calibration: number;
}

export interface PlacedCharger {
  charger: Charger;
  score: ChargerScore;
  /** Route position of the nearest point. */
  km: number;
  profileIndex: number;
  offRouteKm: number;
  detourKm: number;
  detourMin: number;
}

export interface BackupOption {
  placed: PlacedCharger;
  /** Extra driving from the planned stop, km. */
  extraKm: number;
  arrivalSoc: number;
}

export type TripEvent =
  | { type: "depart"; at: string; soc: number; label: string }
  | {
      type: "drive";
      startAt: string;
      endAt: string;
      fromKm: number;
      toKm: number;
      distanceKm: number;
      driveMin: number;
      kwh: number;
      socStart: number;
      socEnd: number;
      whPerKm: number;
    }
  | {
      type: "break";
      at: string;
      minutes: number;
      km: number;
      lat: number;
      lng: number;
      reason: string;
      /** A named place close to the break point, when one is known. */
      place?: string;
    }
  /**
   * A stop with a charger, or a stay the traveller asked for. Three cases:
   *
   * - public charger: `own` is absent.
   * - their own charger: `own` is true and `placed.score.kw` is a number.
   *   Nobody has rated it, so do not show `placed.score.score` as a grade.
   * - a stay with no charger: `own` is true and `placed.score.kw` is undefined.
   *   Nothing is charged: socOut equals socIn, kwh and chargeMin are 0.
   *
   * When `own` is set, `placed.charger.source` is "home", `placed.charger.name`
   * is the label the traveller gave the place, `backups` is always empty, and
   * `meal` may name more than one meal ("Lunch and Dinner").
   */
  | {
      type: "charge";
      own?: true;
      placed: PlacedCharger;
      arriveAt: string;
      departAt: string;
      socIn: number;
      socOut: number;
      kwh: number;
      chargeMin: number;
      dwellMin: number;
      meal?: string;
      overnight?: boolean;
      backups: BackupOption[];
      notes: string[];
    }
  | { type: "arrive"; at: string; soc: number; label: string };

export interface TripPlan {
  feasible: boolean;
  route: { id: string; label: string; distanceKm: number };
  events: TripEvent[];
  summary: {
    distanceKm: number;
    driveMin: number;
    /** Time spent at public chargers, night halts left out. */
    chargeMin: number;
    /** Breaks on the road, plus daytime stays the traveller asked for. */
    breakMin: number;
    /** Nights, whether at a public charger or at the traveller's own place. */
    overnightMin: number;
    totalMin: number;
    kwh: number;
    avgWhPerKm: number;
    /** Stops where the car charges, own chargers included. */
    chargeStops: number;
    arrivalSoc: number;
    arriveAt: string;
    /** Mean score of the public chargers chosen; 0 when there are none. */
    avgChargerScore: number;
    /** Full-charge range under these conditions, km. */
    rangeKm: number;
  };
  warnings: string[];
  /** Settings the planner had to loosen to find a plan. */
  relaxed: string[];
  candidatesConsidered: number;
}
