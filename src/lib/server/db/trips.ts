import type { WeatherData } from '$lib/mastra/weather'
import type { BasicsOutput, FlightOutput, HolidayOutput, QuickFactsOutput } from '$lib/schema'
import { eq } from 'drizzle-orm'
import { db } from './index'
import { singleStop } from './schema'

export interface TripFormData {
	threadId: string
	start: string
	destination: string
	startDate: string
	endDate: string
	context?: string
}

export interface TripResultData {
	holidays: HolidayOutput | null
	weather: WeatherData | null
	basics: BasicsOutput | null
	flight: FlightOutput | null
	quickFacts: QuickFactsOutput | null
	research: string | null
}

export interface Trip extends TripFormData {
	result?: TripResultData
	createdAt: Date
	updatedAt: Date
}

/**
 * Fetch a single trip by threadId
 */
export async function getTripById(threadId: string): Promise<Trip | null> {
    const result = await db.select().from(singleStop).where(eq(singleStop.threadId, threadId)).limit(1)

	if (result.length === 0) {
		return null
	}

	const trip = result[0]

	return {
		threadId: trip.threadId,
		start: trip.start,
		destination: trip.destination,
		startDate: trip.startDate,
		endDate: trip.endDate,
		context: trip.context ?? undefined,
		result: (trip.resultHolidays || trip.resultWeather || trip.resultBasics || trip.resultFlight || trip.resultQuickFacts || trip.resultResearch)
			? {
					holidays: trip.resultHolidays ? JSON.parse(trip.resultHolidays) : null,
					weather: trip.resultWeather ? JSON.parse(trip.resultWeather) : null,
					basics: trip.resultBasics ? JSON.parse(trip.resultBasics) : null,
					flight: trip.resultFlight ? JSON.parse(trip.resultFlight) : null,
					quickFacts: trip.resultQuickFacts ? JSON.parse(trip.resultQuickFacts) : null,
					research: trip.resultResearch ? trip.resultResearch : null,
				}
			: undefined,
		createdAt: trip.createdAt,
		updatedAt: trip.updatedAt,
	}
}

/**
 * Fetch all trips ordered by most recently updated
 */
export async function getAllTrips(): Promise<Trip[]> {
    const result = await db.select().from(singleStop).orderBy(singleStop.updatedAt)

	return result.map(trip => ({
		threadId: trip.threadId,
		start: trip.start,
		destination: trip.destination,
		startDate: trip.startDate,
		endDate: trip.endDate,
		context: trip.context ?? undefined,
		result: (trip.resultHolidays || trip.resultWeather || trip.resultBasics || trip.resultFlight || trip.resultQuickFacts || trip.resultResearch)
			? {
					holidays: trip.resultHolidays ? JSON.parse(trip.resultHolidays) : null,
					weather: trip.resultWeather ? JSON.parse(trip.resultWeather) : null,
					basics: trip.resultBasics ? JSON.parse(trip.resultBasics) : null,
					flight: trip.resultFlight ? JSON.parse(trip.resultFlight) : null,
					quickFacts: trip.resultQuickFacts ? JSON.parse(trip.resultQuickFacts) : null,
					research: trip.resultResearch ? trip.resultResearch : null,
				}
			: undefined,
		createdAt: trip.createdAt,
		updatedAt: trip.updatedAt,
	}))
}

/**
 * Create or update a trip
 */
export async function upsertTrip(
	formData: TripFormData,
	resultData?: TripResultData,
): Promise<void> {
	const now = new Date()

	const tripData = {
		threadId: formData.threadId,
		start: formData.start,
		destination: formData.destination,
		startDate: formData.startDate,
		endDate: formData.endDate,
		context: formData.context ?? null,
		resultHolidays: resultData ? JSON.stringify(resultData.holidays) : null,
		resultWeather: resultData ? JSON.stringify(resultData.weather) : null,
		resultBasics: resultData ? JSON.stringify(resultData.basics) : null,
		resultFlight: resultData ? JSON.stringify(resultData.flight) : null,
		resultQuickFacts: resultData ? JSON.stringify(resultData.quickFacts) : null,
		resultResearch: resultData ? resultData.research : null,
		updatedAt: now,
	}

	// Check if trip exists
    const existing = await db.select().from(singleStop).where(eq(singleStop.threadId, formData.threadId)).limit(1)

    if (existing.length > 0) {
        // Update existing trip
        await db.update(singleStop).set(tripData).where(eq(singleStop.threadId, formData.threadId))
    }
    else {
        // Insert new trip
        await db.insert(singleStop).values({
			...tripData,
			createdAt: now,
		})
	}
}

/**
 * Delete a trip by threadId
 */
export async function deleteTrip(threadId: string): Promise<void> {
    await db.delete(singleStop).where(eq(singleStop.threadId, threadId))
}
