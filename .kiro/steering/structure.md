# Structure — Doppelgänger

## Repository layout
```
doppelganger/
├── index.html              Entry HTML; loads src/main.js as a module
├── vite.config.js          Vite configuration
├── package.json            Dependencies and npm scripts
├── README.md               Project overview and usage
├── DESIGN.md               Full design document (source of truth for intent)
│
├── src/
│   ├── main.js             Browser entry point; wires UI to all other modules
│   ├── github.js           GitHub API and raw-content fetching
│   ├── facts.js            Static analysis → facts object
│   ├── questions.js        Deterministic question generation and train/held-out split
│   ├── agent.js            LLM calls and agent context assembly
│   ├── score.js            F1 scoring (set comparison, no LLM)
│   ├── steer.js            Steering markdown generation from wrong facts
│   ├── ui.js               Canvas/SVG visualisation, animation, gauges
│   │
│   ├── facts.test.js       Tests for facts.js (node:test + fast-check)
│   ├── questions.test.js   Tests for questions.js
│   ├── score.test.js       Tests for score.js
│   │
│   └── samples/            Pre-recorded run JSON files
│       └── *.json          Each file: { model, timestamp, repetitions, questions, answers }
│
├── mcp/
│   └── repo-facts/
│       ├── index.js        Node stdio MCP server entry point
│       └── package.json    MCP server dependencies (separate from browser bundle)
│
└── .kiro/
    ├── specs/              EARS-style requirement specs
    ├── steering/           This directory — steering documents for Kiro
    ├── hooks/              Kiro hook configurations
    └── mcp/                Kiro MCP server configuration
```

## Naming conventions
- Source files: lowercase, hyphen-separated (`repo-facts`, not `repoFacts` or `RepoFacts`).
- Module exports: named exports only; avoid default exports for testability.
- Test files: same name as the module with `.test.js` suffix, in the same directory.
- Sample files: descriptive names including repo owner and name, e.g., `vitejs-vite-2026-11-29.json`.

## Module boundaries
- `github.js` owns all network I/O for GitHub; other modules receive data from it.
- `facts.js` is pure: given source text, it returns a facts object. No side effects, no I/O.
- `questions.js` is pure: given a facts object and a seed, it returns `{ training, heldOut }`. The two sets never overlap.
- `score.js` is pure: given ground-truth and agent-answer sets, it returns `{ precision, recall, f1 }`.
- `steer.js` is pure: given wrong facts, it returns a markdown string.
- `agent.js` is the only module that calls `fetch` to an LLM endpoint.
- `ui.js` is the only module that touches the DOM.

## State flow
```
github.js → facts.js → questions.js ──┐
                                        ├→ agent.js → score.js → ui.js
                                steer.js ┘
```
Training questions feed the first agent call. Held-out questions feed the second call (after steering). `steer.js` reads wrong facts from the first scoring pass, not from agent answers.

## MCP server scope
`mcp/repo-facts/` is a standalone Node.js package. It must not import anything from `src/`. It is a development tool for Kiro; it is not part of the browser bundle and is not required at runtime.
