import type { Charger, ChargerScore, ConnectorType } from "./types";

/** A review loses half its weight every this many days. */
const REVIEW_HALF_LIFE_DAYS = 120;

/**
 * Starting assumptions about networks on Indian highways, in score points.
 * Deliberately small: recent reviews of the actual site outweigh them.
 */
const OPERATOR_PRIOR: [RegExp, number, string][] = [
  [/jio[\s-]?bp/i, 4, "Jio-bp"],
  [/charge\s?zone/i, 4, "ChargeZone"],
  [/zeon/i, 4, "Zeon"],
  [/statiq/i, 3, "Statiq"],
  [/shell/i, 4, "Shell Recharge"],
  [/tata\s?power|ez\s?charge/i, 2, "Tata Power"],
  [/glida|fortum/i, 3, "GLIDA"],
  [/ather|ultraviolette|ola\b/i, -30, "two-wheeler network"],
  [/bpcl|bharat petroleum/i, -4, "BPCL"],
  [/hpcl|hp\s?e-?charge|hindustan petroleum/i, -4, "HPCL"],
  [/iocl|indian\s?oil/i, -4, "IndianOil"],
];

/**
 * Power to assume when a source names the network but not the power, which
 * is every Google result in India. Each figure is the lower quartile of what
 * that network's stations showed in a hand-collected list of 213 chargers on
 * NH 48 (December 2026), so it leans towards longer charging stops. The first
 * match wins: a "ChargeZone x TATA.ev MegaCharger" is a MegaCharger.
 */
const NETWORK_KW: [RegExp, number, string][] = [
  [/mega\s?charger/i, 120, "TATA.ev MegaCharger"],
  [/charge\s?jet/i, 120, "ChargeJet"],
  [/charge\s?zone/i, 60, "ChargeZone"],
  [/jio[\s-]?bp/i, 60, "Jio-bp"],
  [/glida|fortum/i, 60, "GLIDA"],
  [/xobolt/i, 60, "Xobolt"],
  [/eco\s?plug/i, 60, "EcoPlug"],
  [/statiq/i, 30, "Statiq"],
  [/adani/i, 30, "Adani"],
  [/tata\s?power|ez\s?charge/i, 30, "Tata Power"],
  [/bpcl|bharat petroleum/i, 30, "BPCL"],
  [/hpcl|hp\s?e-?charge|hindustan petroleum/i, 30, "HPCL"],
];

/** The usual fast-charging power on a station's network, when we know the network. */
export function typicalNetworkKw(charger: Charger): { kw: number; label: string } | undefined {
  const identity = `${charger.operator ?? ""} ${charger.name}`;
  for (const [re, kw, label] of NETWORK_KW) if (re.test(identity)) return { kw, label };
  return undefined;
}

const BROKEN =
  /not working|non[\s-]?functional|out of (order|service)|doesn'?t work|does not work|didn'?t work|no power|offline|faulty|under maintenance|shut ?down|removed|permanently closed|not operational|dead|defunct/i;
const WORKING =
  /work(s|ed|ing)? (fine|well|great|perfectly)|charged (my|our|the)|fast charging|good speed|smooth|hassle[\s-]?free|no issues?/i;
const FOOD = /hotel|restaurant|dhaba|food|cafe|café|mall|plaza|court|resort|inn\b|mcdonald|kfc|starbucks|domino/i;

export function bestDcKw(
  charger: Charger,
  connector: ConnectorType,
): { kw?: number; stalls?: number; known: boolean } {
  const matching = charger.connectors.filter((c) => c.type === connector);
  if (matching.length === 0) {
    // No connector data at all is "unknown"; data without our plug is a miss.
    return { known: charger.connectors.length > 0 };
  }
  const kws = matching.map((c) => c.kw).filter((k): k is number => !!k);
  const stalls = matching.reduce((n, c) => n + (c.count ?? 0), 0);
  return {
    kw: kws.length ? Math.max(...kws) : undefined,
    stalls: stalls || undefined,
    known: true,
  };
}

const daysBetween = (a: Date, b: Date) => (a.getTime() - b.getTime()) / 864e5;

/**
 * Scores how safe a bet a charger is for a planned stop, 0-100.
 *
 * Inputs, in rough order of weight: recent review sentiment (recency
 * weighted), overall rating shrunk towards average when there are few
 * ratings, charging power, number of plugs, network, and amenities.
 */
export function scoreCharger(
  charger: Charger,
  connector: ConnectorType,
  now: Date = new Date(),
): ChargerScore {
  const reasons: [number, string][] = [];
  let score = 50;
  const add = (pts: number, why: string) => {
    score += pts;
    if (Math.abs(pts) >= 2) reasons.push([pts, why]);
  };

  const listed = bestDcKw(charger, connector);
  const { stalls, known } = listed;
  const missesPlug = known && listed.kw === undefined && charger.connectors.every((c) => c.type !== connector);
  // No power from the source: fall back on what the network usually installs.
  const typical = listed.kw === undefined && !missesPlug ? typicalNetworkKw(charger) : undefined;
  const kw = listed.kw ?? typical?.kw;
  if (typical)
    // About half the credit a listed figure earns: it is a guess about this site.
    add(typical.kw >= 100 ? 6 : typical.kw >= 60 ? 3 : -4, `About ${typical.kw} kW, typical for ${typical.label} (not listed)`);
  else if (!known) add(-8, "Connector details not listed");
  else if (missesPlug) add(-40, `No ${connector} plug listed`);
  else if (kw === undefined) add(-5, "Power not listed");
  else if (kw >= 150) add(14, `${kw} kW ultra-fast`);
  else if (kw >= 100) add(12, `${kw} kW fast`);
  else if (kw >= 60) add(9, `${kw} kW`);
  else if (kw >= 50) add(6, `${kw} kW`);
  else if (kw >= 30) add(-2, `Only ${kw} kW`);
  else add(-18, `Slow: ${kw} kW`);

  if (stalls !== undefined) {
    if (stalls >= 4) add(8, `${stalls} plugs, queues unlikely`);
    else if (stalls >= 2) add(4, `${stalls} plugs`);
    else add(-2, "Single plug, no fallback on site");
  }

  if (charger.rating !== undefined && charger.ratingCount) {
    const n = charger.ratingCount;
    const shrunk = (charger.rating * n + 3.8 * 4) / (n + 4);
    add(
      (shrunk - 3.8) * 14,
      `Rated ${charger.rating.toFixed(1)} by ${n} ${n === 1 ? "person" : "people"}`,
    );
  } else {
    add(-4, "No ratings yet");
  }

  let lastReviewDays: number | undefined;
  const dated = (charger.reviews ?? []).filter((r) => r.time);
  if (dated.length) {
    let wSum = 0;
    let sentiment = 0;
    let broken = 0;
    let working = 0;
    for (const r of dated) {
      const age = Math.max(0, daysBetween(now, new Date(r.time!)));
      lastReviewDays = Math.min(lastReviewDays ?? Infinity, age);
      const w = 0.5 ** (age / REVIEW_HALF_LIFE_DAYS);
      if (r.rating !== undefined) {
        wSum += w;
        sentiment += w * (r.rating - 3);
      }
      if (r.text && BROKEN.test(r.text) && (r.rating ?? 1) <= 3) broken += w;
      else if (r.text && WORKING.test(r.text) && (r.rating ?? 5) >= 4) working += w;
    }
    if (wSum > 0) {
      const confidence = Math.min(1, wSum / 1.5);
      const pts = (sentiment / wSum) * 6 * confidence;
      add(pts, pts >= 0 ? "Recent reviews are positive" : "Recent reviews are negative");
    }
    if (broken > 0.15) add(-Math.min(22, broken * 16), "Recent reports of it not working");
    if (working > 0.15) add(Math.min(8, working * 5), "Recently confirmed working");
    if (lastReviewDays !== undefined && lastReviewDays > 365)
      add(-5, "No review in over a year");
    if (lastReviewDays !== undefined) lastReviewDays = Math.round(lastReviewDays);
  } else {
    // Undated snippets still tell us something, at lower weight.
    const texts = (charger.reviews ?? []).map((r) => r.text ?? "").join(" ");
    if (BROKEN.test(texts)) add(-8, "A review mentions it not working");
    else if (WORKING.test(texts)) add(3, "A review confirms it working");
  }

  const identity = `${charger.operator ?? ""} ${charger.name}`;
  for (const [re, pts, label] of OPERATOR_PRIOR) {
    if (re.test(identity)) {
      add(pts, pts > 0 ? `${label} network` : pts < -10 ? `Looks like a ${label}` : `${label} network (mixed record)`);
      break;
    }
  }

  const place = `${charger.name} ${charger.address ?? ""} ${(charger.amenities ?? []).join(" ")}`;
  if (FOOD.test(place)) add(4, "Food on site or next door");
  if (charger.open24h) add(2, "Open 24 hours");
  if (charger.closed) add(-100, "Marked closed");

  reasons.sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]));
  return {
    score: Math.round(Math.min(100, Math.max(0, score))),
    kw,
    kwEstimated: typical ? true : undefined,
    stalls,
    reasons: reasons.map((r) => r[1]),
    lastReviewDays,
  };
}

export function hasFood(charger: Charger): boolean {
  return FOOD.test(
    `${charger.name} ${charger.address ?? ""} ${(charger.amenities ?? []).join(" ")}`,
  );
}
