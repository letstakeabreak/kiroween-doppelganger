# Product — Doppelgänger

## One-line purpose
Show, side by side, the repository an AI coding agent imagines and the repository static analysis reveals, highlight every disagreement, then generate a steering file that closes the gap — and prove with numbers that the gap actually closes.

## Problem being solved
AI coding agents produce output that is "almost right, but not quite." One measurable source of that error is a wrong mental model of repository structure: which file defines which function, what imports what, where the entry point is. Doppelgänger makes that specific error visible and correctable.

## Core user journey (first 30 seconds of the demo)
1. User pastes a public GitHub repository URL.
2. The app fetches the file tree and sources (up to 150 files, 1.5 MB) and runs static analysis to extract **facts**: which file defines which symbol, import relationships, call graph edges, and entry points.
3. Facts are used to generate 40 questions deterministically (seed-fixed). 20 are used for probing ("training"); 20 are held out for retesting ("held-out").
4. The agent-role LLM receives only the information an agent would have at first contact (file tree, README, package.json) and answers the 20 training questions.
5. The app draws two maps — ground truth vs. agent belief — and marks every mismatch as a "possessed file" with a visual haunting effect. It displays the agreement rate (F1 score).
6. The "Exorcise" button generates a steering document from the wrong facts. The document is built by filling a template with static-analysis facts, not by asking an LLM to summarize.
7. The app re-queries the LLM with the steering document added to context, using the 20 held-out questions. The updated agreement rate is shown alongside the original; the delta is the proof.

## What the app proves
- That repository-structure misunderstanding is real and measurable.
- That a machine-generated steering document can fix it without human curation.
- That the improvement is genuine: held-out questions are never reused for retesting.

## Out of scope for this release
- Repositories with more than 150 files or 1.5 MB of source.
- Languages other than JavaScript and TypeScript (Python support is a cut item).
- Dynamic calls and reflection (stated as a displayed limitation, not silently ignored).
- Server-side storage of user API keys.
