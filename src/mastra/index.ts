import process from 'node:process'
import { MastraAuthStudio } from '@mastra/auth-studio'
import { channels } from '@mastra/connect'
import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { MastraPlatformExporter, MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { databaseConfig } from '../lib/db'
import { concertScout } from './agents/concert-scout'
import { concierge } from './agents/concierge'
import { dealWatch } from './agents/deal-watch'
import { destinationResearch } from './agents/destination-research'
import { flights } from './agents/flights'
import { forumChannelIds, handlers, resolveResourceId, rosterSize } from './channels'
import { knowledge } from './knowledge'
import { subscriptionRoutes } from './subscription-routes'
import { scoutTrip } from './workflows/scout-trip'

// Discord runs through the project's Connect connection on Mastra platform, which
// holds the bot token. The platform sets both variables on a deploy; without them
// (plain local development) the server starts with no chat channel.
const connected = Boolean(process.env.MASTRA_PROJECT_ID && process.env.MASTRA_PLATFORM_ACCESS_TOKEN)

// In the trip forums the bot answers every message, not only @mentions. The Discord
// adapter reads this list from the environment and offers no option for it.
process.env.DISCORD_RESPOND_TO_CHANNEL_IDS = forumChannelIds.join(',')

export const mastra = new Mastra({
	// Keys are the agent ids in `fleet.ts`. Every agent is top-level.
	agents: {
		concierge,
		flights,
		'destination-research': destinationResearch,
		'concert-scout': concertScout,
		'deal-watch': dealWatch,
	},
	workflows: { 'scout-trip': scoutTrip },
	// Asking another agent takes minutes, so it runs in the background and the
	// concierge answers in the meantime.
	backgroundTasks: { enabled: true },
	// Studio and every API route need a member of this Mastra organization: a Studio
	// sign-in or `Authorization: Bearer <token>` from `mastra auth tokens create`.
	// Discord verifies its own requests and does not go through this.
	server: {
		auth: new MastraAuthStudio({
			organizationId: process.env.MASTRA_ORGANIZATION_ID ?? 'org_01KN4T0WDXV3S5F3BCFD37Z41E',
		}),
		apiRoutes: subscriptionRoutes,
	},
	storage: new LibSQLStore({
		id: 'mastra-storage',
		...databaseConfig,
	}),
	...(connected && { channels: await channels({
		// Travelers see the answer, not the tool calls behind it.
		providers: {
			discord: {
				providerOptions: {
					toolDisplay: 'hidden',
					// Text shows up while it is written, not only once a step is done.
					streaming: { updateIntervalMs: 1000 },
					handlers,
					resolveResourceId,
					// Do not read earlier messages of a thread into a run: they were
					// never checked by the gate and may come from someone it refused.
					threadContext: { maxMessages: 0 },
				},
			},
		},
	}) }),
	logger: new PinoLogger({ name: 'travel-helpers', level: 'info' }),
	observability: new Observability({
		configs: {
			default: {
				serviceName: 'travel-helpers',
				exporters: [
					new MastraStorageExporter(),
					new MastraPlatformExporter(),
				],
				spanOutputProcessors: [
					new SensitiveDataFilter(),
				],
			},
		},
	}),
})

mastra.getLogger().info('Travel fleet started', {
	...rosterSize,
	knowledge: Boolean(knowledge),
})
