import process from 'node:process'
import { MastraAuthStudio } from '@mastra/auth-studio'
import { channels } from '@mastra/connect'
import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { MastraPlatformExporter, MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { databaseConfig } from '../lib/db'
import { accommodation } from './agents/accommodation'
import { budget } from './agents/budget'
import { concierge } from './agents/concierge'
import { dealWatch } from './agents/deal-watch'
import { destinationResearch } from './agents/destination-research'
import { eventScout } from './agents/event-scout'
import { flights } from './agents/flights'
import { food } from './agents/food'
import { itinerary } from './agents/itinerary'
import { photography } from './agents/photography'
import { requirements } from './agents/requirements'
import { transport } from './agents/transport'
import { forumChannelIds, handlers, resolveResourceId, rosterSize } from './channels'
import { tellCutOff } from './cut-off'
import { splitLongDiscordMessages } from './discord-messages'
import { knowledge } from './knowledge'
import { subscriptionRoutes } from './subscription-routes'
import { PLAN_WORKFLOW, planTrip } from './workflows/plan-trip'
import { scoutTrip } from './workflows/scout-trip'

// Discord runs through the project's Connect connection on Mastra platform, which
// holds the bot token. The platform sets both variables on a deploy; without them
// (plain local development) the server starts with no chat channel.
const connected = Boolean(process.env.MASTRA_PROJECT_ID && process.env.MASTRA_PLATFORM_ACCESS_TOKEN)

// In the trip forums the bot answers every message, not only @mentions. The Discord
// adapter reads this list from the environment and offers no option for it.
process.env.DISCORD_RESPOND_TO_CHANNEL_IDS = forumChannelIds.join(',')

// A Platform deploy gives every agent list_agents, send_agent_signal, find_agent_threads and
// read_agent_thread unless this is set. Only the concierge may reach other agents, through
// ask_agent, which holds the asking trip. The deploy wrapper reads it after loading this module.
process.env.MASTRA_PLATFORM_AGENT_SIGNALS = 'disabled'

splitLongDiscordMessages()

export const mastra = new Mastra({
	// Keys are the agent ids in `fleet.ts`. Every agent is top-level.
	agents: {
		concierge,
		flights,
		'destination-research': destinationResearch,
		transport,
		itinerary,
		accommodation,
		food,
		budget,
		requirements,
		photography,
		'event-scout': eventScout,
		'deal-watch': dealWatch,
	},
	workflows: {
		'scout-trip': scoutTrip,
		[PLAN_WORKFLOW]: planTrip,
	},
	// Asking another agent takes minutes, so it runs in the background and the
	// concierge answers in the meantime. At most four such jobs per agent at once.
	// A Discord message waits while its run waits on a job. After a minute without
	// news the run stops waiting, so the next message is answered at once (and can
	// stop a plan); the job reports back by itself when it is done.
	backgroundTasks: { enabled: true, perAgentConcurrency: 4, untilIdleMaxIdleMs: 60_000 },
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
					// Each answer is posted once it is written. Streaming edits one message
					// as it grows, and a message cannot grow past Discord's limit; a posted
					// answer that is too long goes out as several (`discord-messages.ts`).
					streaming: false,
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
				// Lets traces be filtered by trip, person and DM or trip post. Not the name, and not the signature.
				requestContextKeys: ['traveler.tripId', 'traveler.personId', 'traveler.place'],
				exporters: [
					new MastraStorageExporter(),
					new MastraPlatformExporter(),
				],
				spanOutputProcessors: [
					// The defaults, less a field named exactly `key`: that is a place fact's key,
					// which a trace has to show. No secret is kept under that name.
					new SensitiveDataFilter({
						sensitiveFields: [
							'password',
							'token',
							'secret',
							'apikey',
							'auth',
							'authorization',
							'bearer',
							'bearertoken',
							'jwt',
							'credential',
							'clientsecret',
							'privatekey',
							'refresh',
							'ssn',
						],
					}),
				],
			},
		},
	}),
})

mastra.getLogger().info('Travel fleet started', {
	...rosterSize,
	knowledge: Boolean(knowledge),
})

// The server's own handler drains and exits; this only tells conversations with work going that it stopped.
// Once per process however often this module is loaded, and where nothing else handles the signal (a script), it still ends the process.
const listening = Symbol.for('travel-helpers.cut-off')
if (!(globalThis as Record<symbol, unknown>)[listening]) {
	(globalThis as Record<symbol, unknown>)[listening] = true
	process.once('SIGTERM', () => {
		const alone = process.listenerCount('SIGTERM') === 0
		void tellCutOff(error => mastra.getLogger().warn('Could not say that an answer was cut off', { error }))
			.then(told => told > 0 && mastra.getLogger().info('Told conversations their answer was cut off', { told }))
			.finally(() => alone && process.exit(143))
	})
}
