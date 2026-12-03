# Developer Guide

## Commands

- **Dev**: `pnpm dev` | **Build**: `pnpm vite:build && pnpm mastra:build`
- **Test**: `pnpm test` (run once) | `pnpm test:unit` (watch mode) | `pnpm test:unit <filepath>` (single test file)
- **Lint**: `pnpm lint` | **Fix**: `pnpm lint:fix` | **Type check**: `pnpm check`
- **Database**: `pnpm db:push` (push schema) | `pnpm db:generate` (generate migrations) | `pnpm db:studio` (open Drizzle Studio)

## Code Style

- **Formatting**: Tabs for indentation, single quotes, no semicolons (@antfu/eslint-config)
- **Imports**: Type imports first (`import type { ... }`), then grouped: external packages → internal lib (`$lib/...`) → components
- **Types**: Use `interface` over `type` aliases; explicit return types on exported functions; add JSDoc comments for public APIs
- **Naming**: Files `kebab-case.ts`, variables/functions `camelCase`, types/components `PascalCase`
- **Svelte 5**: Use runes (`$props()`, `$derived`, `$effect`); use `{#snippet}` for reusable markup; always type component props
- **Error Handling**: Throw errors with descriptive messages; use try-catch with `console.warn` for non-critical failures
- **Testing**: All tests must include assertions (`expect: { requireAssertions: true }` is enforced in vitest config)

## Project Structure

- `/src/lib/`: Shared utilities, components, Mastra integration (tests in `__tests__/` subdirectories)
- `/src/lib/server/db/`: Database setup (`index.ts` exports `db`, `schema.ts` defines tables with Drizzle ORM)
- `/src/routes/`: SvelteKit routes (`+page.svelte`, `+page.server.ts`, `+layout.svelte`)
- `/src/mastra/`: Mastra agents and tools for AI-powered features

## Database (Drizzle + libSQL)

- **Schema**: Define tables in `/src/lib/server/db/schema.ts` using `drizzle-orm/sqlite-core` imports
- **Access**: Import `db` from `$lib/server/db` in server-side code only (`.server.ts` files)
- **Workflow**: After schema changes → `pnpm db:push` (dev) or `pnpm db:generate && pnpm db:migrate` (production)
- **Environment**: Requires `DATABASE_URL` environment variable (libSQL/Turso connection string)

## Svelte MCP Server

You have access to the Svelte MCP server with comprehensive Svelte 5 and SvelteKit documentation.

**Available Tools:**

- `list-sections`: Discover available documentation sections (use FIRST when asked about Svelte/SvelteKit)
- `get-documentation`: Retrieve documentation for specific sections (analyze `use_cases` field from list-sections, then fetch ALL relevant sections)
- `svelte-autofixer`: Analyze Svelte code for issues/suggestions (use BEFORE sending code to user; iterate until clean)
- `playground-link`: Generate Svelte Playground link (only after user confirmation; NEVER for project files)

**Workflow**: When writing Svelte code: list-sections → get-documentation (all relevant) → write code → svelte-autofixer (until no issues) → ask user about playground link
