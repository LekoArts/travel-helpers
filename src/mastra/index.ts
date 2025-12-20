import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { basicsAgent } from './agents/basics-agent'
import { holidaysAgent } from './agents/holidays-agent'

export const mastra = new Mastra({
	agents: {
		holidaysAgent,
		basicsAgent,
	},
	storage: new LibSQLStore({
		id: 'mastra-storage',
		url: ':memory:',
	}),
	logger: new PinoLogger({
		name: 'Mastra',
		level: 'info',
	}),
})
