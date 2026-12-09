# Travel Helpers

Travel Helpers is a fleet of travel agents for Discord, built on [Mastra](https://mastra.ai). Each forum post is one trip. The concierge is the only agent a traveler talks to: it answers directly, or asks a specialist and posts the answer back in the same post. People can also write to the concierge in a DM.

See how it works on the [project homepage](https://lekoarts.github.io/travel-helpers/).

## The fleet

| Agent                | What it covers                                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Concierge            | Talks to the traveler, asks specialists, and decides what to post.                                                                       |
| Destination research | Sights, activities, neighbourhoods and practical advice. Uses maps and travel guides before the web.                                     |
| Flights              | Finds and compares flight options and their prices.                                                                                      |
| Transport            | Trains, buses, ferries, cars, transfers and passes. Checks timetables and measures walking, cycling and driving times.                   |
| Accommodation        | Which part of town to stay in and which places, with travel times to the rest of the trip.                                               |
| Food                 | What and where to eat and drink, fitted to the travelers and the plan.                                                                   |
| Itinerary            | Writes the day-by-day plan through `plan_trip`, which checks it before anyone sees it.                                                   |
| Budget               | Works out costs from found prices and estimates, per person, day and category.                                                           |
| Requirements         | Visas, entry forms, passport validity, customs, permits, travel advice, hazards and emergency numbers. Needs the traveler's nationality. |
| Photography          | Viewpoints, light direction, sunrise and sunset spots, trails and outdoor walking times.                                                 |
| Event scout          | Finds concerts, festivals, exhibitions, sports and markets during the trip.                                                              |
| Deal watch           | Watches the prices that matter for the trip and reports meaningful changes.                                                              |

The concierge can also answer direct questions about countries, exchange rates, public holidays, travel advice, weather, sunrise and sunset, opening hours, or search the web.

A day plan is not posted as the model wrote it. Code checks opening hours, travel times and route order, adds up the costs, and folds in holidays and weather. If it finds an error, the itinerary gets one chance to fix it before the plan is posted.

Watches run daily or weekly until the trip ends. The event scout and deal watch search for changes. Weather and hazard watches are rules in code: they compare each run with the last and call no model when nothing changed. The concierge decides which findings the trip should hear, and the workflow posts them.

Outside answers are checked against schemas, cached where allowed, and counted against a daily limit.

Specialists and scouts can also call their tools from one JavaScript program, through Code Mode. That program runs in a Mastra Platform sandbox and needs `MASTRA_PROJECT_ID`, `MASTRA_ENVIRONMENT_ID` and a Platform token; without them it is off and the tools stay direct.

## Start locally

You need Node.js 22.13 or later and pnpm.

```bash
pnpm install
cp .env.example .local.env
pnpm dev
```

Open <http://localhost:4111>. Studio lets you talk to the concierge without Discord.

The local file is `.local.env`, not `.env`: `mastra deploy` reads `.env` and `.env.*` files for the variables it uploads, and the platform already sets the database. Deploy with `--env-file .env.production`. `pnpm dev` blanks `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, so a local server always uses `mastra.db`. A local Claude sign-in is kept in `~/.travel-helpers/subscription.db` instead, so a copy of `mastra.db` can never spend the refresh token the dev server holds. To reach the production database, run `node scripts/prod-db.mjs sql "<statement>"` or `node scripts/prod-db.mjs <command>`: it reads the connection from the platform each time, because every deploy gets a new token.

Read and fix Knowledge through the Knowledge MCP (`https://platform.mastra.ai/v1/mcp?toolsets=knowledge`) connected to your coding agent. The personas, role rules and shared pages are kept in `docs/architecture/knowledge/pending-pages.json`; after changing them, ask your coding agent to write each entry through the Knowledge MCP (`$org` in a ref is the organization ID). The scope rules are recorded in `docs/architecture/knowledge/scopes.json`; change them through the MCP's preview and apply.

Fill these keys in `.local.env` before you start:

| Key                       | Use                                    |
| ------------------------- | -------------------------------------- |
| `MASTRA_GATEWAY_API_KEY`  | Fallback model access                  |
| `TRAVELER_SIGNING_KEY`    | Signs each run's traveler              |
| `SUBSCRIPTION_SECRET_KEY` | Encrypts the Claude sign-in            |
| `TRAVEL_ROSTER`           | Lists who may use the fleet, and where |
| `GEOAPIFY_API_KEY`        | Finds places and positions             |
| `ORS_API_KEY`             | Walking, cycling and driving times     |

Optional keys add Google ratings and hours, Kakao Map for South Korea, Ticketmaster events, Google Flights prices through SerpApi, and REST Countries facts for the country tool. Without a key, that provider is not called; the fleet uses another source or the web where it can. `.env.example` explains each key.

To use a Claude Pro or Max subscription instead of the Gateway model, set `TRAVEL_API_TOKEN` in `.local.env` to a Mastra API token and run:

```bash
TRAVEL_API_URL=http://localhost:4111 node scripts/claude-login.mjs login
```

## Connect Discord

Discord uses [Mastra Connect](https://mastra.ai/docs/mastra-platform/connect). The bot token stays on the platform.

1. Create a bot in the Discord Developer Portal and turn on **Message Content**.
2. Run `mastra connect add discord` and enter the bot token.
3. Deploy with `mastra deploy --env-file .env.production`.
4. In Studio, connect the Discord channel to the concierge, then invite the bot to your server.

Set `MASTRA_PLATFORM_ACCESS_TOKEN` and `MASTRA_PROJECT_ID` to run Discord locally, or from a deployed server. Leave them empty to use Studio only.

## Traces, logs and metrics

A deployed server sends its traces, logs and metrics to [Mastra Platform Observability](https://mastra.ai/docs/mastra-platform/observability/overview). Open the project at <https://projects.mastra.ai>. The platform sets the token and the endpoint on deploy.

- Every span of a run carries `traveler.tripId`, `traveler.personId` and `traveler.place` (`dm` or `trip`), so you can filter by trip.
- Every provider lookup is a span `lookup: <provider>` under the tool or workflow step that asked. Its metadata says what it did: `cached`, `fresh`, `stale` (an old answer, because the provider failed or its cap was reached), `shared` (it waited for the same request) or `failed` with the kind of failure. It also says whether the request was retried, and how long it waited for a paced provider. The span holds the cache key, never the answer.
- `travel_lookup_duration_ms`, labelled `lookup` (the provider) and `outcome`, charts how often each lookup runs and how long it takes.
- A tool that a Code Mode program calls gets its own tool span under the program.

The project is in the EU region. Query it from the terminal with:

```bash
mastra api --url https://observability.eu.mastra.ai \
  --header "X-Mastra-Project-Id: 488b72ed-0b4f-4535-a06c-7b93f9f8c29b" \
  --header "X-Mastra-Organization-Id: org_01KN4T0WDXV3S5F3BCFD37Z41E" \
  trace list '{"pagination":{"perPage":20}}'
```

Without the organization header the platform answers `Project access denied`.

## Who can use it

- Studio and every API route need a member of the Mastra organization that owns the project. Sign in, or send `Authorization: Bearer <token>` with a token from `mastra auth tokens create <name>`.
- `/health` is open.
- Discord requests are signed by Discord. Only people in `TRAVEL_ROSTER` get an answer.

## Check a change

```bash
pnpm check       # types
pnpm lint:fix    # lint and format
pnpm test        # all tests
pnpm test:unit path/to/file.test.ts
```

Run the manual checks after a deploy with [`docs/testing/e2e-test-plan.md`](docs/testing/e2e-test-plan.md).

## Learn more

- [Project homepage](https://lekoarts.github.io/travel-helpers/) (source in [`docs/index.html`](docs/index.html))
- [How the fleet works](docs/architecture/agent-fleet.html)
- [Agent instructions](AGENTS.md)
