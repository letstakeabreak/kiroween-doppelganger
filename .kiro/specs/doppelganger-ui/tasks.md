# Tasks — doppelganger-ui

Tasks are ordered by dependency. Each task names the files it touches and the requirements it satisfies.

---

## T1 — Implement `src/github.js`

**Source file:** `src/github.js`  
**Test file:** `test/github.test.js`  
**Satisfies:** R1, R2, R3, R4, R5, R6, R7, R8, R9

Steps:
1. Define `RepoUrlError`, `GitHubFetchError`, and `RateLimitError` as named-export Error subclasses.
2. Implement `parseRepoUrl(url)` → `{ owner, repo }`. Accepts `https://github.com/{owner}/{repo}` with optional trailing slash or `.git`. Throws `RepoUrlError` on mismatch.
3. Implement `fetchRepoTree(repoUrl)`:
   - Call `parseRepoUrl` first (throws synchronously for bad URLs).
   - `GET https://api.github.com/repos/{owner}/{repo}/git/trees/HEAD?recursive=1`.
   - On 403/429 throw `RateLimitError`; on other non-2xx throw `GitHubFetchError`.
   - Filter `.tree` to blobs with JS/TS extensions (`.js`, `.ts`, `.jsx`, `.tsx`, `.mjs`, `.cjs`).
   - Cap at 150 files; set `truncated: true` when cap was applied.
   - Return `{ owner, repo, tree, truncated }`.
4. Implement `fetchFileContents(owner, repo, paths)`:
   - Fetch each path from `raw.githubusercontent.com/{owner}/{repo}/HEAD/{path}` sequentially.
   - Track cumulative byte count; stop and set `truncated: true` when it would exceed 1 536 000 bytes.
   - On 403/429 throw `RateLimitError`; on other non-2xx throw `GitHubFetchError`.
   - Return `{ files: Map<path, text>, truncated }`.

Write `test/github.test.js`:
- Unit test: `parseRepoUrl` valid URL → correct owner/repo.
- Unit test: `parseRepoUrl` with `.git` suffix → strips it.
- Unit test: `parseRepoUrl` invalid URL → `RepoUrlError`.
- Unit test: mock `fetch` returning 403 → `RateLimitError`.
- Unit test: mock `fetch` returning 404 → `GitHubFetchError`.
- Unit test: truncation at 150 files — supply mock tree with 200 entries, verify only 150 returned and `truncated: true`.
- Unit test: byte truncation — supply mock responses that sum beyond 1.5 MB, verify `truncated: true` and correct file count.

---

## T2 — Implement `src/agent.js`

**Source file:** `src/agent.js`  
**Test file:** `test/agent.test.js`  
**Satisfies:** R10, R11, R12, R13, R14, R15, R16, R17, R18, R19, R20

Steps:
1. Export `DEFAULT_MODEL = 'claude-haiku-4-5'` as a named export (mutable so tests can override).
2. Implement `askLLM(prompt, apiKey)`:
   - If `apiKey` is falsy, return `{ status: 'awaiting_key' }` immediately — no fetch, no throw.
   - POST to `https://api.anthropic.com/v1/messages` with headers `x-api-key`, `anthropic-version: 2023-06-01`, `content-type: application/json`.
   - On HTTP 429 throw `RateLimitError`.
   - Return `response.content[0].text` as a string.
3. Implement `parseAnswer(text)` → `string[]` using the algorithm in `design.md`.
4. Implement `buildContext(tree, readme, packageJson, steeringMarkdown)` → string.
5. Implement `assemblePrompt(context, question)` → string.
6. Implement `runQuestions(questions, apiKey, context, repetitions)`:
   - For each question, call `askLLM(assemblePrompt(context, q), apiKey)` `repetitions` times.
   - If any call returns `{ status: 'awaiting_key' }`, return `{ status: 'awaiting_key' }` immediately.
   - Collect `parseAnswer` results into `answerSets`.
   - Return `[{ questionId, answerSets }, ...]`.
7. Key detection: in Node.js (when `typeof process !== 'undefined' && process.env?.ANTHROPIC_API_KEY`) read the key; otherwise rely on caller-supplied parameter.

Write `test/agent.test.js`:
- Unit test: `askLLM(prompt, null)` → `{ status: 'awaiting_key' }`, no fetch call.
- Unit test: `askLLM(prompt, '')` → `{ status: 'awaiting_key' }`, no fetch call.
- Unit test: `askLLM(prompt, undefined)` → `{ status: 'awaiting_key' }`, no fetch call.
- Unit test: `askLLM` with stubbed fetch returning `{ content: [{ text: '- foo\n- bar' }] }` → `'- foo\n- bar'`.
- Unit test: `askLLM` with stubbed fetch returning HTTP 429 → `RateLimitError`.
- Unit test: `parseAnswer('- foo\n- bar\n* baz')` → `['foo', 'bar', 'baz']`.
- Unit test: `parseAnswer('1. alpha\n2. beta')` → `['alpha', 'beta']`.
- Unit test: `parseAnswer('\n\n')` → `[]`.
- Unit test: `buildContext(tree, readme, pkg, null)` does not contain "Steering".
- Unit test: `buildContext(tree, readme, pkg, '# Steer\n...')` contains "Steering document".
- Unit test: `runQuestions` with key-less `askLLM` → `{ status: 'awaiting_key' }` after first call.
- Unit test: `runQuestions` with working stubbed `askLLM` → array of length equal to question count.

---

## T3 — Implement `src/ui.js`

**Source file:** `src/ui.js`  
**Satisfies:** R21, R22, R23, R24, R25, R26, R27, R28, R29, R30, R31, R32

Steps:
1. Export all render functions listed in `design.md`: `renderTrueMap`, `renderBeliefMap`, `renderGauge`, `renderComparison`, `renderExorciseButton`, `renderApiKeyInput`, `renderStatus`, `renderLimitationNotice`.
2. `renderTrueMap(container, facts)`: build radial SVG from `facts.definitions` and `facts.imports`. Each file gets a node; each import gets an edge. Add `<title>` per node.
3. `renderBeliefMap(container, questions, answers)`: same SVG layout; colour nodes by per-file correctness. If `answers?.status === 'awaiting_key'` show overlay.
4. `renderGauge(container, value, label)`: simple div-based gauge (or SVG arc). Null value → "Awaiting API key" text.
5. `renderComparison(container, before, after)`: display before/after mean ± stdDev, delta with sign.
6. `renderExorciseButton(container, onClick)`: native `<button>`, disables on click until re-enabled by caller.
7. `renderApiKeyInput(container, onKeySubmit)`: native `<form>` + `<input type="password">` + submit button; hides form after submission; never echoes key back.
8. `renderStatus(container, message, isError)`: renders with `role="alert"` for errors, `role="status"` for info.
9. `renderLimitationNotice(container)`: renders fixed limitation text.
10. All containers are cleared (`.innerHTML = ''`) at the start of each render call.

---

## T4 — Implement `src/main.js`

**Source file:** `src/main.js`  
**Satisfies:** R36, R37, R38, R39, R40, R41, R42

Steps:
1. On DOMContentLoaded, call `renderApiKeyInput`, `renderExorciseButton`, `renderLimitationNotice` for the fixed elements.
2. Listen for the repo URL form submit event.
3. On submit: call `fetchRepoTree` → `fetchFileContents` → `extractFacts` × N → `generateQuestions` → `runQuestions` (training, 3 reps) → `scoreRepetitions` × 20 → `renderTrueMap` + `renderBeliefMap` + `renderGauge`.
4. When any step throws, call `renderStatus` with the error message and return.
5. Store `heldOut`, `wrongFacts`, `beforeScores`, `context` in module-level `let` variables (reset on each new repo submission).
6. Listen for the Exorcise button click.
7. On click: call `generateSteering(wrongFacts)` → `runQuestions(heldOut, apiKey, context + steeringMarkdown, 3)` → `scoreRepetitions` × 20 → `renderComparison`.
8. API key: retrieved from `renderApiKeyInput`'s `onKeySubmit` callback or from `process.env` in Node. Stored in a closure variable only; never written to `localStorage`.
9. Call `renderLimitationNotice` once after the first successful analysis.

---

## T5 — Implement `index.html` and `src/style.css`

**Files:** `index.html`, `src/style.css`  
**Satisfies:** R33, R34, R35

Steps:
1. Write `index.html` with the layout skeleton from `design.md`. Include `<meta charset="UTF-8">`, viewport meta, and `<link rel="stylesheet" href="src/style.css">`.
2. Write `src/style.css` with CSS custom properties, layout grid/flex, component classes, flicker animation, focus ring, `prefers-reduced-motion` override.
3. Add `vite.config.js` if absent (minimal config sufficient for `npm run build`).

---

## T6 — Write tests `test/github.test.js` and `test/agent.test.js`

**Files:** `test/github.test.js`, `test/agent.test.js`  
**Satisfies:** test coverage for R1–R20 (offline paths)

Refer to the test lists in T1 and T2. Use `node:test` and `assert`; stub `fetch` via `globalThis.fetch = async () => ...` for the duration of each test, restoring it after. No new `npm` packages.

---

## T7 — Run `npm test` and `npm run build` until both pass

**Command:** `npm test` (runs `node --test test/`) and `npm run build` (runs `vite build`)

All tests in `test/` must pass with zero failures. The Vite build must complete with no errors (warnings about unused CSS variables are acceptable). Fix any import paths, missing exports, or syntax errors revealed by the test or build runner before marking this task complete.
