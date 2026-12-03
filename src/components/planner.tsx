"use client";

import { useMemo, useState } from "react";
import { PlaceInput, type Place } from "./place-input";
import { TripResult } from "./trip-result";
import type { TripSettings } from "@/lib/planner/types";
import type { PlanResponse } from "@/lib/service";

interface Car {
  id: number;
  name: string;
  isDefault: boolean;
}

/** Tomorrow at 06:00, as a datetime-local value. */
function defaultDeparture(): string {
  const d = new Date(Date.now() + 864e5);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T06:00`;
}

const MEALS = ["Breakfast", "Lunch", "Dinner"];

export function Planner({ cars, defaults }: { cars: Car[]; defaults: TripSettings }) {
  const [origin, setOrigin] = useState<Place | null>(null);
  const [destination, setDestination] = useState<Place | null>(null);
  const [via, setVia] = useState<(Place | null)[]>([]);
  const [link, setLink] = useState("");
  const [garageId, setGarageId] = useState((cars.find((c) => c.isDefault) ?? cars[0]).id);
  const [s, setS] = useState<TripSettings>({ ...defaults, departAt: defaultDeparture() });
  const [mealsOn, setMealsOn] = useState<string[]>(defaults.meals.map((m) => m.name));
  const [autoTemp, setAutoTemp] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PlanResponse | null>(null);

  const set = <K extends keyof TripSettings>(key: K, value: TripSettings[K]) =>
    setS((prev) => ({ ...prev, [key]: value }));
  const num = (key: keyof TripSettings) => (e: React.ChangeEvent<HTMLInputElement>) =>
    set(key, Number(e.target.value) as never);

  const allMeals = useMemo(() => {
    const byName = new Map(defaults.meals.map((m) => [m.name, m]));
    return [
      byName.get("Breakfast") ?? { name: "Breakfast", start: "08:00", end: "10:00", minutes: 30 },
      byName.get("Lunch") ?? { name: "Lunch", start: "12:30", end: "14:30", minutes: 45 },
      byName.get("Dinner") ?? { name: "Dinner", start: "19:30", end: "21:30", minutes: 45 },
    ];
  }, [defaults.meals]);

  async function useLink() {
    setError("");
    const res = await fetch("/api/places", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link }),
    });
    const data = (await res.json()) as { stops?: Place[]; error?: string };
    if (!res.ok || !data.stops) {
      setError(data.error ?? "Could not read that link.");
      return;
    }
    setOrigin(data.stops[0]);
    setDestination(data.stops[data.stops.length - 1]);
    setVia(data.stops.slice(1, -1));
    setLink("");
  }

  async function plan(e: React.FormEvent) {
    e.preventDefault();
    if (!origin || !destination) {
      setError("Choose a start and a destination from the suggestions, or paste a Google Maps link.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin,
          destination,
          via: via.filter(Boolean),
          garageId,
          autoTemperature: autoTemp,
          settings: { ...s, meals: allMeals.filter((m) => mealsOn.includes(m.name)) },
        }),
      });
      const data = (await res.json()) as PlanResponse & { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Planning failed.");
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Planning failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="planner">
      <form className="panel planner-form" onSubmit={plan}>
        <PlaceInput id="from" label="From" value={origin} onChange={setOrigin} placeholder="Borivali, Mumbai" />
        {via.map((v, i) => (
          <div key={i}>
            <PlaceInput
              id={`via-${i}`}
              label={`Via ${i + 1}`}
              value={v}
              onChange={(p) => setVia((list) => list.map((x, k) => (k === i ? p : x)))}
            />
            <button
              type="button"
              className="btn-quiet"
              style={{ marginTop: "-0.4rem", marginBottom: "0.8rem" }}
              onClick={() => setVia((list) => list.filter((_, k) => k !== i))}
            >
              Remove via {i + 1}
            </button>
          </div>
        ))}
        <PlaceInput id="to" label="To" value={destination} onChange={setDestination} placeholder="Khatu Shyam Ji, Rajasthan" />
        <button type="button" className="btn-quiet" onClick={() => setVia((list) => [...list, null])}>
          Add a place to pass through
        </button>

        <div className="field" style={{ marginTop: "0.9rem" }}>
          <label htmlFor="link">
            Or paste a Google Maps directions link
          </label>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <input id="link" type="text" value={link} onChange={(e) => setLink(e.target.value)} />
            <button type="button" className="btn-quiet" style={{ whiteSpace: "nowrap" }} onClick={useLink} disabled={!link.trim()}>
              Use link
            </button>
          </div>
        </div>

        <div className="field">
          <label htmlFor="departAt">Leave at</label>
          <input
            id="departAt"
            type="datetime-local"
            value={s.departAt}
            onChange={(e) => set("departAt", e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="car">Car</label>
          <select id="car" value={garageId} onChange={(e) => setGarageId(Number(e.target.value))}>
            {cars.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="cruise">
            Highway speed you hold: {s.cruiseKmh} km/h
          </label>
          <input id="cruise" type="range" min={70} max={120} step={5} value={s.cruiseKmh} onChange={num("cruiseKmh")} />
          <p className="hint">Faster costs range: about a fifth less at 100 than at 80.</p>
        </div>

        <div className="row">
          <div className="field">
            <label htmlFor="pax">People on board</label>
            <input id="pax" type="number" min={1} max={8} value={s.passengers} onChange={num("passengers")} />
          </div>
          <div className="field">
            <label htmlFor="luggage">
              Luggage <span className="hint">kg</span>
            </label>
            <input id="luggage" type="number" min={0} max={400} step={10} value={s.luggageKg} onChange={num("luggageKg")} />
          </div>
        </div>

        <details className="group">
          <summary>
            Battery rules <span className="hint">reach chargers with {s.minArrivalSoc}%</span>
          </summary>
          <div className="group-body">
            <div className="row">
              <div className="field">
                <label htmlFor="startSoc">
                  Start with <span className="hint">%</span>
                </label>
                <input id="startSoc" type="number" min={20} max={100} value={s.startSoc} onChange={num("startSoc")} />
              </div>
              <div className="field">
                <label htmlFor="maxCharge">
                  Charge up to <span className="hint">%</span>
                </label>
                <input id="maxCharge" type="number" min={50} max={100} value={s.maxChargeSoc} onChange={num("maxChargeSoc")} />
              </div>
            </div>
            <div className="row">
              <div className="field">
                <label htmlFor="minArr">
                  Reach chargers with <span className="hint">%</span>
                </label>
                <input id="minArr" type="number" min={10} max={60} value={s.minArrivalSoc} onChange={num("minArrivalSoc")} />
              </div>
              <div className="field">
                <label htmlFor="destSoc">
                  Reach destination with <span className="hint">%</span>
                </label>
                <input id="destSoc" type="number" min={5} max={90} value={s.destinationMinSoc} onChange={num("destinationMinSoc")} />
              </div>
            </div>
            <p className="hint">
              The buffer is what lets you drive on to a backup if a charger is busy or dead. Every
              stop lists backups you can still reach.
            </p>
          </div>
        </details>

        <details className="group">
          <summary>
            Conditions <span className="hint">{autoTemp ? "forecast temperature" : `${s.ambientC} °C`}, {s.traffic} traffic</span>
          </summary>
          <div className="group-body">
            <div className="field">
              <label htmlFor="traffic">Traffic</label>
              <select id="traffic" value={s.traffic} onChange={(e) => set("traffic", e.target.value as TripSettings["traffic"])}>
                <option value="light">Light: night or early morning</option>
                <option value="typical">Typical daytime highway</option>
                <option value="heavy">Heavy: holidays, monsoon, roadworks</option>
              </select>
            </div>
            <label className="check">
              <input type="checkbox" checked={autoTemp} onChange={(e) => setAutoTemp(e.target.checked)} />
              Use the weather forecast for the travel day
            </label>
            <div className="row">
              <div className="field">
                <label htmlFor="temp">
                  Otherwise assume <span className="hint">°C</span>
                </label>
                <input id="temp" type="number" min={-5} max={50} value={s.ambientC} onChange={num("ambientC")} />
              </div>
              <label className="check" style={{ alignSelf: "end", marginBottom: "1.3rem" }}>
                <input type="checkbox" checked={s.acOn} onChange={(e) => set("acOn", e.target.checked)} />
                Climate control on
              </label>
            </div>
          </div>
        </details>

        <details className="group">
          <summary>
            People <span className="hint">break every {(s.maxStintMin / 60).toFixed(1)} h</span>
          </summary>
          <div className="group-body">
            <div className="row">
              <div className="field">
                <label htmlFor="stint">
                  Longest stretch driving <span className="hint">minutes</span>
                </label>
                <input id="stint" type="number" min={60} max={300} step={15} value={s.maxStintMin} onChange={num("maxStintMin")} />
              </div>
              <div className="field">
                <label htmlFor="rest">
                  Shortest break <span className="hint">minutes</span>
                </label>
                <input id="rest" type="number" min={5} max={60} step={5} value={s.restMin} onChange={num("restMin")} />
              </div>
            </div>
            <span className="label">Stop to eat</span>
            {MEALS.map((m) => (
              <label className="check" key={m}>
                <input
                  type="checkbox"
                  checked={mealsOn.includes(m)}
                  onChange={(e) =>
                    setMealsOn((list) => (e.target.checked ? [...list, m] : list.filter((x) => x !== m)))
                  }
                />
                {m}
              </label>
            ))}
            <label className="check" style={{ marginTop: "0.7rem" }}>
              <input type="checkbox" checked={s.overnight} onChange={(e) => set("overnight", e.target.checked)} />
              Halt for the night instead of driving through
            </label>
            <div className="row">
              <div className="field">
                <label htmlFor="dayStart">On the road from</label>
                <input id="dayStart" type="time" value={s.dayStart} onChange={(e) => set("dayStart", e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor="dayEnd">Off the road by</label>
                <input id="dayEnd" type="time" value={s.dayEnd} onChange={(e) => set("dayEnd", e.target.value)} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="maxDay">
                Most driving in a day <span className="hint">hours</span>
              </label>
              <input id="maxDay" type="number" min={4} max={18} value={s.maxDriveHoursPerDay} onChange={num("maxDriveHoursPerDay")} />
            </div>
          </div>
        </details>

        <details className="group">
          <summary>
            Chargers <span className="hint">{s.minChargerKw} kW or faster, within {s.maxOffRouteKm} km</span>
          </summary>
          <div className="group-body">
            <div className="row">
              <div className="field">
                <label htmlFor="minKw">
                  Slowest worth stopping at <span className="hint">kW</span>
                </label>
                <input id="minKw" type="number" min={15} max={150} step={5} value={s.minChargerKw} onChange={num("minChargerKw")} />
              </div>
              <div className="field">
                <label htmlFor="offRoute">
                  Furthest off the route <span className="hint">km</span>
                </label>
                <input id="offRoute" type="number" min={0.5} max={15} step={0.5} value={s.maxOffRouteKm} onChange={num("maxOffRouteKm")} />
              </div>
            </div>
          </div>
        </details>

        {error ? (
          <p className="error" role="alert" style={{ marginTop: "0.8rem" }}>
            {error}
          </p>
        ) : null}
        <button className="btn" type="submit" disabled={busy} style={{ width: "100%", marginTop: "0.9rem" }}>
          {busy ? "Planning, this takes up to a minute" : "Plan trip"}
        </button>
      </form>

      <section aria-live="polite">
        {result ? (
          <TripResult result={result} />
        ) : (
          <div className="empty">
            <h1>Know every charging stop before you leave</h1>
            <p>
              Enter where you are going. The plan picks fast chargers on your route that recent
              visitors found working, times them with your meals and rest breaks, keeps{" "}
              {s.minArrivalSoc}% in the battery on reaching each one, and names a backup you can
              still reach if it lets you down.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
