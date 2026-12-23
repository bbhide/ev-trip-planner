import type { LatLng } from "../planner/types";
import { fetchJson } from "./http";

/** Hourly weather at one point on the route. */
export interface WeatherSample extends LatLng {
  km: number;
  /** Local hour stamps, "YYYY-MM-DDTHH:00". */
  time: string[];
  tempC: number[];
  rainMm: number[];
  windKmh: number[];
  /** Metres; only the forecast provides it. */
  visibilityM?: number[];
}

export interface RouteWeather {
  /** "forecast" for the coming two weeks, otherwise the same dates last year. */
  source: "forecast" | "last-year";
  samples: WeatherSample[];
}

interface OpenMeteoPoint {
  hourly: {
    time: string[];
    temperature_2m: (number | null)[];
    precipitation?: (number | null)[];
    wind_speed_10m?: (number | null)[];
    visibility?: (number | null)[];
  };
}

const DAY = 864e5;
const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fill = (xs: (number | null)[] | undefined, fallback: number) =>
  (xs ?? []).map((x) => (x === null || x === undefined ? fallback : x));

/**
 * Hourly weather for points along the route, covering the departure day and
 * the three after it, plus `extraDays` for time spent staying at places. Within the forecast window this is the forecast; for
 * dates further out it is what the weather did on the same dates last year,
 * which is a fair guide to the season.
 */
export async function fetchRouteWeather(
  points: (LatLng & { km: number })[],
  departIso: string,
  extraDays = 0,
): Promise<RouteWeather | null> {
  const start = new Date(`${departIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (Number.isNaN(start) || points.length === 0) return null;
  const days = 3 + extraDays;
  const daysAhead = (start - Date.now()) / DAY;
  const forecast = daysAhead > -1.5 && daysAhead + days < 15;
  // Last year's dates, shifted by exactly 52 weeks so weekdays line up.
  const shift = forecast ? 0 : Math.ceil((start + days * DAY - Date.now() + 6 * DAY) / (364 * DAY)) * 364 * DAY;
  const from = isoDate(start - shift);
  const to = isoDate(start - shift + days * DAY);
  const lat = points.map((p) => p.lat.toFixed(3)).join(",");
  const lng = points.map((p) => p.lng.toFixed(3)).join(",");
  const url = forecast
    ? `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
      `&hourly=temperature_2m,precipitation,wind_speed_10m,visibility&start_date=${from}&end_date=${to}&timezone=auto`
    : `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}` +
      `&hourly=temperature_2m,precipitation,wind_speed_10m&start_date=${from}&end_date=${to}&timezone=auto`;
  try {
    const data = await fetchJson<OpenMeteoPoint | OpenMeteoPoint[]>(url, { timeoutMs: 15_000 });
    const list = Array.isArray(data) ? data : [data];
    const samples = list.flatMap((d, i): WeatherSample[] => {
      const temps = d.hourly.temperature_2m;
      const known = temps.filter((t): t is number => t !== null);
      if (!known.length) return [];
      const mean = known.reduce((a, b) => a + b, 0) / known.length;
      return [
        {
          ...points[i],
          // Present every stamp as the travel dates, whichever year was fetched.
          time: d.hourly.time.map((t) => {
            const ms = new Date(`${t}:00Z`).getTime() + shift;
            return new Date(ms).toISOString().slice(0, 13) + ":00";
          }),
          tempC: fill(temps, mean),
          rainMm: fill(d.hourly.precipitation, 0),
          windKmh: fill(d.hourly.wind_speed_10m, 0),
          visibilityM: d.hourly.visibility ? fill(d.hourly.visibility, 20_000) : undefined,
        },
      ];
    });
    return samples.length ? { source: forecast ? "forecast" : "last-year", samples } : null;
  } catch {
    return null;
  }
}

export interface Conditions {
  tempC: number;
  rainMm: number;
  windKmh: number;
  visibilityM?: number;
}

function at(sample: WeatherSample, clockMs: number): Conditions {
  const stamp = new Date(clockMs).toISOString().slice(0, 13) + ":00";
  let i = sample.time.indexOf(stamp);
  if (i < 0) i = clockMs < new Date(`${sample.time[0]}:00Z`).getTime() ? 0 : sample.time.length - 1;
  return {
    tempC: sample.tempC[i],
    rainMm: sample.rainMm[i],
    windKmh: sample.windKmh[i],
    visibilityM: sample.visibilityM?.[i],
  };
}

/** Conditions at a route position and local time, blended between samples. */
export function conditionsAt(weather: RouteWeather, km: number, clockMs: number): Conditions {
  const s = weather.samples;
  let hi = s.findIndex((x) => x.km >= km);
  if (hi < 0) hi = s.length - 1;
  const lo = Math.max(0, hi - 1);
  const a = at(s[lo], clockMs);
  const b = at(s[hi], clockMs);
  const span = s[hi].km - s[lo].km;
  const f = span > 0 ? Math.min(1, Math.max(0, (km - s[lo].km) / span)) : 0;
  const mix = (x: number, y: number) => x + (y - x) * f;
  return {
    tempC: mix(a.tempC, b.tempC),
    rainMm: mix(a.rainMm, b.rainMm),
    windKmh: mix(a.windKmh, b.windKmh),
    visibilityM:
      a.visibilityM !== undefined && b.visibilityM !== undefined
        ? Math.min(a.visibilityM, b.visibilityM)
        : undefined,
  };
}
