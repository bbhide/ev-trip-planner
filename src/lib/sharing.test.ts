import Database from "better-sqlite3";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_BRIEF } from "./planner/brief";
import { DEFAULT_SETTINGS } from "./planner/defaults";
import { haversineKm } from "./planner/geo";
import type { PlacedCharger, TripEvent } from "./planner/types";
import type { RoutePlan } from "./service";
import { areaName, sanitiseTrip } from "./share-sanitise";
import type { PlannedTrip } from "./trips";

// db.ts reads the path when it is first imported, so everything that touches
// the database is imported after this.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ev-sharing-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");

let sharing: typeof import("./sharing");
let trips: typeof import("./trips");
let db: typeof import("./db").db;

const HOME = "Soni Sarovar Tower, MHB Colony, Borivali, Mumbai, Maharashtra 400091, India";
const TEMPLE = "Shyam Kunj 12, Mandir Road, Khatoo, Rajasthan, India";
const origin = { lat: 19.2341602, lng: 72.8389009, label: HOME };
const destination = { lat: 20.2343715, lng: 72.8389009, label: TEMPLE };

const placed = (lat: number): PlacedCharger => ({
  charger: {
    id: "c1",
    source: "google",
    name: "Tata Power",
    lat,
    lng: 72.84,
    connectors: [],
    reviews: [{ text: "raw review" }],
  },
  score: { score: 80, reasons: ["Recent reviews"] },
  km: 55,
  profileIndex: 1,
  offRouteKm: 0,
  detourKm: 0,
  detourMin: 0,
});
const pause = (lat: number, km: number): TripEvent => ({
  type: "break",
  at: "2026-12-05T07:00",
  minutes: 15,
  km,
  lat,
  lng: 72.8389,
  reason: "Stretch",
  place: "Cafe by the gate",
});

function planned(): PlannedTrip {
  const leg = { eventIndex: 1, fromKm: 0, toKm: 55, startAt: "", endAt: "", arriveSoc: 40, pace: "steady" as const };
  const option = {
    plan: {
      feasible: true,
      route: { id: "r0", label: "via NH48", distanceKm: 111 },
      events: [
        { type: "depart", at: "2026-12-05T06:00", soc: 100, label: HOME },
        pause(19.24, 1),
        pause(19.6, 40),
        {
          type: "charge",
          placed: placed(19.73),
          arriveAt: "",
          departAt: "",
          socIn: 40,
          socOut: 80,
          kwh: 30,
          chargeMin: 20,
          dwellMin: 26,
          backups: [{ placed: placed(19.8), extraKm: 5, arrivalSoc: 30 }],
          notes: [],
        },
        { type: "arrive", at: "2026-12-05T09:00", soc: 50, label: TEMPLE },
      ],
      summary: {},
      warnings: [],
      relaxed: [],
      candidatesConsidered: 3,
    },
    // About one point per kilometre, due north.
    line: Array.from({ length: 112 }, (_, i) => [19.2341602 + i * 0.009, 72.8389009]),
    climbM: 0,
    descentM: 0,
    sources: [{ source: "ocm", count: 0, note: "https://api.example/?key=secret failed" }],
    weather: null,
    advice: {
      legs: [
        {
          ...leg,
          from: "Soni Sarovar Tower",
          to: "Tata Power",
          headline: "",
          notes: ["Tata Power has no backup charger within reach. Check it in the operator app before you leave Soni Sarovar Tower."],
        },
        { ...leg, from: "Tata Power", to: "Shyam Kunj 12", headline: "", notes: [] },
      ],
      speedTable: [],
      technique: [],
      traffic: [],
    },
  } as unknown as RoutePlan;
  return {
    id: 7,
    title: "Soni Sarovar Tower to Shyam Kunj 12",
    request: {
      origin,
      destination,
      via: [
        { lat: 19.235, lng: 72.839, label: "Soni Sarovar Gate, Borivali, Mumbai" },
        { lat: 19.7, lng: 72.8, label: "Dahanu Beach, Dahanu" },
      ],
      departAt: "2026-12-05T06:00",
      garageId: 1,
      brief: { ...DEFAULT_BRIEF, party: { adults: 1, kids: 3, seniors: 0, luggage: "light" } },
      overrides: { startSoc: 90 },
    },
    result: {
      options: [option],
      settings: { ...DEFAULT_SETTINGS, calibration: 1.23 },
      temperatureSource: "manual",
    },
    because: ["Balanced pace"],
    createdAt: "2026-12-01 10:00:00",
    shareToken: "",
  };
}

describe("areaName", () => {
  it.each([
    [HOME, "Borivali, Mumbai"],
    [TEMPLE, "Khatoo"],
    ["Infinity Mall, New Link Road, Mumbai, Maharashtra, India", "Mumbai"],
    ["Flat 4, Sai Krupa, Mumbai, Maharashtra", "Mumbai"],
    ["Jaipur, Rajasthan, India", "Rajasthan"],
    ["Rohini, Delhi, India", "Delhi"],
    ["Pune", "Pune"],
    ["19.23416, 72.83890", "Area"],
    ["My House, India", "Area"],
    ["A-402 Sarovar", "Area"],
    ["", "Area"],
  ])("%s", (label, expected) => expect(areaName(label, "Area")).toBe(expected));
});

describe("sanitiseTrip", () => {
  it("leaves no trace of either exact end", () => {
    const input = planned();
    const copy = structuredClone(input);
    const out = sanitiseTrip(input, true);
    expect(input).toEqual(copy);
    const json = JSON.stringify(out);
    for (const secret of ["Soni Sarovar", "MHB Colony", "Shyam Kunj", "Mandir Road", "19.2341602", "20.2343715"])
      expect(json).not.toContain(secret);
    expect(out.title).toBe("Borivali, Mumbai to Khatoo");
    expect(out.request.origin).toEqual({ lat: 19.23, lng: 72.84, label: "Borivali, Mumbai" });
    expect(out.request.via.map((v) => v.label)).toEqual(["Mumbai", "Dahanu Beach, Dahanu"]);
    const { line, plan, advice } = out.result.options[0];
    const first = { lat: line[0][0], lng: line[0][1] };
    const last = { lat: line.at(-1)![0], lng: line.at(-1)![1] };
    for (const km of [haversineKm(origin, first), haversineKm(destination, last)]) {
      expect(km).toBeGreaterThanOrEqual(2);
      expect(km).toBeLessThan(3.5);
    }
    const breaks = plan.events.filter((e) => e.type === "break");
    expect(breaks[0]).toMatchObject({ lat: first.lat, lng: first.lng, place: undefined });
    expect(breaks[1]).toMatchObject({ lat: 19.6, place: "Cafe by the gate" });
    expect(advice!.legs[0].notes[0]).toContain("before you leave Borivali, Mumbai.");
  });

  it("strips private details even when the ends are shown", () => {
    const out = sanitiseTrip(planned(), false);
    expect(out.title).toBe("Soni Sarovar Tower to Shyam Kunj 12");
    expect(out.request.origin).toEqual(origin);
    expect(out.result.options[0].line).toHaveLength(112);
    expect(out).toMatchObject({ id: 0, request: { garageId: 0, overrides: {}, brief: { party: DEFAULT_BRIEF.party } } });
    expect(out.result.settings.calibration).toBe(1);
    expect(JSON.stringify(out)).not.toMatch(/raw review|key=secret/);
  });

  it("never gives away a stop at a private charger", () => {
    const label = "Joshi Wada, Station Lane, Dahanu, Maharashtra, India";
    const spot = { lat: 19.7034567, lng: 72.8389123 };
    for (const hideEnds of [true, false]) {
      const t = planned();
      t.request.via.push({ ...spot, label, charger: { kw: 7.2 }, stayMin: 60 });
      t.request.via.push({ lat: 19.8, lng: 72.8, label: "Fort, Palghar", stayMin: 60 });
      const option = t.result.options[0];
      const own = structuredClone(placed(spot.lat));
      Object.assign(own.charger, { source: "home", name: label, address: label, ...spot });
      own.score = { score: 100, kw: 7.2, reasons: [] };
      const stop = option.plan.events[3] as Extract<TripEvent, { type: "charge" }>;
      option.plan.events.splice(4, 0, { ...stop, own: true, placed: own, backups: [] });
      option.advice!.legs[1] = {
        ...option.advice!.legs[1],
        from: "Joshi Wada",
        notes: ["X has no backup charger within reach. Check it in the operator app before you leave Joshi Wada."],
      };
      const out = sanitiseTrip(t, hideEnds);
      expect(JSON.stringify(out)).not.toMatch(/Joshi|Station Lane|19\.70345|72\.83891/);
      expect(out.request.via[2]).toEqual({ lat: 19.7, lng: 72.84, label: "Dahanu", charger: { kw: 7.2 }, stayMin: 60 });
      expect(out.request.via[3].label).toBe("Fort, Palghar");
      const e = out.result.options[0].plan.events[4] as typeof stop;
      expect(e.placed.charger).toMatchObject({ name: "Dahanu", lat: 19.7, lng: 72.84, address: undefined });
      for (const [lat, lng] of out.result.options[0].line)
        expect(haversineKm(spot, { lat, lng })).toBeGreaterThanOrEqual(2);
    }
  });

  it("does not publish the nickname of a private charger", () => {
    const t = planned();
    t.request.via = [{ lat: 19.7, lng: 72.8, label: "Nani's house", charger: { kw: 3 }, overnight: true }];
    expect(sanitiseTrip(t, false).request.via[0]).toMatchObject({ label: "Private charger", overnight: true });
  });

  it("keeps a drawable line when the trip is too short to trim", () => {
    const t = planned();
    t.request.destination = { ...destination, lat: 19.2521602 };
    t.result.options[0].line = t.result.options[0].line.slice(0, 3);
    expect(sanitiseTrip(t, true).result.options[0].line).toEqual([
      [19.23, 72.84],
      [19.25, 72.84],
    ]);
  });
});

describe("sharing", () => {
  let owner: number;
  let guest: number;

  const addUser = (name: string) =>
    Number(
      db()
        .prepare("INSERT INTO users (email, name, password_hash) VALUES (?, ?, 'x')")
        .run(`${name.replace(" ", ".")}@example.com`, name).lastInsertRowid,
    );
  const addTrip = (userId = owner) => {
    const t = planned();
    const summary = { departAt: "", feasible: true, distanceKm: 111, totalMin: 180, chargeStops: 1, arriveAt: "" };
    return Number(
      db()
        .prepare("INSERT INTO trips (user_id, title, request_json, result_json, summary_json) VALUES (?, ?, ?, ?, ?)")
        .run(userId, t.title, JSON.stringify(t.request), JSON.stringify({ result: t.result, because: t.because }), JSON.stringify(summary))
        .lastInsertRowid,
    );
  };
  const share = (visibility: "link" | "public" = "public", hideEnds = true) => {
    const id = addTrip();
    return { id, token: sharing.setSharing(owner, id, { visibility, hideEnds }).token };
  };

  beforeAll(async () => {
    // Start from the table as it was before sharing, to cover the upgrade.
    const old = new Database(process.env.DATABASE_PATH!);
    old.exec(`CREATE TABLE trips (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL,
      request_json TEXT NOT NULL, result_json TEXT NOT NULL, summary_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
      INSERT INTO trips (user_id, title, request_json, result_json, summary_json) VALUES (999, 'Old', '{}', '{}', '{}');`);
    old.close();
    ({ db } = await import("./db"));
    sharing = await import("./sharing");
    trips = await import("./trips");
  });
  beforeEach(() => {
    db().exec("DELETE FROM trips WHERE user_id <> 999; DELETE FROM users;");
    owner = addUser("Asha Rao");
    guest = addUser("Vikram Shah");
  });
  afterAll(() => {
    db().close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("upgrades an older database and keeps its trips private", () => {
    expect(db().prepare("SELECT title, visibility, hide_ends, share_token FROM trips WHERE user_id = 999").get()).toEqual({
      title: "Old",
      visibility: "private",
      hide_ends: 1,
      share_token: null,
    });
  });

  it("applies the access rules for each visibility", () => {
    const id = addTrip();
    const before = sharing.getShareState(owner, id)!;
    expect(before).toEqual({ token: expect.any(String), visibility: "private", hideEnds: true });
    expect(sharing.getSharedTrip(before.token, guest)).toBeNull();
    const { token } = sharing.setSharing(owner, id, { visibility: "link", hideEnds: true });
    expect(token).toBe(before.token);
    expect(Buffer.from(token, "base64url").length).toBeGreaterThanOrEqual(16);
    expect(sharing.getSharedTrip(token, null)).toMatchObject({ isOwner: false, ownerName: "Asha", trip: { id: 0 } });
    expect(sharing.getSharedTrip(token, owner)).toMatchObject({ isOwner: true, trip: { id } });
    expect(sharing.listPublicTrips({ sort: "recent" })).toHaveLength(0);

    expect(sharing.setSharing(owner, id, { visibility: "public", hideEnds: true }).token).toBe(token);
    expect(sharing.listPublicTrips({ sort: "recent" })).toHaveLength(1);
    expect(JSON.stringify(sharing.getSharedTrip(token, guest))).not.toMatch(/example\.com|Rao|Soni Sarovar/);

    sharing.setSharing(owner, id, { visibility: "private", hideEnds: true });
    expect(sharing.getSharedTrip(token, null)).toBeNull();
    expect(sharing.getSharedTrip(token, guest)).toBeNull();
    expect(sharing.getSharedTrip(token, owner)?.visibility).toBe("private");
    expect(() => sharing.rateTrip(token, guest, 5)).toThrow("no longer shared");
    expect(() => sharing.addComment(token, guest, { kind: "comment", body: "Hello" })).toThrow("no longer shared");
    expect(sharing.getSharedTrip("unknown", owner)).toBeNull();
  });

  it("lets only the owner change sharing", () => {
    const id = addTrip();
    expect(sharing.getShareState(guest, id)).toBeNull();
    expect(() => sharing.setSharing(guest, id, { visibility: "public", hideEnds: false })).toThrow("Only the person");
    expect(() => sharing.setSharing(owner, id, { visibility: "everyone" as "public", hideEnds: true })).toThrow();
  });

  it("replaces a rating and refuses the owner's", () => {
    const { token } = share();
    sharing.rateTrip(token, guest, 2);
    expect(sharing.rateTrip(token, guest, 4)).toEqual({ average: 4, count: 1, mine: 4 });
    expect(sharing.getSharedTrip(token, null)?.rating).toEqual({ average: 4, count: 1, mine: null });
    expect(() => sharing.rateTrip(token, owner, 5)).toThrow("your own plan");
    for (const bad of [0, 6, 3.5, NaN]) expect(() => sharing.rateTrip(token, guest, bad)).toThrow("1 to 5");
  });

  it("checks comments and limits how many can be posted", () => {
    const { token } = share("link");
    const add = (over: object) => sharing.addComment(token, guest, { kind: "hotel", body: "Stay here", ...over });
    expect(add({ body: "  Stay here  ", stopLabel: " Vapi " })).toMatchObject({
      kind: "hotel",
      body: "Stay here",
      stopLabel: "Vapi",
      author: "Vikram",
      canDelete: true,
    });
    for (const bad of [{ body: " a " }, { body: "x".repeat(1001) }, { kind: "toString" }, { stopLabel: "x".repeat(121) }])
      expect(() => add(bad)).toThrow();
    for (let i = 0; i < 19; i++) add({});
    expect(() => add({})).toThrow("last hour");
    db().exec("UPDATE trip_comments SET created_at = datetime('now', '-2 hours')");
    expect(add({}).createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  });

  it("lets the author or the trip's owner delete a comment", () => {
    const { id, token } = share();
    const other = addUser("Meera");
    const a = sharing.addComment(token, guest, { kind: "comment", body: "One" });
    const b = sharing.addComment(token, guest, { kind: "comment", body: "Two" });
    const flags = (viewer: number | null) => sharing.getSharedTrip(token, viewer)!.comments.map((c) => c.canDelete);
    expect([flags(null), flags(other), flags(owner)]).toEqual([[false, false], [false, false], [true, true]]);
    expect(() => sharing.deleteComment(other, a.id)).toThrow("your own comments");
    sharing.deleteComment(guest, a.id);
    expect(sharing.tripShareSummaries(owner)[id]).toEqual({ visibility: "public", token, commentCount: 1 });
    sharing.deleteComment(owner, b.id);
    expect(() => sharing.deleteComment(owner, b.id)).toThrow("already been removed");
  });

  it("ranks many good ratings above one perfect one", () => {
    const many = share().token;
    const single = share().token;
    const unrated = share().token;
    sharing.rateTrip(single, guest, 5);
    for (let i = 0; i < 40; i++) sharing.rateTrip(many, addUser(`Rater ${i}`), i % 5 < 3 ? 5 : 4);
    const popular = sharing.listPublicTrips({ sort: "popular" });
    expect(popular.map((t) => t.token)).toEqual([many, single, unrated]);
    expect(popular[0]).toMatchObject({ ratingAverage: 4.6, ratingCount: 40, distanceKm: 111 });
    expect(sharing.listPublicTrips({ sort: "recent" }).map((t) => t.token)).toEqual([unrated, single, many]);
    sharing.addComment(unrated, owner, { kind: "comment", body: "Bump" });
    expect(sharing.listPublicTrips({ sort: "popular", limit: 2 }).map((t) => t.token)).toEqual([many, single]);
  });

  it("searches the title people see, not the hidden one", () => {
    share();
    expect(sharing.listPublicTrips({ sort: "recent", query: "BORIVALI" })).toHaveLength(1);
    expect(sharing.listPublicTrips({ sort: "recent", query: "soni sarovar" })).toHaveLength(0);
  });

  it("prunes private trips past 50 but never shared ones", () => {
    const { id, token } = share("link");
    const oldest = addTrip();
    for (let i = 0; i < 50; i++) addTrip();
    trips.pruneTrips(owner);
    const kept = trips.listTrips(owner).map((t) => t.id);
    expect(kept).toHaveLength(51);
    expect(kept).toContain(id);
    expect(kept).not.toContain(oldest);
    sharing.rateTrip(token, guest, 5);
    sharing.addComment(token, guest, { kind: "comment", body: "Nice" });
    trips.deleteTrip(owner, id);
    for (const table of ["trip_ratings", "trip_comments"])
      expect(db().prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  });

  it("gives an older trip a token when its owner looks, without opening it up", () => {
    const a = addTrip();
    const b = addTrip();
    const summaries = sharing.tripShareSummaries(owner);
    expect(summaries[a]).toMatchObject({ visibility: "private", token: expect.any(String) });
    expect(summaries[b].token).not.toBe(summaries[a].token);
    expect(trips.getTrip(owner, a)!.shareToken).toBe(summaries[a].token);
    expect(sharing.getSharedTrip(summaries[a].token, null)).toBeNull();
    expect(sharing.getSharedTrip(summaries[a].token, guest)).toBeNull();
  });

  it("prunes link-only trips that were never sent, and keeps sent ones", () => {
    const addLinkTrip = () => {
      const id = addTrip();
      db().prepare("UPDATE trips SET visibility = 'link' WHERE id = ?").run(id);
      return id;
    };
    const sent = addLinkTrip();
    trips.markLinkShared(owner, sent);
    const discussed = addLinkTrip();
    sharing.addComment(sharing.getShareState(owner, discussed)!.token, guest, { kind: "comment", body: "Nice" });
    const unsent = addLinkTrip();
    for (let i = 0; i < 50; i++) addLinkTrip();
    trips.pruneTrips(owner);
    const kept = trips.listTrips(owner).map((t) => t.id);
    expect(kept).toHaveLength(52);
    expect(kept).toEqual(expect.arrayContaining([sent, discussed]));
    expect(kept).not.toContain(unsent);
  });

  it("never puts a phone number in what others see", () => {
    db().exec("UPDATE users SET phone = '+919876543210'");
    const { token } = share();
    sharing.addComment(token, guest, { kind: "comment", body: "Hello" });
    for (const seen of [
      sharing.getSharedTrip(token, null),
      sharing.getSharedTrip(token, guest),
      sharing.listPublicTrips({ sort: "recent" }),
    ])
      expect(JSON.stringify(seen)).not.toMatch(/9876543210|phone/);
  });

  it("only returns to shared trip pages after sign-in", () => {
    expect(sharing.sharedReturnPath("/t/abc_D-1")).toBe("/t/abc_D-1");
    for (const bad of ["//evil.com", "/t/../garage", "/t/", "/t/a?x=1", "/t/a\n", "https://evil.com/t/a", "/trips", null])
      expect(sharing.sharedReturnPath(bad)).toBeNull();
  });
});
