# Travel Helpers

Travel Helpers is a fleet of travel agents for Discord. A traveler writes in a trip's forum post. The concierge answers, or asks a specialist and posts the answer back. It runs on [Mastra](https://mastra.ai).

- **Ask:** country facts, exchange rates, travel advice, holidays, weather, sunrise and sunset, or a web search.
- **Plan:** research places, rank them, write a day plan, and check travel times, opening hours and costs in code before the traveler sees it.
- **Watch:** follow events, deals, weather or hazards for a trip, and post only what changed.
- **Checked answers:** the agent writes the plan. Code checks times, hours and costs. Outside answers are checked against schemas, cached where allowed, and counted against a daily limit.

## Start locally

You need Node.js 22.13 or later and pnpm.

```bash
pnpm install
cp .env.example .env
pnpm dev
```

Open <http://localhost:4111>. Studio lets you talk to the concierge without Discord.

Fill these keys in `.env` before you start:

| Key                       | Use                                    |
| ------------------------- | -------------------------------------- |
| `MASTRA_GATEWAY_API_KEY`  | Fallback model access                  |
| `TRAVELER_SIGNING_KEY`    | Signs each run's traveler              |
| `SUBSCRIPTION_SECRET_KEY` | Encrypts the Claude sign-in            |
| `TRAVEL_ROSTER`           | Lists who may use the fleet, and where |
| `GEOAPIFY_API_KEY`        | Finds places and positions             |
| `ORS_API_KEY`             | Walking, cycling and driving times     |

Optional keys add Google ratings and hours, Kakao Map for South Korea, Ticketmaster events, and REST Countries facts for the country tool. Without a key, that provider is not called; the fleet uses another source or the web where it can. `.env.example` explains each key.

To use a Claude Pro or Max subscription instead of the Gateway model:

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

- [How the fleet works](docs/architecture/agent-fleet.html)
- [Agent instructions](AGENTS.md)
