/**
 * Adds dated reviews to chargers in a data/chargers file.
 *
 *   node scripts/add-reviews.mjs <name> <reviews.txt> [YYYY-MM-DD "today"]
 *
 * reviews.txt holds one block per charger:
 *   @lat,lng
 *   5|2 weeks ago|Fast service
 *   1|8 months ago|Not working
 * Ages are relative to the day the reviews were read.
 */
import fs from "node:fs";

const [name, reviewsFile, today = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
const file = `data/chargers/${name}.json`;
const chargers = JSON.parse(fs.readFileSync(file, "utf8"));
const base = new Date(`${today}T12:00:00Z`).getTime();
const UNIT_DAYS = { hour: 1 / 24, day: 1, week: 7, month: 30.4, year: 365 };

function toIso(age) {
  const m = age.trim().match(/^(a|an|\d+)\s+(hour|day|week|month|year)s?\s+ago$/i);
  if (!m) return undefined;
  const n = /^an?$/i.test(m[1]) ? 1 : Number(m[1]);
  return new Date(base - n * UNIT_DAYS[m[2].toLowerCase()] * 864e5).toISOString();
}
// Owner replies sometimes get captured in place of an empty review.
const OWNER_REPLY = /^(hi\s|thank you for|that made our day)/i;

let target = null;
let touched = 0;
for (const raw of fs.readFileSync(reviewsFile, "utf8").split("\n")) {
  const line = raw.trim();
  if (!line) continue;
  if (line.startsWith("@")) {
    const [lat, lng] = line.slice(1).split(",").map(Number);
    target = chargers.find((c) => Math.abs(c.lat - lat) < 0.0006 && Math.abs(c.lng - lng) < 0.0006);
    if (!target) console.warn(`no charger at ${line}`);
    else {
      target.reviews = (target.reviews ?? []).filter((r) => !r.time);
      touched++;
    }
    continue;
  }
  if (!target) continue;
  const [rating, age, ...rest] = line.split("|");
  const text = rest.join("|").trim();
  target.reviews.push({
    rating: Number(rating) || undefined,
    time: toIso(age),
    text: text && !OWNER_REPLY.test(text) ? text : undefined,
  });
}
fs.writeFileSync(file, JSON.stringify(chargers, null, 1));
console.log(`updated ${touched} chargers in ${file}`);
