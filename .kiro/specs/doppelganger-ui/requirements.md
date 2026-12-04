# Requirements — doppelganger-ui

Scope: `src/github.js`, `src/agent.js`, `src/ui.js`, `src/main.js`, `index.html`, `src/style.css`.

These modules handle all network I/O, LLM calls, DOM rendering, and application wiring.
They depend on the pure modules from `doppelganger-core` (`facts.js`, `questions.js`, `score.js`, `steer.js`) but do not duplicate their logic.

---

## github.js — GitHub API and raw file fetching

**R1** When `fetchRepoTree(repoUrl)` is called with a public GitHub repository URL in the form `https://github.com/{owner}/{repo}`, it shall fetch the full recursive file tree via the GitHub REST API (`/repos/{owner}/{repo}/git/trees/HEAD?recursive=1`) and return an array of tree entry objects, each containing at least `{ path, type, size }`.

**R2** When the number of JS and TS files in the tree exceeds 150, `fetchRepoTree` shall return only the first 150 by tree order and include a `truncated: true` flag on the returned result object.

**R3** When the cumulative size of JS and TS files would exceed 1.5 MB, `fetchRepoTree` shall stop fetching file contents at that boundary and include a `truncated: true` flag.

**R4** When `fetchFileContents(owner, repo, paths)` is called with an array of file paths, it shall fetch each file from `https://raw.githubusercontent.com/{owner}/{repo}/HEAD/{path}` and return a Map from path to source text string.

**R5** When the GitHub API returns a 403 or 429 status code, `fetchRepoTree` or `fetchFileContents` shall throw a `RateLimitError` with a human-readable `message` that names the HTTP status and suggests adding a `GITHUB_TOKEN`.

**R6** When the GitHub API returns any other non-2xx status, `fetchRepoTree` or `fetchFileContents` shall throw a `GitHubFetchError` with a `message` containing the HTTP status code and URL.

**R7** When the supplied `repoUrl` does not match the `https://github.com/{owner}/{repo}` pattern, `fetchRepoTree` shall throw a `RepoUrlError` synchronously before making any network request.

**R8** `github.js` shall export `fetchRepoTree`, `fetchFileContents`, `RateLimitError`, `GitHubFetchError`, and `RepoUrlError` as named exports.

**R9** `github.js` shall filter the tree to JS and TS files only (extensions `.js`, `.ts`, `.jsx`, `.tsx`, `.mjs`, `.cjs`) when fetching file contents; files of other types shall be excluded from the content-fetch step but kept in the tree array for display.

---

## agent.js — LLM context assembly and questioning

**R10** `agent.js` shall export a single function `askLLM(prompt, apiKey)` that sends a request to the Anthropic Messages API (`https://api.anthropic.com/v1/messages`) using the provided `apiKey` and returns the model's text reply as a string.

**R11** When `apiKey` is falsy (empty string, `null`, or `undefined`), `askLLM` shall return the object `{ status: 'awaiting_key' }` without making any network request and without throwing.

**R12** `askLLM` shall never invent, simulate, or hard-code any answer. The only valid return values are a string (model reply) or `{ status: 'awaiting_key' }`.

**R13** `agent.js` shall export `buildContext(tree, readme, packageJson, steeringMarkdown)` which returns a string that concatenates the file tree listing, README content, `package.json` content, and optionally the steering markdown in that order. When `steeringMarkdown` is falsy, it shall be omitted from the output.

**R14** `agent.js` shall export `assemblePrompt(context, question)` which returns a prompt string that presents the context followed by the question text and instructs the model to answer with a plain list, one item per line.

**R15** `agent.js` shall export `runQuestions(questions, apiKey, context, repetitions)` which calls `askLLM` once per question per repetition (total `questions.length × repetitions` calls) and returns an array of `{ questionId, answerSets }` objects where `answerSets` is an array of parsed string arrays (one per repetition).

**R16** When any `askLLM` call during `runQuestions` returns `{ status: 'awaiting_key' }`, `runQuestions` shall immediately stop and return `{ status: 'awaiting_key' }` without making further LLM calls.

**R17** `agent.js` shall parse the LLM's text reply into an answer set by splitting on newlines, stripping bullet markers (`-`, `*`, numbered prefixes), and trimming whitespace from each line; empty lines shall be dropped.

**R18** `agent.js` shall read the API key from the `ANTHROPIC_API_KEY` environment variable when running in Node.js (i.e., when `typeof process !== 'undefined' && process.env`). In a browser context the key must be supplied as a parameter; it shall never be persisted to `localStorage` or sent to any first-party server.

**R19** `agent.js` shall export `RateLimitError` for cases when the Anthropic API returns HTTP 429.

**R20** The model identifier used for all calls shall be `claude-haiku-4-5` unless overridden by an exported constant `DEFAULT_MODEL` that callers may replace; it shall never be hard-coded inside `askLLM` itself.

---

## ui.js — Visualisation, animation, and interaction

**R21** `ui.js` shall export `renderTrueMap(container, facts)` which draws a node-link diagram (SVG or Canvas) of the files and their relationships derived from `facts`. Each node represents a file; edges represent import relationships. Node colour shall use the ghost-green accent (`#39ff14` or similar).

**R22** `ui.js` shall export `renderBeliefMap(container, questions, answers)` which draws a matching diagram based on the agent's answers. Nodes that the agent answered correctly shall render in ghost green; nodes with any incorrect answer shall render in blood red (`#c0392b` or similar) with a flickering animation (the "possessed" effect).

**R23** When `renderBeliefMap` is called with `{ status: 'awaiting_key' }` as the `answers` argument, it shall display the container with an overlay reading "Awaiting API key" in place of the belief map content; it shall not render any agent-answer data.

**R24** The possessed-file flicker animation shall be implemented with a CSS `@keyframes` animation that alternates opacity and a subtle text-shadow glow. When the user's system preference is `prefers-reduced-motion: reduce`, the animation shall be replaced with a static blood-red highlight and no motion.

**R25** `ui.js` shall export `renderGauge(container, value, label)` which renders an agreement-rate gauge showing a numeric percentage and a text label. When `value` is `null`, the gauge shall display the label "Awaiting API key" instead of a number.

**R26** `ui.js` shall export `renderComparison(container, beforeScore, afterScore)` which renders a before/after comparison showing the F1 mean and standard deviation for both runs. The delta (`afterScore.mean − beforeScore.mean`) shall be displayed prominently with a `+` or `−` sign.

**R27** `ui.js` shall export `renderExorciseButton(container, onClick)` which renders a button labelled "Exorcise" that calls `onClick` when activated. The button shall be focusable via keyboard (native `<button>` element) and shall show a visible focus ring that meets WCAG 2.1 AA contrast requirements against the dark background.

**R28** `ui.js` shall export `renderApiKeyInput(container, onKeySubmit)` which renders a labelled text input for the API key. The input shall have `type="password"`, a visible label, and shall call `onKeySubmit(key)` when the user submits the form. The key shall not be echoed back into the DOM after submission.

**R29** `ui.js` shall export `renderStatus(container, message)` which renders a status or error message in the container. Error messages shall use the blood-red accent; informational messages shall use ghost green.

**R30** `ui.js` shall export `renderLimitationNotice(container)` which renders the fixed text: "Static analysis covers JS and TS files only. Dynamic calls, `eval`, and reflection are not tracked."

**R31** All interactive elements in `ui.js` shall be reachable and operable via keyboard alone; focus order shall follow DOM order; focus indicators shall be visible.

**R32** `ui.js` shall be the only module that accesses `document` or any other DOM API. No DOM access shall appear in `github.js`, `agent.js`, `main.js`, `facts.js`, `questions.js`, `score.js`, or `steer.js`.

---

## index.html and style.css — Application shell and theme

**R33** `index.html` shall load `src/main.js` as an ES module (`<script type="module">`), define the top-level layout containers that `ui.js` targets, and include no inline scripts beyond the single module entry point.

**R34** The application shall use a dark background (near-black, `#0a0a0a` or similar), ghost-green (`#39ff14`) as the primary accent, and blood-red (`#c0392b`) as the error/possessed accent. Body text shall use a monospace or serif font that evokes a gothic, crypt-like aesthetic.

**R35** `src/style.css` shall define the base layout, the colour variables, the gauge styles, the map container styles, the possessed-file animation keyframes, and the focus-ring override in one file. Component-specific classes shall be prefixed (e.g., `dg-map`, `dg-gauge`, `dg-button`).

---

## main.js — Application wiring

**R36** `src/main.js` shall be the browser entry point. It shall import from `github.js`, `facts.js`, `questions.js`, `agent.js`, `score.js`, `steer.js`, and `ui.js` and wire them together to implement the full user journey described in `product.md`.

**R37** When the user submits a repository URL, `main.js` shall call `fetchRepoTree`, then `fetchFileContents`, then `extractFacts` per file, then `generateQuestions`, then `runQuestions` (training set, 3 repetitions), then `scoreRepetitions`, then render both maps and the gauge.

**R38** When the user clicks "Exorcise", `main.js` shall call `generateSteering` with the wrong facts from the training-round scoring, then `runQuestions` again with the held-out set and the steering document added to context, then `scoreRepetitions`, then `renderComparison`.

**R39** `main.js` shall pass the user's API key (from the key-input form or from `process.env.ANTHROPIC_API_KEY`) to `agent.js` functions; it shall never store the key in `localStorage` or in any module-level variable that persists across page navigations.

**R40** When `fetchRepoTree` or `fetchFileContents` throws `RateLimitError` or `GitHubFetchError`, `main.js` shall call `renderStatus` with a human-readable error message and halt the pipeline.

**R41** When `generateQuestions` throws `InsufficientFactsError`, `main.js` shall call `renderStatus` explaining the shortfall and halt the pipeline.

**R42** `main.js` shall call `renderLimitationNotice` once after the analysis completes.
