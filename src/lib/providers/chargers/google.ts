import { encodePolyline, haversineKm, thinPath } from "../../planner/geo";
import type { Charger, Connector, LatLng } from "../../planner/types";
import { fetchJson } from "../http";

/** Each search returns at most 60 places, so long routes are searched in pieces. */
const CHUNK_KM = 90;

const BASE_FIELDS = [
  "places.id",
  "places.displayName",
  "places.location",
  "places.formattedAddress",
  "places.rating",
  "places.userRatingCount",
  "places.regularOpeningHours.periods",
  "places.googleMapsUri",
  "places.businessStatus",
  "nextPageToken",
];

/**
 * Plug details and review text. For chargers in India Google returns neither
 * (checked on 387 stations, December 2026), and asking for them moves every
 * request to the dearer "Enterprise + Atmosphere" price, so they are only
 * requested when GOOGLE_PLACES_DETAIL=full.
 */
const DETAIL_FIELDS = ["places.evChargeOptions", "places.reviews"];

const fieldMask = () =>
  (process.env.GOOGLE_PLACES_DETAIL === "full" ? [...BASE_FIELDS, ...DETAIL_FIELDS] : BASE_FIELDS).join(",");

/**
 * Power stated in a station's name, such as "ChargeJet 120kW Ultra Fast".
 * Operators in India often put it there, and it is the only power figure
 * Google gives us. Some write "kWh" when they mean kW.
 */
export function kwFromName(name: string): number | undefined {
  const kw = Number(name.match(/(?<!\d)(\d{2,3})\s*kwh?\b/i)?.[1]);
  return kw >= 15 && kw <= 400 ? kw : undefined;
}

interface GooglePlace {
  id: string;
  displayName?: { text: string };
  location: { latitude: number; longitude: number };
  formattedAddress?: string;
  rating?: number;
  userRatingCount?: number;
  evChargeOptions?: {
    connectorAggregation?: {
      type: string;
      maxChargeRateKw?: number;
      count?: number;
      availableCount?: number;
    }[];
  };
  reviews?: { rating?: number; text?: { text: string }; publishTime?: string }[];
  regularOpeningHours?: { periods?: { open?: { hour: number }; close?: unknown }[] };
  googleMapsUri?: string;
  businessStatus?: string;
}

const CONNECTOR_TYPES: Record<string, Connector["type"]> = {
  EV_CONNECTOR_TYPE_CCS_COMBO_2: "CCS2",
  EV_CONNECTOR_TYPE_CHADEMO: "CHAdeMO",
  EV_CONNECTOR_TYPE_TYPE_2: "Type2",
  EV_CONNECTOR_TYPE_GBT: "GBT",
};

function chunks(path: LatLng[]): LatLng[][] {
  const out: LatLng[][] = [];
  let current: LatLng[] = [path[0]];
  let km = 0;
  for (let i = 1; i < path.length; i++) {
    km += haversineKm(path[i - 1], path[i]);
    current.push(path[i]);
    if (km >= CHUNK_KM) {
      out.push(current);
      current = [path[i]];
      km = 0;
    }
  }
  if (current.length > 1) out.push(current);
  return out;
}

/**
 * EV chargers along the path from Google Places (New) "search along route".
 * The widest coverage of any source, with ratings and opening hours. Plug
 * counts and reviews come only where Google publishes them (not in India).
 */
export async function fetchGoogleChargers(path: LatLng[], apiKey: string): Promise<Charger[]> {
  const byId = new Map<string, Charger>();
  for (const piece of chunks(thinPath(path, 0.5))) {
    let pageToken: string | undefined;
    for (let page = 0; page < 3; page++) {
      const data = await fetchJson<{ places?: GooglePlace[]; nextPageToken?: string }>(
        "https://places.googleapis.com/v1/places:searchText",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask": fieldMask(),
          },
          body: JSON.stringify({
            textQuery: "EV charging station",
            includedType: "electric_vehicle_charging_station",
            pageSize: 20,
            pageToken,
            searchAlongRouteParameters: {
              polyline: { encodedPolyline: encodePolyline(piece) },
            },
          }),
        },
      );
      for (const p of data.places ?? []) byId.set(p.id, toCharger(p));
      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
  }
  return [...byId.values()];
}

function toCharger(p: GooglePlace): Charger {
  const periods = p.regularOpeningHours?.periods ?? [];
  const name = p.displayName?.text ?? "Charging station";
  const listed: Connector[] = (p.evChargeOptions?.connectorAggregation ?? []).map((c) => ({
    type: CONNECTOR_TYPES[c.type] ?? "Other",
    kw: c.maxChargeRateKw,
    count: c.count,
    available: c.availableCount,
  }));
  const named = kwFromName(name);
  return {
    id: `google:${p.id}`,
    source: "google",
    name,
    lat: p.location.latitude,
    lng: p.location.longitude,
    address: p.formattedAddress,
    // Fast chargers for cars in India are CCS2, so a power in the name is read as that plug.
    connectors: listed.length || !named ? listed : [{ type: "CCS2", kw: named }],
    rating: p.rating,
    ratingCount: p.userRatingCount,
    reviews: (p.reviews ?? []).map((r) => ({
      rating: r.rating,
      text: r.text?.text,
      time: r.publishTime,
    })),
    open24h: (periods.length === 1 && !periods[0].close) || undefined,
    url: p.googleMapsUri,
    closed: p.businessStatus === "CLOSED_PERMANENTLY" || p.businessStatus === "CLOSED_TEMPORARILY" || undefined,
  };
}
