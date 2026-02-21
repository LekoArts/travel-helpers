import { Mastra } from '@mastra/core/mastra'
import { LibSQLStore } from '@mastra/libsql'
import { PinoLogger } from '@mastra/loggers'
import { basicsAgent } from './agents/basics-agent'
import { flightAgent } from './agents/flight-agent'
import { holidaysAgent } from './agents/holidays-agent'
import { quickFactsAgent } from './agents/quick-facts-agent'
import { researchAgent } from './agents/research-agent'
import { singleStopWorkflow } from './workflows/single-stop-workflow'

export const mastra = new Mastra({
    agents: {
        holidaysAgent,
        basicsAgent,
        flightAgent,
        quickFactsAgent,
        researchAgent,
    },
    workflows: {
        singleStopWorkflow,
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
