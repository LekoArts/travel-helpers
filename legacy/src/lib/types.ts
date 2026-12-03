export interface SidebarItem {
	id: string
	title: string
	url: string
}

interface TravelWarningRequired {
	lastModified: number
	effective: number
	title: string
	countryCode: string
	iso3CountryCode: string
	countryName: string
	warning: boolean
	partialWarning: boolean
	situationWarning: boolean
	situationPartWarning: boolean
}

interface TravelWarningItem extends TravelWarningRequired {
	lastChanges: string
	content: string
}

export interface TravelWarningListResponse {
	response: Record<string, TravelWarningRequired>
}

export interface TravelWarningResponse {
	response: Record<string, TravelWarningItem>
}
