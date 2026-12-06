# Boxwright MCP server

The Boxwright calculations (driver bank, loading, box, port routes, filters,
crossovers, impedance, cutting-ready geometry) as tools for Claude and any
other [Model Context Protocol](https://modelcontextprotocol.io) client. It runs
locally over stdio, from the TypeScript sources (Node 22.18+ strips the types).

Projects travel as the web app's own `.boxwright.json` objects: a design made
here opens in the app (Projects › Import file), and a project exported from the
app can be analysed here.

## Use it

From the repository root, after `npm install`:

- **Claude Code**, in this repository: the project's `.mcp.json` declares the
  server; approve it when Claude Code asks. Elsewhere:
  `claude mcp add boxwright -- node /path/to/boxwright/apps/mcp/src/server.ts`
- **Claude Desktop**: add to `claude_desktop_config.json`:

  ```json
  {
    "mcpServers": {
      "boxwright": {
        "command": "node",
        "args": ["C:/path/to/boxwright/apps/mcp/src/server.ts"]
      }
    }
  }
  ```

- By hand: `npm start -w @boxwright/mcp` (it waits for an MCP client on stdin).

## Tools

| Tool | What it does |
|---|---|
| `search_drivers` | Search the curated bank by brand or model words, optionally by kind. |
| `get_driver` | The full record of a driver, every value with its source. |
| `suggest_partners` | Drivers that suit the ones chosen (pairing score, crossover frequency). |
| `pair_score` | How well two neighbouring ways suit each other, and why. |
| `design_speaker` | A complete speaker from a few choices; returns the project and its summary. |
| `analyse_project` | Compute a project (inline or a file) and summarise it. |
| `update_project` | Merge changes into a project, e.g. `{"crossover":{"goal":"cost"}}`. |
| `import_curve` | Attach an FRD or ZMA file to a way. |
| `list_crossover_boards` | Ready-made boards Boxwright can simulate. |
| `compare_crossovers` | The calculated crossover against the boards, on the project's drivers. |
| `save_project` | Write the project to a `.boxwright.json` file for the web app. |
