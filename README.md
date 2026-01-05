# Travel Helpers

Building an AI-powered travel assistant isn't something new or novel, however I'm personally not really satisfied with the overly non-deterministic nature of most of these apps. So I want to mix deterministic API calls with AI to get the best of both worlds.

The APIs and prompts are quite specific to the way I like to travel and where I'm from but feel free to fork and adapt it to your own needs.

https://github.com/user-attachments/assets/8e78c3d3-1ad6-4e46-bd59-26a5d64fd88f

## Prerequisites

- Node.js (LTS version recommended)
- pnpm 10.23.0 or higher
- OpenAI API key

## Installation

1. Clone the repository:

   ```bash
   git clone git@github.com:LekoArts/travel-helpers.git
   cd travel-helpers
   ```

2. Install dependencies:

   ```bash
   pnpm install
   ```

3. Configure environment variables:

   ```bash
   cp .env.example .env
   ```

   Edit `.env` and add your configuration:

   ```
   OPENAI_API_KEY=your-api-key
   ```

4. Initialize the database:

   ```bash
   pnpm db:push
   ```

## Development

Start the development server:

```bash
pnpm dev
```

This runs both the Vite development server and Mastra in parallel. The application will be available at `http://localhost:5173`.

## Agents

The application includes several specialized Mastra agents:

- **Basics Agent**: General travel information and basics
- **Flight Agent**: Flight-related queries and assistance
- **Holidays Agent**: Holiday calendar and event information
- **Quick Facts Agent**: Rapid destination facts and statistics
- **Research Agent**: In-depth destination research
