The goal of this project is to create travel helpers that assist the user in planning a trip to a location. It is not a chat interface but rather a set of inputs that the user has to provide. They can then enable/disable these helpers to get the outputs from each helper. These helpers are individual agents that work in their domain and provide their results independent of each other.

## Architecture

- Global layout is a sidebar on the left and the main contents on the rest of the screen
- The user can provide their information in the main content area through the input UI
- Once the user submits the information, the input data is sent to the agents
- The sidebar contains a "New" button to navigate to a new UUID URL and start a new session
- The sidebar also contains a history of previous UUIDs (sessions) that the user can navigate to that will contain the input data and outputs from that session
- The UUIDs and their associated data are stored in a local LibSQL database on the filesystem

## Input UI

- Current location
- Destination location
- Date Range
