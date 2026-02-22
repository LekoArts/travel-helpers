import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const singleStop = sqliteTable('single_stop', {
	threadId: text('thread_id').primaryKey(),
	start: text('start').notNull(),
	destination: text('destination').notNull(),
	startDate: text('start_date').notNull(), // ISO date string
	endDate: text('end_date').notNull(), // ISO date string
	context: text('context'),
	// Result data (stored as JSON strings)
	resultHolidays: text('result_holidays'), // JSON string
	resultWeather: text('result_weather'), // JSON string
	resultBasics: text('result_basics'), // JSON string
	resultFlight: text('result_flight'), // JSON string
	resultQuickFacts: text('result_quick_facts'), // JSON string
	resultResearch: text('result_research'), // JSON string
	createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
})
