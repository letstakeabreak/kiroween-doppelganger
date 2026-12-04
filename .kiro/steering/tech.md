# Tech — Doppelgänger

## Runtime and build
- **Vanilla JavaScript** (ES modules, no framework). No TypeScript in the browser bundle.
- **Vite** as the dev server and bundler. Configuration lives in `vite.config.js`.
- Target browsers: modern evergreen (no IE, no polyfill transpilation needed).

## Testing
- **`node:test`** (Node.js built-in) — the only test runner. No Jest, Vitest, or Mocha.
- **`fast-check`** for property-based tests. Import it as an ES module from `node_modules`.
- Run tests with: `node --test` (or `node --test src/**/*.test.js`).
- Tests live next to their source file: `score.test.js` beside `score.js`, etc.

## Key source modules
| File | Responsibility |
|---|---|
| `src/github.js` | Fetch file tree and raw sources from GitHub API and `raw.githubusercontent.com` |
| `src/facts.js` | Static analysis: extract symbol definitions, imports, call edges, entry points (JS/TS only) |
| `src/questions.js` | Generate 40 deterministic questions from facts (seed-fixed); split 20 training / 20 held-out |
| `src/agent.js` | Call the LLM (user's key, browser-direct); assemble agent context (tree, README, package.json, optional steering) |
| `src/score.js` | Parse answers and compute set-comparison F1; no LLM involvement |
| `src/steer.js` | Generate steering markdown from wrong facts by template substitution |
| `src/ui.js` | Two-map canvas/SVG view, haunting animation, agreement-rate gauge, before/after comparison |

## MCP server
- `mcp/repo-facts/` — a **Node.js stdio MCP server**.
- Exposes two tools: `get_facts(path)` and `who_defines(symbol)`.
- Used by Kiro during development so the agent can read static facts instead of guessing them.
- Must not depend on any browser-only API; it runs in Node.

## External dependencies (keep minimal)
- `fast-check` — property-based testing.
- No other runtime dependencies beyond what Vite brings.
- LLM SDK: none. Calls are plain `fetch` to the provider's REST API.

## Static analysis constraints
- Parse JS and TS with a pure-JS parser (e.g., Acorn or Meriyah for JS; `typescript` package for TS).
- Dynamic calls, `eval`, and reflection cannot be tracked — display this limitation in the UI.
- All analysis runs in the browser; no server round-trip for facts extraction.

## API key handling
- The user's LLM API key is entered in the browser and used directly via `fetch`.
- The key is never sent to any server owned by this app.
- Do not store the key in `localStorage` by default; hold it in memory only.

## Samples
- `src/samples/` — 2–3 pre-recorded run JSON files (real LLM call results).
- Each sample must include: model name, timestamp, repetition count, and all raw answers.
