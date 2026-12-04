# Travel Helpers

A fleet of travel agents you talk to in Discord. A concierge answers, and specialist agents do research and watch for things on a schedule. Built on [Mastra](https://mastra.ai) and deployed on Mastra platform.

How it works is in [`docs/architecture/agent-fleet.html`](docs/architecture/agent-fleet.html).

## What it does

- **Concierge**: the agent you talk to. Answers quick questions with its tools: country basics, exchange rates, German Foreign Office advice, public holidays, typical weather, web search.
- **Specialists**: flights, destination research, transport, accommodation, food and budget. The concierge asks only the ones a question needs and passes on the answer a few minutes later.
- **Day plans**: an itinerary agent writes the plan, and code measures the ways between stops and checks times, walking and bookings before you see it.
- **Event scout** and **deal watch**: watch a trip when a traveler asks for it, and what is new is posted into the trip's forum post.
- **Lookups**: places and travel times from the map, the forecast, travel guides, country facts and exchange rates come from free services, not from the model.
- **Airports**: the list of airports with scheduled flights is kept in this repository (`src/lib/travel/data/airports.json`), reduced from [OurAirports](https://ourairports.com/data/) (public domain), list of 2026-12-04. `node scripts/build-airports.mjs` refreshes it.
- **Optional keys**: events from Ticketmaster and indicative fares from Travelpayouts answer only when their key is in `.env`; without one the agents search the web instead.
- **Knowledge**: what the fleet remembers. Trip facts are visible only to runs for that trip, and each person has a private area.

Each forum post in Discord is one trip. Only people listed in `TRAVEL_ROSTER` are answered.

## Scouts

Nothing is watched until a traveler asks the concierge in a trip's post. Each watch is one schedule for one trip and one scout. It runs at 07:00 Europe/Berlin, daily or on Mondays, and ends on the trip's last day.

- Each run of a watch is one web-searching agent run, plus a short concierge run when it found something. Ask the concierge to stop a watch, or pause it in Studio under Schedules.
- A finding is posted once. In two rare cases that fails: Discord takes a message but reports an error (the finding is posted again the next day), or the server stops while a message is on its way (the finding is not posted again).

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
