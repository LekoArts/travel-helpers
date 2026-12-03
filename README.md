# Travel Helpers

A fleet of travel agents you talk to in Discord. A concierge answers, and specialist agents do research and watch for things on a schedule. Built on [Mastra](https://mastra.ai) and deployed on Mastra platform.

The full design is in [`docs/architecture/agent-fleet.html`](docs/architecture/agent-fleet.html).

## Status

The project was restarted from scratch on the current Mastra packages. So far it has one agent, the concierge, with these tools:

- country basics (capital, currency, languages, time zones), cached for 30 days
- exchange rate to the euro
- German Foreign Office travel advice
- public holidays (worldwide, and per German state)
- typical weather for a place and date range
- Wikipedia images
- web search and fetch

The other agents, the people and trip tables, schedules and Knowledge are designed but not built.

## Run it

```bash
pnpm install
cp .env.example .env   # set MASTRA_GATEWAY_API_KEY
pnpm dev               # Studio on http://localhost:4111
```

Without the two Mastra platform variables the server starts with no Discord channel, and you talk to the concierge in Studio.

## Discord

Discord runs through [Mastra Connect](https://mastra.ai/docs/mastra-platform/connect). The bot token is stored on the platform, not in this project.

1. Create an application and bot in the Discord Developer Portal and enable the Message Content intent.
2. Run `mastra connect add discord` and enter the bot token.
3. Deploy with `mastra deploy`.
4. In Studio, connect the Discord channel to the concierge and invite the bot to your server.

## Who can call it

Studio and every API route require a member of the Mastra organization that owns the project, locally and when deployed. Sign in to Studio, or send `Authorization: Bearer <token>` with a token from `mastra auth tokens create <name>`. Only `/health` is open. Discord's webhook route is not behind this sign-in because Discord signs its own requests.

## The old app

`legacy/` holds the earlier SvelteKit app with its trip pages and chat UI. It still runs on its own (`cd legacy && pnpm install && pnpm dev`) but is no longer developed.
