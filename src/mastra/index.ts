import { holidaysAgent } from '$mastra/agents/holidays-agent'
import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { Observability } from '@mastra/observability'

export const mastra = new Mastra({
	workflows: { },
	agents: {
		holidaysAgent,
	},
	storage: new LibSQLStore({
		id: 'mastra-storage',
		// stores observability, scores, ... into memory storage, if it needs to persist, change to file:../mastra.db
		url: 'file:../../mastra.db',
	}),
	logger: new PinoLogger({
		name: 'Mastra',
		level: 'info',
	}),
	observability: new Observability({
		default: { enabled: true },
	}),
})
