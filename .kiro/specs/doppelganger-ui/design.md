# Design — doppelganger-ui

## Module responsibilities

| Module | Input | Output | Side effects |
|---|---|---|---|
| `github.js` | GitHub repo URL or owner/repo + paths | Tree array, `Map<path, text>` | `fetch` to GitHub API and raw.githubusercontent.com |
| `agent.js` | Prompt string + API key | Model reply string or `{ status: 'awaiting_key' }` | `fetch` to Anthropic API |
| `ui.js` | DOM containers + data objects | Mutations to containers | DOM writes only |
| `main.js` | User events (form submit, button click) | Orchestrates all other modules | None beyond calling other modules |

---

## Data flow

```
User submits URL
      │
      ▼
github.js: fetchRepoTree(repoUrl)
      │  tree[]
      ▼
github.js: fetchFileContents(owner, repo, jsPaths)
      │  Map<path, text>
      ▼
facts.js: extractFacts(text, path) × N   +   extractEntryPoints(packageJson)
      │  facts object
      ▼
questions.js: generateQuestions(facts, seed)
      │  { training[20], heldOut[20] }
      │
      ├──training──► agent.js: runQuestions(training, apiKey, context, 3)
      │                    │  [{ questionId, answerSets }] or { status: 'awaiting_key' }
      │                    ▼
      │              score.js: scoreRepetitions × 20
      │                    │  wrongFacts, scores
      │                    ▼
      │              ui.js: renderTrueMap + renderBeliefMap + renderGauge
      │
User clicks Exorcise
      │
      ▼
steer.js: generateSteering(wrongFacts)
      │  steeringMarkdown
      ▼
agent.js: runQuestions(heldOut, apiKey, context + steeringMarkdown, 3)
      │  [{ questionId, answerSets }] or { status: 'awaiting_key' }
      ▼
score.js: scoreRepetitions × 20
      │  afterScores
      ▼
ui.js: renderComparison(container, beforeScores, afterScores)
```

---

## github.js — URL parsing and fetch strategy

### URL parsing

```
parseRepoUrl(url) → { owner, repo }
  - Accepts: https://github.com/{owner}/{repo}
  - Strips trailing slash and optional .git suffix
  - Throws RepoUrlError synchronously if pattern doesn't match
```

### Tree fetch

```
GET https://api.github.com/repos/{owner}/{repo}/git/trees/HEAD?recursive=1
Headers: Accept: application/vnd.github+json
         Authorization: token {GITHUB_TOKEN}   (if env var present)
```

The response `.tree` array is filtered to blobs (type === 'blob'). JS/TS files are identified by extension (`.js`, `.ts`, `.jsx`, `.tsx`, `.mjs`, `.cjs`). The first 150 JS/TS files are kept; the rest are dropped and `truncated: true` is set.

### Content fetch

Files are fetched sequentially (not all in parallel) to avoid saturating the rate limit. Cumulative byte count is tracked; fetching stops when it would exceed 1 536 000 bytes (1.5 MB). Files already counted but not yet fetched when the limit is crossed are excluded; `truncated: true` is set.

### Error classification

| HTTP status | Error class | Message template |
|---|---|---|
| 403, 429 | `RateLimitError` | `"GitHub rate limit hit (HTTP {status}). Add a GITHUB_TOKEN environment variable to increase limits."` |
| any other non-2xx | `GitHubFetchError` | `"GitHub returned HTTP {status} for {url}"` |

---

## agent.js — API surface and prompt format

### askLLM

```js
async function askLLM(prompt, apiKey) → string | { status: 'awaiting_key' }
```

Request body:
```json
{
  "model": DEFAULT_MODEL,
  "max_tokens": 1024,
  "messages": [{ "role": "user", "content": "{prompt}" }]
}
```

Headers: `x-api-key: {apiKey}`, `anthropic-version: 2023-06-01`, `content-type: application/json`.

The function extracts `response.content[0].text` and returns it. On HTTP 429 it throws `RateLimitError`.

### buildContext

```
# File tree
{tree lines joined by \n}

# README
{readme text}

# package.json
{packageJson text}

# Steering document          ← only when steeringMarkdown is present
{steeringMarkdown}
```

### assemblePrompt

```
{context}

Question: {question.text}

Answer with a plain list, one item per line, no extra explanation.
```

### runQuestions return shape

```js
[
  {
    questionId: string,
    answerSets: [string[], string[], string[]]  // 3 repetitions
  },
  ...
]
```

or `{ status: 'awaiting_key' }` when the key is absent.

### Answer parsing

```js
parseAnswer(text) → string[]
  1. Split on \n
  2. Remove lines that are empty after trim
  3. Strip leading bullet markers: /^[\-\*\d]+[\.\)]\s*/
  4. Trim each remaining line
  5. Drop empty strings
```

---

## ui.js — DOM structure and rendering

### Container conventions

Each `render*` function receives a DOM element that it completely owns. It clears the container before rendering. This makes re-rendering idempotent.

### renderTrueMap

Builds an SVG inside the container. Nodes are `<circle>` + `<text>` pairs; edges are `<line>` elements. Layout: a simple force-free radial placement (files sorted alphabetically, placed on a circle). Ghost-green fill for all nodes. Hovering a node shows a tooltip with the file path.

### renderBeliefMap

Same structure as `renderTrueMap` but nodes are coloured by answer accuracy:
- Correct: ghost green (`#39ff14`)
- Incorrect: blood red (`#c0392b`) + class `dg-possessed` for the flicker animation
- When `answers` is `{ status: 'awaiting_key' }`: renders the SVG skeleton with every node labelled "?" and an overlay `<div class="dg-awaiting">Awaiting API key</div>`.

### renderGauge

```html
<div class="dg-gauge">
  <div class="dg-gauge__value">73%</div>
  <div class="dg-gauge__label">Training agreement</div>
</div>
```

When `value` is `null`, replaces the value div content with "Awaiting API key".

### renderComparison

```html
<div class="dg-comparison">
  <div class="dg-comparison__before">Before  F1 0.73 ± 0.04</div>
  <div class="dg-comparison__after"> After   F1 0.89 ± 0.02</div>
  <div class="dg-comparison__delta">+0.16</div>
</div>
```

Delta positive → ghost green; delta negative or zero → blood red.

### renderExorciseButton

```html
<button class="dg-button dg-button--exorcise" type="button">Exorcise</button>
```

The button is disabled (and visually muted) while the exorcism pipeline is running to prevent double-submission.

### renderApiKeyInput

```html
<form class="dg-key-form" autocomplete="off">
  <label for="dg-api-key">Anthropic API key</label>
  <input id="dg-api-key" type="password" spellcheck="false" autocomplete="off" />
  <button type="submit">Set key</button>
</form>
```

After submission, the input is cleared and the form is hidden.

---

## index.html — Layout skeleton

```
<body>
  <header>   title + repo URL form
  <main>
    #dg-status        status/error messages
    #dg-true-map      true map container
    #dg-belief-map    belief map container
    #dg-gauge         gauge container
    #dg-key-form      API key input (hidden after key set)
    #dg-exorcise      exorcise button
    #dg-comparison    before/after comparison
    #dg-limitation    static limitation notice
  </main>
</body>
```

---

## style.css — Theme variables

```css
:root {
  --bg:          #0a0a0a;
  --surface:     #111111;
  --ghost-green: #39ff14;
  --blood-red:   #c0392b;
  --text:        #d0d0d0;
  --text-dim:    #666666;
  --font-mono:   'Courier New', Courier, monospace;
  --focus-ring:  0 0 0 3px var(--ghost-green);
}
```

Possessed animation (skipped when `prefers-reduced-motion: reduce`):

```css
@keyframes dg-flicker {
  0%, 100% { opacity: 1;   text-shadow: 0 0 6px var(--blood-red); }
  50%       { opacity: 0.4; text-shadow: 0 0 2px var(--blood-red); }
}

.dg-possessed {
  animation: dg-flicker 1.4s ease-in-out infinite;
  color: var(--blood-red);
}

@media (prefers-reduced-motion: reduce) {
  .dg-possessed {
    animation: none;
    color: var(--blood-red);
  }
}
```

---

## Accessibility checklist

- All interactive elements are native HTML (`<button>`, `<input>`, `<form>`); no `div` or `span` with click handlers.
- Focus order follows DOM order.
- Focus ring override applied globally: `*:focus-visible { outline: none; box-shadow: var(--focus-ring); }`.
- Colour is never the sole indicator of meaning; labels accompany all coloured states.
- SVG nodes include `<title>` elements for screen-reader description.
- Status messages use `role="status"` or `role="alert"` as appropriate.

---

## Test scope

The following are testable offline (no network, no DOM) and covered in `test/github.test.js` and `test/agent.test.js`:

| Test file | Tests |
|---|---|
| `test/github.test.js` | `parseRepoUrl` valid/invalid; truncation logic (file count, byte count); error classification (403 → RateLimitError, 404 → GitHubFetchError) |
| `test/agent.test.js` | `askLLM` with no key → `{ status: 'awaiting_key' }`; `parseAnswer` strips bullets/empties; `buildContext` omits steering when absent; `runQuestions` stops on `awaiting_key` |

`ui.js` and `main.js` are integration-only and are not covered by offline unit tests in this release.
