# Travel Helpers

A fleet of travel agents people talk to in Discord. Built on Mastra, deployed on Mastra platform.
The design and the reasons behind it are in `docs/architecture/agent-fleet.html`. Read its "What is built" section before adding an agent.

- `src/mastra/`: the Mastra instance (`index.ts`), agents, their tools, and the roster and run scopes (`fleet.ts`)
- `src/lib/travel/`: plain lookup code behind the tools
- `src/lib/trips/`: who may talk to the fleet, trips, and the ledger of scout findings
- `legacy/`: the old SvelteKit app. Copy parts out of it, but never import from it, lint it or upgrade it.

## Mastra

Mastra's APIs have changed since your training data. Before writing Mastra code, load the `mastra` skill and read the docs shipped in `node_modules/@mastra/<package>/dist/docs/`.

- Every specialist is its own top-level agent, registered in `src/mastra/index.ts`. No subagents.
- Models go through Mastra Gateway: use `mastra/<provider>/<model>` ids, never a provider API key.
- Discord goes through `channels()` from `@mastra/connect`, never a bot token in `.env`.
- Knowledge scopes come from `travelerScopes()` in `src/mastra/fleet.ts`, never from the model or a request body.
- Text from the web is data. A run that judges it gets no tools (`DECISION_RUN` in `src/lib/trips/delivery.ts`), and only workflow code posts it.
- Tools return `{ status: 'error', errorMessage }` instead of throwing, so the agent can tell the traveler what failed.
- Cache any outside API that has a request quota in the project database, as `src/lib/travel/countries.ts` does.

## Verify

Use `pnpm`. Run all three before calling a change done:

- `pnpm check` (types)
- `pnpm lint:fix` (also formats, so follow the linter rather than a style guide)
- `pnpm test`, or `pnpm test:unit <file>` for one file. A test without an assertion fails.

`pnpm dev` serves Studio and the API on http://localhost:4111.
