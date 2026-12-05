# Travel Helpers

A fleet of travel agents you talk to in Discord. A concierge answers, and specialist agents do research and watch for things on a schedule. Built on [Mastra](https://mastra.ai) and deployed on Mastra platform.

How it works is in [`docs/architecture/agent-fleet.html`](docs/architecture/agent-fleet.html).

## What it does

- **Concierge**: the agent you talk to. Answers quick questions with its tools: country basics, exchange rates, German Foreign Office advice, public holidays, typical weather, sunrise and sunset, web search.
- **Specialists**: flights, destination research, transport, accommodation, food, budget, entry requirements and safety, and light and the outdoors. The concierge asks only the ones a question needs and passes on the answer a few minutes later.
- **Day plans**: places are researched, merged and ranked, an itinerary agent writes the plan, and code measures the ways between stops (public transport from real timetables) and checks times, walking, opening hours and bookings before you see it. A stop whose hours nobody could confirm is marked as such. A plan you agree to is saved to the trip as it was checked.
- **Watches**: an event scout and a deal watch search the web for a trip when a traveler asks for it; a weather and a hazard watch are rules in code that ask no model when nothing changed. What is new is posted into the trip's forum post.
- **Lookups**: places and how well known they are, travel times, public transport timetables, opening hours, the forecast, air and sea, natural hazards, travel guides, country facts and exchange rates come from free services, not from the model. When the map or the routing service is out of quota or down, a second keyless source answers.
- **Airports**: the list of airports with scheduled flights is kept in this repository (`src/lib/travel/data/airports.json`), reduced from [OurAirports](https://ourairports.com/data/) (public domain), list of 2026-12-04. `node scripts/build-airports.mjs` refreshes it.
- **Flights** come from Kiwi.com's public flight search (`search_flights`), no key: prices as seen at that moment, with a booking link.
- **Optional keys**: ratings from Google Places (`GOOGLE_MAPS_API_KEY`), places and routes in South Korea from Kakao Map (`KAKAO_REST_API_KEY`) and events from Ticketmaster (`TICKETMASTER_API_KEY`) answer only when their key is in `.env`; without one the agents search the web instead. `TRAVEL_CONTACT` is sent to the volunteer-run timetable service so it can reach you.
- **Knowledge**: what the fleet remembers. Trip facts are visible only to runs for that trip, and each person has a private area. Specialists keep what stays true about a place on the place's page, with source and date.

The tools behind this, and who holds them (every agent's full list is in the architecture report):

| Tool             | What it answers                                                            | Held by                                                                      |
| ---------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `plan_trip`      | a researched, checked day plan                                             | concierge                                                                    |
| `save_plan`      | saves a checked plan to the trip, as checked                               | concierge                                                                    |
| `watch_trip`     | starts, lists and stops a trip's watches                                   | concierge                                                                    |
| `ask_agent`      | asks a specialist                                                          | concierge                                                                    |
| `solar_times`    | sunrise, sunset, golden and blue hour, the sun's bearing                   | concierge, itinerary, destination-research, photography                      |
| `find_places`    | places near a spot, nearest or best known first                            | itinerary, destination-research, transport, accommodation, food, photography |
| `place_details`  | Google rating, number of ratings, hours (needs a key)                      | itinerary, destination-research, accommodation, food                         |
| `travel_times`   | walking, cycling and driving times between places                          | itinerary, transport, accommodation, photography                             |
| `search_transit` | public transport connections from timetables                               | itinerary, transport, accommodation                                          |
| `forecast`       | the next 16 days, each flagged for rain, storm, heat, cold, wind           | itinerary, destination-research, photography                                 |
| `conditions`     | air quality, sea state, elevation                                          | itinerary, destination-research, photography                                 |
| `hazards`        | earthquakes and disaster alerts nearby                                     | requirements                                                                 |
| `search_events`  | events from Ticketmaster (needs a key)                                     | event-scout, destination-research                                            |
| `find_airports`  | airports with scheduled flights near a place                               | flights, transport                                                           |
| `search_flights` | flights on given days from Kiwi.com: price, when it was read, booking link | flights, deal-watch                                                          |
| `add_up_costs`   | sums a trip's costs across currencies                                      | budget                                                                       |

Each forum post in Discord is one trip. Only people listed in `TRAVEL_ROSTER` are answered.

## Watches

Nothing is watched until a traveler asks the concierge in a trip's post. Each watch is one schedule for one trip and one kind: `event-scout`, `deal-watch`, `weather` or `hazards`. It runs at 07:00 Europe/Berlin, daily or on Mondays, and ends on the trip's last day.

- Each run of a scout is one web-searching agent run. A weather or hazard watch is a few free lookups and no model. Either adds a short concierge run when it found something. Ask the concierge to stop a watch, or pause it in Studio under Schedules.
- A finding is posted once. In two rare cases that fails: Discord takes a message but reports an error (the finding is posted again the next day), or a message is on its way when the server stops or Discord does not answer within 30 seconds (the finding is not posted again).

## Run it

```bash
pnpm install
cp .env.example .env   # set MASTRA_GATEWAY_API_KEY, TRAVELER_SIGNING_KEY, SUBSCRIPTION_SECRET_KEY and TRAVEL_ROSTER,
                       # and the free keys for the map: GEOAPIFY_API_KEY and ORS_API_KEY
pnpm dev               # Studio on http://localhost:4111
```

Agents run on a Claude Pro/Max subscription once someone signed the server in: `TRAVEL_API_URL=http://localhost:4111 node scripts/claude-login.mjs login` for `pnpm dev`, without the variable for the deployed server. Until then they answer from the Gateway model, billed per token.

Without the two Mastra platform variables the server starts with no Discord channel, and you talk to the concierge in Studio.

## Discord

Discord runs through [Mastra Connect](https://mastra.ai/docs/mastra-platform/connect). The bot token is stored on the platform, not in this project.

1. Create an application and bot in the Discord Developer Portal and enable the Message Content intent.
2. Run `mastra connect add discord` and enter the bot token.
3. Deploy with `mastra deploy --env-file .env.production`.
4. In Studio, connect the Discord channel to the concierge and invite the bot to your server.

## Who can call it

Studio and every API route require a member of the Mastra organization that owns the project, locally and when deployed. Sign in to Studio, or send `Authorization: Bearer <token>` with a token from `mastra auth tokens create <name>`. Only `/health` is open. Discord's webhook route is not behind this sign-in because Discord signs its own requests.

## Testing in production

The checks to run by hand after a deploy are in [`docs/testing/e2e-test-plan.md`](docs/testing/e2e-test-plan.md).
