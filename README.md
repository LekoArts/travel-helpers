# Travel Helpers

A fleet of travel agents you talk to in Discord. A concierge answers, and specialist agents do research and watch for things on a schedule. Built on [Mastra](https://mastra.ai) and deployed on Mastra platform.

The full design is in [`docs/architecture/agent-fleet.html`](docs/architecture/agent-fleet.html).

## What it does

- **Concierge**: the agent you talk to. Answers quick questions with its tools: country basics, exchange rates, German Foreign Office advice, public holidays, typical weather, web search.
- **Flights** and **destination research**: the concierge hands them bigger jobs and passes on the answer a few minutes later.
- **Concert scout** and **deal watch**: check every trip each morning and post what is new into the trip's forum post.
- **Knowledge**: what the fleet remembers. Trip facts are visible only to runs for that trip, and each person has a private area.

Each forum post in Discord is one trip. Only people listed in `TRAVEL_ROSTER` are answered.

## Scouts

The first message in a trip's post gives the trip a schedule, `scout-trip-<trip>`, that runs daily at 07:00 Europe/Berlin. It ends about 60 days after the last message in the post.

- Each trip costs two web-searching agent runs a day. Pause a schedule in Studio under Schedules to stop them. A deleted schedule comes back with the next message in the trip's post.
- A finding is posted once. In two rare cases that fails: Discord takes a message but reports an error (the finding is posted again the next day), or the server stops while a message is on its way (the finding is not posted again).

## Run it

```bash
pnpm install
cp .env.example .env   # set MASTRA_GATEWAY_API_KEY and TRAVEL_ROSTER
pnpm dev               # Studio on http://localhost:4111
```

Without the two Mastra platform variables the server starts with no Discord channel, and you talk to the concierge in Studio.

## Discord

Discord runs through [Mastra Connect](https://mastra.ai/docs/mastra-platform/connect). The bot token is stored on the platform, not in this project.

1. Create an application and bot in the Discord Developer Portal and enable the Message Content intent.
2. Run `mastra connect add discord` and enter the bot token.
3. Deploy with `mastra deploy --env-file .env.production`.
4. In Studio, connect the Discord channel to the concierge and invite the bot to your server.

## Who can call it

Studio and every API route require a member of the Mastra organization that owns the project, locally and when deployed. Sign in to Studio, or send `Authorization: Bearer <token>` with a token from `mastra auth tokens create <name>`. Only `/health` is open. Discord's webhook route is not behind this sign-in because Discord signs its own requests.

## The old app

`legacy/` holds the earlier SvelteKit app with its trip pages and chat UI. It still runs on its own (`cd legacy && pnpm install && pnpm dev`) but is no longer developed.
