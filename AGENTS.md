# Developer Guide

A fleet of travel agents built on Mastra, deployed on Mastra platform and reached through Discord.
The design is in `docs/architecture/agent-fleet.html`. Read it before adding an agent.

`legacy/` is the old SvelteKit app. It is kept as a source of parts and is not part of this project: do not import from it, lint it or upgrade it. Copy what you need into `src/`.

## Mastra

This is not the Mastra you know. Its APIs have changed since your training data, so do not write Mastra code from memory. Load the `mastra` skill, then read the docs shipped with the installed packages in `node_modules/@mastra/<package>/dist/docs/` (start at `SKILL.md`). Follow deprecation notices.

- Register agents, tools and workflows in `src/mastra/index.ts`.
- Every specialist is its own top-level agent. Do not use subagents.
- Discord goes through `@mastra/connect` (`channels()`), never a self-managed adapter or a bot token in `.env`.
- Knowledge scopes are built in server code by `runScopes()` in `src/mastra/fleet.ts`, never taken from the model or a request body.

## Commands

- **Dev**: `pnpm dev` (Studio and API on http://localhost:4111) | **Build**: `pnpm build`
- **Test**: `pnpm test` (run once) | `pnpm test:unit` (watch mode) | `pnpm test:unit <filepath>` (single file)
- **Lint**: `pnpm lint` | **Fix**: `pnpm lint:fix` | **Type check**: `pnpm check`

## Code Style

- **Formatting**: Tabs for indentation, single quotes, no semicolons (@antfu/eslint-config)
- **Imports**: Type imports first (`import type { ... }`), then external packages, then local files
- **Types**: Use `interface` over `type` aliases; explicit return types on exported functions; add JSDoc comments for public APIs
- **Naming**: Files `kebab-case.ts`, variables/functions `camelCase`, types `PascalCase`
- **Error Handling**: Tools return `{ status: 'error', errorMessage }` instead of throwing, so the agent can tell the traveler what failed
- **Testing**: All tests must include assertions (`expect: { requireAssertions: true }` is enforced in the vitest config)

## Project Structure

- `src/mastra/index.ts`: the Mastra instance (agents, storage, Discord channel)
- `src/mastra/fleet.ts`: the roster of agent IDs and roles, and the scopes a run holds
- `src/mastra/agents/`: one file per agent
- `src/mastra/tools/`: tools the agents call
- `src/lib/travel/`: plain lookup code behind the tools (holidays, weather, travel advice, Wikipedia), tests in `__tests__/`
- `scripts/knowledge-mcp.mjs`: client for the platform Knowledge setup (`docs/architecture/knowledge/scopes.json`)

## Environment

See `.env.example`. Storage uses a local file unless `TURSO_DATABASE_URL` is set. Discord is only mounted when `MASTRA_PROJECT_ID` and `MASTRA_PLATFORM_ACCESS_TOKEN` are set; the platform sets both on a deploy.
