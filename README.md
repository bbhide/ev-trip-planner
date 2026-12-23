# Charge Yatra

Plans long EV drives in India around chargers you can count on. It is built
for a phone first and opens out on a desktop: sign in, add your car, say where you are going, and get an
hour-by-hour itinerary with where to charge, from what level to what level,
for how long, where to eat and rest, where to halt for the night, and which
backup charger you can still reach if a stop lets you down.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000, create an account, add a car, plan a trip. On a
phone it is a single column with a tab bar; from 900 px wide the form or trip
details sit on the left and the map fills the rest. `npx tsx scripts/seed-dev.ts` creates a
ready-made local account instead. Copy `.env.example` to `.env.local` to add
keys; none are required.

```bash
npm test          # planner, trip brief and assistant tests
npx tsx scripts/plan.ts "19.2342,72.8389" "27.3644,75.4032" --from Mumbai --to "Khatu Shyam"
```

## Look

Black on white with grey-filled controls, set in Inter. Icons are the app's
own, drawn as solid shapes (`src/components/icons.tsx`). Yellow is kept for
the kilometre-stone brand mark and the itinerary; green, amber and red only
carry meaning (battery, caution, risk). All styling is in
`src/app/globals.css`.

## Three layers

| Layer | What it holds | Changes how |
| --- | --- | --- |
| Trip brief | Car, who is travelling, pace, purpose of the trip | You pick from fixed options; saved and reused |
| Planner | Route, energy use, chargers, stops, breaks | Pure calculation: same inputs, same plan |
| Assistant | Understanding of what you typed | A language model, used only to read and explain |

**Trip brief** (`src/lib/planner/brief.ts`). The reusable facts about a
journey. Fixed rules turn them into planner settings, and the app lists what
each one did ("With seniors on board: a 20 minute break every 2 hours"). A
relaxed trip with grandparents and a quick trip for two are different briefs,
not different code paths.

**Planner** (`src/lib/planner/`). Described below. It never calls a model.

**Assistant** (`src/lib/assistant.ts`). Optional. It reads free text such as
"Khatu Shyam on Saturday with my parents, no rush" and acts through three
tools: look up a place, change the brief, run the planner. It can re-plan to
hit an arrival deadline or pin a highway with pass-through points. It is told
to take every number from a tool result, and the app renders the itinerary
from the planner's output, not from the assistant's words. The model call runs
inside the app's own server (Anthropic Messages API with a tool loop), so
there is nothing extra to deploy; set `ANTHROPIC_API_KEY` to turn it on.

## How a plan is made

1. **Route.** OSRM returns the fastest route and alternatives, with a speed
   for every segment. Add places to pass through to pin a particular highway.
2. **Weather.** For the travel dates the app looks up hourly weather at points
   along the route (the forecast when the trip is within about twelve days,
   otherwise the same dates last year). Temperature is applied where and when
   the car is expected to be: the trip is planned once on a rough timetable,
   then again on the real one. The trip view shows the temperatures met and
   what they cost against a mild day.
3. **Energy.** `src/lib/planner/energy.ts` models drag, rolling resistance,
   drivetrain losses, climate control, cold-battery losses and electrical
   loads, then adds climbing from elevation data. Each car's parameters are
   tuned to published real-world range tests; giving your own observed range
   in the garage re-tunes them to you.
4. **Chargers.** Every charger near the route gets a dependability score out
   of 100 (`scoring.ts`): recent reviews count most (a review loses half its
   weight every 120 days, and recent "not working" reports are penalised
   hard), then overall rating, power, number of plugs, network and food.
5. **Stops.** `plan.ts` finds the chain of chargers that minimises total time
   plus risk, subject to your battery rules: reach every charger with a buffer
   (30% by default), normally charge to 80%, and prefer stops that have a
   reachable backup. If no chain satisfies the rules it loosens them one at a
   time and says which.
6. **People.** The itinerary then adds a break after each long stretch at the
   wheel, lines meals up with charging stops (and keeps charging while you
   eat), and halts for the night when the day runs out.
7. **Driving guidance.** `advice.ts` reads the finished plan and says, for each
   stretch between stops, whether to hold back, drive to plan or use the spare
   charge, with what ten km/h either way would do to the arrival level, plus
   notes on climbs, heat or cold and time of day. It also shows what speed
   costs in today's conditions. All of it is calculated; none is free-written.

## Everyday conveniences

- **Saved places.** Name the places you use often (Home, Work, Village house)
  under You. They appear first when choosing a start or destination, a new
  trip starts from Home, and the assistant knows them by name.
- **Return journey.** Every trip has a "Plan the return journey" button. It
  asks only when you leave and how much charge you set off with, then plans
  the same places in reverse with the same car and brief.
- **Your own chargers.** Mark a saved place, a pass-through stop or the
  destination as having a charger (3, 7.2 or 11 kW) and say how long you are
  stopping. The planner treats the stay as a charging opportunity and shows it
  as "Charge at <place>", with no grade or backups.
- **Car photos.** Garage shows the maker's picture of each model (linked from
  the maker's site, with credit). Upload a photo of your own car to replace it;
  uploads are kept beside the database in `car-photos/`.

## Sharing and Explore

- Every saved trip has its own link, `/t/<token>`. A trip is one of: only me,
  anyone with the link (the default for new trips), or listed in Explore.
- A shared plan hides the exact start and end unless the owner turns that off:
  the map line is trimmed and place names fall back to the town. Private stop
  names are shortened the same way. Travel dates, the car and the head count
  are shown; email and phone never are.
- Signed-in visitors can rate a plan from 1 to 5 and leave a comment or a
  typed suggestion: charging stop, hotel, add a stop, remove a stop.
- Explore lists public plans by popularity (a rating average that is not
  swayed by one or two votes) or by date, with search by place.
- The 50-trip history limit covers private trips and link trips whose link
  was never copied, rated or commented on. Shared trips are kept.

## Hosting

`deploy/` holds a systemd unit, an nginx site and `update.sh`, which installs
or updates the app on an Ubuntu server behind Cloudflare. The app listens on
127.0.0.1:3100 and keeps its database in `/var/lib/ev-trip-planner/`.

## Charger data

| Source | Needs | Gives |
| --- | --- | --- |
| Google Places | `GOOGLE_MAPS_API_KEY` | Chargers on any route, with ratings, opening hours and closed status. In India it returns no plug counts, power or review text; power is read from the station name when it is there. The one to use in production. |
| Saved lists | files in `data/chargers/*.json` | Whatever you put in them. See below. |
| Open Charge Map | `OPENCHARGEMAP_API_KEY` | Community data with dated comments. Patchy in India. |
| OpenStreetMap | nothing | Locations and sometimes power. Sparse, no reviews, and the public servers are often slow. |

`scripts/import-rows.mjs` and `scripts/add-reviews.mjs` turn hand-collected
rows into a saved list. Saved lists are git-ignored: they are personal
snapshots that go stale, not something to ship.

## What is not here yet

- The assistant has only been exercised against a scripted stand-in for the
  model (`src/lib/assistant.test.ts`), not a live API key.
- Google Places gives no power, plug count or review text for chargers in
  India. When the network is one we know, the planner assumes that network's
  usual power (a cautious figure taken from a hand-collected list) and labels
  it "About 60 kW"; other stations show "Not listed" and are timed at 30 kW.
  Saved lists still supply real figures where the two overlap.
- Driving times come from a traffic model, not live traffic, and currently
  run about 10% shorter than Google Maps for the same road.
- Only the Mahindra XEV 9S entry has been checked against published tests.
  Treat the other cars' mass and drag figures as placeholders.
- Accounts are email, mobile number and password in a local SQLite file: no
  email or SMS verification and no password reset.
- Maker car pictures are loaded from the makers' own sites. They are the
  makers' copyright and the links can break when a maker reorganises its site.
- Ratings and comments have no moderation or reporting tools yet.
- Wind, rain and battery ageing are not in the energy numbers (rain, fog and
  strong wind in the forecast are flagged as cautions); the side of the
  highway a charger sits on is not known.
- Traffic guidance is general knowledge about Indian highways, not live
  traffic.
