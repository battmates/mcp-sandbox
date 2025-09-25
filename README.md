# mcp-sandbox

Node-based MCP server that lets you orchestrate multiple AI providers (OpenAI, Anthropic) and a lightweight evaluator from a single agent interface.

## Prerequisites
- Node.js 18 or later (for built-in `fetch` and `tsx`)
- npm for dependency management
- API credentials for any providers you plan to call (e.g. `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`)

## Setup
```bash
npm install
```

## Configure providers
Set the required environment variables before starting the server (use a `.env` file or export them in your shell):

```bash
export OPENAI_API_KEY=sk-...
export OPENAI_MODEL=gpt-4o-mini          # optional override
export ANTHROPIC_API_KEY=sk-ant-...
export ANTHROPIC_MODEL=claude-3-5-sonnet # optional override
export ANTHROPIC_MAX_TOKENS=2048         # optional override
```

## Run the MCP server
```bash
npm run start
```
The process listens on stdio, so launch it through your MCP-aware client (Codex CLI, IDE extensions, etc.). For example, in a Codex config you can point a server entry to `npm run start` with the project directory as the working dir.

## Available tools
- `call_model` — dispatches a prompt to OpenAI or Anthropic and returns the raw text response.
- `evaluate_output` — applies a checklist-based heuristic score to a model answer.
- `list_interactions` — shows recent requests, responses, and evaluation summaries (in-memory log).
- `clear_interactions` — wipes the in-memory interaction log after confirmation.

## Multi-agent workflow idea
1. Send your Laravel task brief to `call_model` with `provider=openai` (implementation draft).
2. Forward the output to `call_model` with `provider=anthropic` asking for review or alternatives.
3. Use `evaluate_output` to stack-rank the responses against a checklist.
4. Inspect `list_interactions` from any AI assistant to track what happened before applying code changes locally.

## Development
- `npm run dev` keeps the server running with automatic restarts.
- `npm run build` emits compiled JavaScript into `dist/` (handy if you want to ship a precompiled binary or package).
- The interaction log resets on process restart; extend `src/server.ts` with persistent storage if you need history across sessions.
