# Charge Yatra

Plans long EV drives in India around chargers you can count on. Sign in, add
your car, enter a trip, and get an hour-by-hour itinerary: where to charge,
from what level to what level, for how long, where to eat and rest, where to
halt for the night, and which backup charger you can still reach if a stop
lets you down.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000, create an account, add a car, plan a trip.
`npx tsx scripts/seed-dev.ts` creates a ready-made local account instead.

```bash
npm test          # planning engine tests
npx tsx scripts/plan.ts "19.2342,72.8389" "27.3644,75.4032" --from Mumbai --to "Khatu Shyam"
```

## How a plan is made

1. **Route.** OSRM returns the fastest route and alternatives, with a speed
   for every segment. Add places to pass through to pin a particular highway.
2. **Energy.** `src/lib/planner/energy.ts` models drag, rolling resistance,
   drivetrain losses, climate control and electrical loads, then adds climbing
   from elevation data. Inputs: your highway speed, people and luggage,
   temperature (from the forecast when the date allows), and traffic. Each
   car's parameters are tuned to published real-world range tests; giving your
   own observed range in the garage re-tunes them to you.
3. **Chargers.** Every charger near the route gets a dependability score out
   of 100 (`scoring.ts`): recent reviews count most (a review loses half its
   weight every 120 days, and recent "not working" reports are penalised
   hard), then overall rating, power, number of plugs, network and food.
4. **Stops.** `plan.ts` finds the chain of chargers that minimises total time
   plus risk, subject to your battery rules: reach every charger with a buffer
   (30% by default), normally charge to 80%, and prefer stops that have a
   reachable backup. If no chain satisfies the rules it loosens them one at a
   time and says which.
5. **People.** The itinerary then adds a break after each long stretch at the
   wheel, lines meals up with charging stops (and keeps charging while you
   eat), and halts for the night when the day runs out.

## Charger data

| Source | Needs | Gives |
| --- | --- | --- |
| Google Places | `GOOGLE_MAPS_API_KEY` | Ratings, dated reviews, plugs, power. The one to use in production. |
| Saved lists | files in `data/chargers/*.json` | Whatever you put in them. See below. |
| Open Charge Map | `OPENCHARGEMAP_API_KEY` | Community data with dated comments. Patchy in India. |
| OpenStreetMap | nothing | Locations and sometimes power. Sparse, no reviews, and the public servers are often slow. |

`scripts/import-rows.mjs` and `scripts/add-reviews.mjs` turn hand-collected
rows into a saved list. Saved lists are git-ignored: they are personal
snapshots that go stale, not something to ship.

## What is not here yet

- The Google Places provider is written against the documented API but has
  not been run with a real key.
- Driving times come from a traffic model, not live traffic, and currently
  run about 10% shorter than Google Maps for the same road.
- Only the Mahindra XEV 9S entry has been checked against published tests.
  Treat the other cars' mass and drag figures as placeholders.
- Accounts are email and password in a local SQLite file: no email
  verification or password reset.
- Wind, rain and battery ageing are not modelled; the side of the highway a
  charger sits on is not known.
