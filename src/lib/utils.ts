import type { ClassValue } from 'clsx'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs))
}

export type WithoutChild<T> = T extends { child?: any } ? Omit<T, 'child'> : T
export type WithoutChildren<T> = T extends { children?: any } ? Omit<T, 'children'> : T
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null }

export function getFirstURLSegment(url: string) {
	const segments = url.split('/').filter(Boolean)
	return segments.length > 0 ? segments[0] : null
}

/**
 * Format a date (YYYY-MM-DD) to a human-readable, short string (Jan 1, 2026)
 */
export function formatDateShort(dateString: string): string {
	const date = new Date(dateString)
	return date.toLocaleDateString('en-GB', {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
	})
}
