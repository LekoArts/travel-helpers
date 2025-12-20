import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const user = sqliteTable('user', {
	id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
	age: integer('age'),
})

export const trips = sqliteTable('trips', {
	threadId: text('thread_id').primaryKey(),
	// Form metadata
	start: text('start').notNull(),
	destination: text('destination').notNull(),
	startDate: text('start_date').notNull(), // ISO date string
	endDate: text('end_date').notNull(), // ISO date string
	context: text('context'),
	// Result data (stored as JSON strings)
	resultHolidays: text('result_holidays'), // JSON string
	resultWeather: text('result_weather'), // JSON string
	resultBasics: text('result_basics'), // HTML string
	// Timestamps
	createdAt: integer('created_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp' }).$defaultFn(() => new Date()).notNull(),
})
