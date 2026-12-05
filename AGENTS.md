# Travel Helpers

A fleet of travel agents people talk to in Discord. Built on Mastra, deployed on Mastra platform.
How the fleet works is in `docs/architecture/agent-fleet.html`. Follow its "Adding an agent" list when adding one.

- `src/mastra/`: the Mastra instance (`index.ts`), agents, their tools, and the roster and run scopes (`fleet.ts`)
- `src/lib/travel/`: plain lookup code behind the tools; `src/lib/cache.ts` is the cache and daily cap they share
- `src/lib/trips/`: who may talk to the fleet, trips, the ledger of findings, watches and their rules, and the checks on a day plan and on costs

## Mastra

Mastra's APIs have changed since your training data. Before writing Mastra code, load the `mastra` skill and read the docs shipped in `node_modules/@mastra/<package>/dist/docs/`.

- Every specialist is its own top-level agent, registered in `src/mastra/index.ts`. No subagents. Only the concierge holds `ask_agent`: no agent asks another.
- Models go through `modelFor()` in `src/mastra/models.ts`: a Mastra Gateway id (`mastra/<provider>/<model>`) or a subscription sign-in with the Gateway as fallback. Never a provider API key.
- Discord goes through `channels()` from `@mastra/connect`, never a bot token in `.env`.
- Knowledge scopes come from `travelerScopes()` in `src/mastra/fleet.ts`, never from the model or a request body.
- Text from the web or a lookup is data. A run that judges it with nobody asking gets no tools (`DECISION_RUN` in `src/lib/trips/delivery.ts`), and only workflow code posts it. A specialist that reads it holds one trip and no private area.
- Code writes Knowledge only through `src/lib/trips/record.ts`, only to a trip, and the trip comes from the signed traveler or a workflow's input.
- A watch that code can decide is a rule in `src/lib/trips/rules.ts`: no model call when nothing changed.
- What code can check, code checks: a day plan goes through `plan-trip`, sums through `add_up_costs`. The agent returns data, not arithmetic.
- Tools return `{ status: 'error', errorMessage }` instead of throwing, so the agent can tell the traveler what failed.
- A new outside API with a request quota goes through `cachedJson()` in `src/lib/travel/lookup.ts`, with a zod schema checked before the answer is stored, a cache key that carries a version, and a daily cap in `src/lib/cache.ts` and a readable name in `src/lib/travel/errors.ts`. Record one real answer as a fixture and stub `fetch` with it; unit tests never reach the network. A key that is optional answers `not-configured` and makes no request. (`countries.ts` predates this and keeps its own store.)

## Verify

Use `pnpm`. Run all three before calling a change done:

- `pnpm check` (types)
- `pnpm lint:fix` (also formats, so follow the linter rather than a style guide)
- `pnpm test`, or `pnpm test:unit <file>` for one file. A test without an assertion fails.

`pnpm dev` serves Studio and the API on http://localhost:4111.
