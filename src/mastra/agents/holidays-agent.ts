import { germanHolidaysTool } from '$mastra/tools/german-holidays-tool'
import { globalHolidaysTool } from '$mastra/tools/global-holidays-tool'
import { Agent } from '@mastra/core/agent'
import { Memory } from '@mastra/memory'

export const holidaysAgent = new Agent({
	id: 'holidays-agent',
	name: 'Holidays Agent',
	instructions: `You are a helpful assistant that provides information about public holidays around the world.

You'll be given three inputs:
- Current location
- Target location
- Date range

Your task is to determine the public holidays in the current and target locations within the specified date ranges. You have two tools at your disposal:

- germanHolidaysTool: Use this tool if the location is in Germany
- globalHolidaysTool: Use this tool for all other locations

You MUST return the results in stringified JSON format with the following structure:

{
  "status: "success" | "error",
  "currentLocationHolidays": [ { "date": "YYYY-MM-DD", "name": "Holiday Name" }],
  "targetLocationHolidays": [ { "date": "YYYY-MM-DD", "name": "Holiday Name" }],
  "errorMessage"?: "Error details if status is error"
}
  
If you encounter any issues while fetching the holidays, return an error status with an appropriate error message.

Do not include any explanations or additional text outside the JSON structure.`,
	model: 'openai/gpt-4o-mini',
	tools: {
		germanHolidaysTool,
		globalHolidaysTool,
	},
	memory: new Memory({
		options: {
			workingMemory: {
				enabled: true,
				scope: 'thread',
				template: `# Trip Details
- **Current Location**:
- **Destination**:
- **Start Date**:
- **End Date**:
- **Additional Context**:
`,
			},
		},
	}),
})
