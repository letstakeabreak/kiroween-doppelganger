# Honesty — Doppelgänger

This project makes quantitative claims about AI agent accuracy. These rules exist to ensure every number displayed or reported is real.

## Never fabricate results
Do not hardcode, mock, or manually adjust agreement rates, F1 scores, or before/after deltas anywhere in the app or its documentation. Every number shown must trace back to an actual computation on actual data.

## Ground truth comes only from static analysis
Correct answers to every question are derived by running `facts.js` on the target repository's source files. No LLM, human judgment, or heuristic sets the ground truth. If `facts.js` cannot extract an answer for a question, that question is dropped — not answered by other means.

## Scoring is set comparison (F1), never an LLM
`score.js` computes precision, recall, and F1 by comparing the agent's answer set against the ground-truth set. An LLM must not be called to judge whether an answer is "close enough." Partial credit is not awarded outside of the F1 formula.

## Steering documents are generated from static facts
`steer.js` builds steering markdown by substituting static-analysis facts into a template. If an LLM is used to rephrase or summarise any part of a generated steering document, the UI must display that fact explicitly (e.g., "LLM-summarised section") alongside the raw static facts it was derived from.

## Held-out questions are never reused for retesting
`questions.js` splits the 40 questions into two disjoint sets: 20 training questions used in the first agent call, and 20 held-out questions used in the second call (after steering). The improvement metric is computed only over the held-out set. The held-out set must not be used to generate or tune the steering document.

## Pre-recorded sample runs must show provenance
Every JSON file in `src/samples/` must contain:
- `model`: the exact model identifier used (e.g., `"gpt-4o-2024-11-20"`).
- `timestamp`: ISO 8601 datetime of the run.
- `repetitions`: how many times each question was asked (minimum 3; answers are averaged and variance is shown in the UI).

Displaying a sample result without these three fields is not permitted.

## Limitations must be stated, not hidden
The UI must display the following limitation where analysis results are shown: "Static analysis covers JS and TS files only. Dynamic calls, `eval`, and reflection are not tracked."
