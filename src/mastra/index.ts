import process from 'node:process'
import { channels } from '@mastra/connect'
import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { MastraPlatformExporter, MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { concierge } from './agents/concierge'

// Discord runs through the project's Connect connection on Mastra platform, which
// holds the bot token. The platform sets both variables on a deploy; without them
// (plain local development) the server starts with no chat channel.
const connected = Boolean(process.env.MASTRA_PROJECT_ID && process.env.MASTRA_PLATFORM_ACCESS_TOKEN)

export const mastra = new Mastra({
	agents: { concierge },
	storage: new LibSQLStore({
		id: 'mastra-storage',
		url: process.env.TURSO_DATABASE_URL || 'file:./mastra.db',
		authToken: process.env.TURSO_AUTH_TOKEN || undefined,
	}),
	...(connected && { channels: await channels({
		providers: ['discord'],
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
