import process from 'node:process'
import { MastraAuthStudio } from '@mastra/auth-studio'
import { channels } from '@mastra/connect'
import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { MastraPlatformExporter, MastraStorageExporter, Observability, SensitiveDataFilter } from '@mastra/observability'
import { databaseConfig } from '../lib/db'
import { concierge } from './agents/concierge'

// Discord runs through the project's Connect connection on Mastra platform, which
// holds the bot token. The platform sets both variables on a deploy; without them
// (plain local development) the server starts with no chat channel.
const connected = Boolean(process.env.MASTRA_PROJECT_ID && process.env.MASTRA_PLATFORM_ACCESS_TOKEN)

export const mastra = new Mastra({
	agents: { concierge },
	// Studio and every API route need a member of this Mastra organization: a Studio
	// sign-in or `Authorization: Bearer <token>` from `mastra auth tokens create`.
	// Discord verifies its own requests and does not go through this.
	server: {
		auth: new MastraAuthStudio({
			organizationId: process.env.MASTRA_ORGANIZATION_ID ?? 'org_01KN4T0WDXV3S5F3BCFD37Z41E',
		}),
	},
	storage: new LibSQLStore({
		id: 'mastra-storage',
		...databaseConfig,
	}),
	...(connected && { channels: await channels({
		// Travelers see the answer, not the tool calls behind it.
		providers: {
			discord: {
				providerOptions: { toolDisplay: 'hidden' },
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
