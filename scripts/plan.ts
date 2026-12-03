/**
 * Plans a trip from the command line and prints the itinerary.
 *
 *   npx tsx scripts/plan.ts "19.2341602,72.8389009" "27.3643715,75.4031624" \
 *     [--via "lat,lng;lat,lng"] [--depart 2026-12-05T06:00] [--cruise 100] [--vehicle id] [--json]
 */
import { getVehicle } from "../src/lib/vehicles/catalog";

// The planner caches charger lookups in SQLite. Keep that cache in a file of
// its own so this script never opens the app's database while the app runs.
process.env.DATABASE_PATH ??= "data/cli-cache.db";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const point = (s: string, label: string) => {
  const [lat, lng] = s.split(",").map(Number);
  return { lat, lng, label };
};
const hm = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;
const t = (iso: string) => iso.slice(5).replace("T", " ");

async function main() {
  const vehicle = getVehicle(flag("vehicle") ?? "mahindra-xev9s-79")!;
  const { planRoutes } = await import("../src/lib/service");
  const res = await planRoutes({
    origin: point(args[0], flag("from") ?? "Origin"),
    destination: point(args[1], flag("to") ?? "Destination"),
    via: flag("via")?.split(";").map((s) => point(s, "via")),
    vehicle,
    settings: {
      departAt: flag("depart") ?? "2026-12-05T06:00",
      cruiseKmh: Number(flag("cruise") ?? 100),
      ...(flag("temp") ? { ambientC: Number(flag("temp")) } : {}),
      passengers: Number(flag("pax") ?? 2),
    },
    // Without --temp, look up the weather for the travel dates.
    autoTemperature: !flag("temp"),
  });
  if (args.includes("--json")) {
    console.log(JSON.stringify(res.options.map((o) => o.plan), null, 1));
    return;
  }
  for (const o of res.options) {
    const { plan } = o;
    const s = plan.summary;
    console.log(`\n=== ${plan.route.label}: ${Math.round(s.distanceKm)} km, climb ${o.climbM} m ===`);
    console.log("sources:", o.sources.map((r) => `${r.source}=${r.count}${r.note ? ` (${r.note})` : ""}`).join("; "));
    console.log(`candidates ${plan.candidatesConsidered}, feasible ${plan.feasible}, relaxed: ${plan.relaxed.join("; ") || "none"}`);
    if (!plan.feasible) {
      console.log(plan.warnings.join("\n"));
      continue;
    }
    console.log(
      `drive ${hm(s.driveMin)}, charge ${hm(s.chargeMin)}, breaks ${hm(s.breakMin)}, total ${hm(s.totalMin)}; ` +
        `${s.chargeStops} stops; ${Math.round(s.avgWhPerKm)} Wh/km; range ${Math.round(s.rangeKm)} km; arrive ${t(s.arriveAt)} at ${Math.round(s.arrivalSoc)}%`,
    );
    for (const e of plan.events) {
      if (e.type === "depart") console.log(`${t(e.at)}  DEPART ${e.label} at ${e.soc}%`);
      if (e.type === "drive")
        console.log(`${t(e.startAt)}  drive ${Math.round(e.distanceKm)} km, ${hm(e.driveMin)}, ${Math.round(e.socStart)}% -> ${Math.round(e.socEnd)}% (${Math.round(e.whPerKm)} Wh/km)`);
      if (e.type === "break") console.log(`${t(e.at)}  BREAK ${e.minutes} min at km ${Math.round(e.km)}: ${e.reason}${e.place ? ` @ ${e.place}` : ""}`);
      if (e.type === "charge") {
        const c = e.placed;
        console.log(
          `${t(e.arriveAt)}  CHARGE km ${Math.round(c.km)} ${c.charger.name} [${c.score.kw ?? "?"} kW, score ${c.score.score}, ${c.offRouteKm.toFixed(1)} km off] ` +
            `${Math.round(e.socIn)}% -> ${Math.round(e.socOut)}%, ${Math.round(e.chargeMin)} min charge, stay ${hm(e.dwellMin)}${e.meal ? `, ${e.meal}` : ""}${e.overnight ? ", NIGHT HALT" : ""}`,
        );
        console.log(`             why: ${c.score.reasons.slice(0, 4).join("; ")}`);
        for (const b of e.backups)
          console.log(`             backup: ${b.placed.charger.name} [${b.placed.score.kw ?? "?"} kW, score ${b.placed.score.score}] +${Math.round(b.extraKm)} km, arrive ${Math.round(b.arrivalSoc)}%`);
        for (const n of e.notes) console.log(`             note: ${n}`);
      }
      if (e.type === "arrive") console.log(`${t(e.at)}  ARRIVE ${e.label} at ${Math.round(e.soc)}%`);
    }
    if (plan.warnings.length) console.log("warnings:\n - " + plan.warnings.join("\n - "));
    if (o.weather) {
      const w = o.weather;
      console.log(
        `weather (${w.source}): ${w.minC} to ${w.maxC} C; ${w.impactPct}% energy vs a mild day (${w.impactKm} km of range); ` +
          w.points.map((p) => `km ${p.km} ${t(p.at)} ${p.tempC}C`).join(", "),
      );
      for (const n of w.notes) console.log(` - ${n}`);
    }
    for (const leg of o.advice?.legs ?? []) {
      console.log(`[${leg.pace}] ${leg.from} -> ${leg.to}: ${leg.headline}`);
      for (const n of leg.notes) console.log(`     ${n}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
