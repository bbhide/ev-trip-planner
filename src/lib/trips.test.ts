import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_BRIEF } from "./planner/brief";

// db.ts reads the path when it is first imported, so everything that touches
// the database is imported after this.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ev-trips-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");

// Planning itself needs map and charger services; only the saving is tested here.
vi.mock("./service", () => ({
  planRoutes: async () => ({ options: [], settings: {}, temperatureSource: "manual" }),
}));

let trips: typeof import("./trips");
let places: typeof import("./places");
let db: typeof import("./db").db;
let user: number;

const spot = { lat: 19.7, lng: 72.8, label: "Dahanu" };

beforeAll(async () => {
  // Start from the table as it was before chargers, to cover the upgrade.
  const old = new Database(process.env.DATABASE_PATH!);
  old.exec(`CREATE TABLE saved_places (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
    label TEXT NOT NULL, lat REAL NOT NULL, lng REAL NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO saved_places (user_id, name, label, lat, lng) VALUES (999, 'Home', 'Mumbai', 19, 73);`);
  old.close();
  ({ db } = await import("./db"));
  trips = await import("./trips");
  places = await import("./places");
  const garage = await import("./garage");
  user = Number(
    db().prepare("INSERT INTO users (email, name, password_hash) VALUES ('a@example.com', 'Asha', 'x')").run()
      .lastInsertRowid,
  );
  garage.addCar(user, { vehicleId: "mahindra-xev9s-79" });
});
afterAll(() => {
  db().close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("cleanRequest", () => {
  const clean = (over: object) =>
    trips.cleanRequest({ origin: spot, destination: spot, departAt: "2026-12-05T06:00", brief: DEFAULT_BRIEF, ...over }, user);

  it("keeps valid charger and stay fields", () => {
    const via = { ...spot, charger: { kw: 7.2 }, stayMin: 120, overnight: true };
    expect(clean({ via: [via] }).via).toEqual([via]);
  });

  it("drops anything else", () => {
    const bad = [
      { charger: { kw: 0.5 }, stayMin: 4 },
      { charger: { kw: 23 }, stayMin: 1441 },
      { charger: { kw: "7" }, stayMin: "60", overnight: "yes" },
      { charger: null, stayMin: NaN, overnight: false, extra: 1 },
    ];
    expect(clean({ via: bad.map((b) => ({ ...spot, ...b })) }).via).toEqual(bad.map(() => spot));
  });

  it("allows a charger, but no stay, at the ends", () => {
    const end = { ...spot, charger: { kw: 3, note: "x" }, stayMin: 60, overnight: true };
    const r = clean({ origin: end, destination: end });
    expect(r.origin).toEqual({ ...spot, charger: { kw: 3 } });
    expect(r.destination).toEqual({ ...spot, charger: { kw: 3 } });
  });
});

describe("runTrip", () => {
  it("saves every trip with its own link, viewable by anyone who has it", async () => {
    const request = trips.cleanRequest(
      { origin: spot, destination: spot, departAt: "2026-12-05T06:00", brief: DEFAULT_BRIEF },
      user,
    );
    const first = await trips.runTrip(user, request);
    const second = await trips.runTrip(user, request);
    expect(first.shareToken).toEqual(expect.any(String));
    expect(second.shareToken).not.toBe(first.shareToken);
    expect(db().prepare("SELECT share_token, visibility, hide_ends FROM trips WHERE id = ?").get(first.id)).toEqual({
      share_token: first.shareToken,
      visibility: "link",
      hide_ends: 1,
    });
    expect(trips.getTrip(user, first.id)!.shareToken).toBe(first.shareToken);
  });
});

describe("arrivalReserve", () => {
  const home = { ...spot, charger: { kw: 3 } };
  it("arrives lower only where the car can charge and no level was asked for", () => {
    const brief = { destinationMinSoc: 40 };
    expect(trips.arrivalReserve({ destination: home, overrides: {} }, brief)).toEqual({ destinationMinSoc: 15 });
    expect(trips.arrivalReserve({ destination: spot, overrides: {} }, brief)).toEqual({});
    expect(trips.arrivalReserve({ destination: home, overrides: { destinationMinSoc: 50 } }, brief)).toEqual({});
  });
});

describe("saved places", () => {
  it("adds the charger column to an older database", () => {
    expect(places.listPlaces(999)).toMatchObject([{ name: "Home", chargerKw: null }]);
  });

  it("stores, changes and clears a charger", () => {
    const [p] = places.addPlace(user, "Village house", spot, 3);
    expect(p).toMatchObject({ name: "Village house", chargerKw: 3 });
    expect(places.setPlaceCharger(user, p.id, 7.2)[0].chargerKw).toBe(7.2);
    expect(places.setPlaceCharger(user, p.id, null)[0].chargerKw).toBeNull();
    expect(() => places.setPlaceCharger(user, p.id, 50)).toThrow("between 1 and 22");
    places.setPlaceCharger(user + 1, p.id, 11);
    expect(places.listPlaces(user)[0].chargerKw).toBeNull();
  });
});
