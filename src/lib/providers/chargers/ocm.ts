import { encodePolyline, thinPath } from "../../planner/geo";
import type { Charger, Connector, LatLng } from "../../planner/types";
import { fetchJson } from "../http";

interface OcmPoi {
  ID: number;
  AddressInfo: { Title: string; Latitude: number; Longitude: number; AddressLine1?: string; Town?: string };
  OperatorInfo?: { Title?: string };
  StatusType?: { IsOperational?: boolean };
  Connections?: { ConnectionTypeID?: number; PowerKW?: number; Quantity?: number }[];
  UserComments?: { Rating?: number; Comment?: string; DateCreated?: string }[];
}

const TYPES: Record<number, Connector["type"]> = { 33: "CCS2", 2: "CHAdeMO", 25: "Type2", 1036: "Type2" };

/** Chargers near the path from Open Charge Map, including dated user comments. */
export async function fetchOcmChargers(path: LatLng[], radiusKm: number, apiKey: string): Promise<Charger[]> {
  const polyline = encodePolyline(thinPath(path, 3));
  const url =
    "https://api.openchargemap.io/v3/poi/?output=json&maxresults=1500&includecomments=true" +
    `&distance=${radiusKm}&distanceunit=KM&polyline=${encodeURIComponent(polyline)}`;
  const pois = await fetchJson<OcmPoi[]>(url, { headers: { "X-API-Key": apiKey }, timeoutMs: 45_000 });
  return pois.map((p) => {
    const ratings = (p.UserComments ?? []).map((c) => c.Rating).filter((r): r is number => !!r);
    return {
      id: `ocm:${p.ID}`,
      source: "ocm",
      name: p.AddressInfo.Title,
      operator: p.OperatorInfo?.Title,
      lat: p.AddressInfo.Latitude,
      lng: p.AddressInfo.Longitude,
      address: [p.AddressInfo.AddressLine1, p.AddressInfo.Town].filter(Boolean).join(", ") || undefined,
      connectors: (p.Connections ?? []).map((c) => ({
        type: TYPES[c.ConnectionTypeID ?? -1] ?? "Other",
        kw: c.PowerKW ?? undefined,
        count: c.Quantity ?? undefined,
      })),
      rating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : undefined,
      ratingCount: ratings.length || undefined,
      reviews: (p.UserComments ?? []).map((c) => ({ rating: c.Rating, text: c.Comment, time: c.DateCreated })),
      url: `https://map.openchargemap.io/?id=${p.ID}`,
      closed: p.StatusType?.IsOperational === false || undefined,
    };
  });
}
