# Doppelgänger

Doppelgänger traces questions about JavaScript and TypeScript repositories to their source. Its comparison measures agreement on the same held-out questions before and after adding steering facts.

## Run locally

Verified with Node.js 26.8.2 and npm 11.19.1. The full test suite includes a stdio MCP server with its own dependencies.

```sh
npm ci
npm ci --prefix mcp/repo-facts
npm test
npm run build
npm run dev
```

Open http://localhost:5173 and paste a public JavaScript or TypeScript GitHub repository URL, such as https://github.com/sindresorhus/ky. Select a file to inspect its declarations and the questions linked to it. The reported source path and line focus the exact declaration. Both repository maps place a file at the same coordinates. Source analysis uses public GitHub access. The browser has no model-key input.

Run `node scripts/facts-snapshot.js` from the repository root to print a local static analysis summary.

## How the experiment works

The analyzer extracts definitions, imports, call sites and entry points. When enough distinct facts are available, seed `20261129` generates 20 training and 20 held-out questions. The Node recorder gives the model the file tree, the first 16 KiB of the README and package metadata. It asks each training question three times and builds steering from the exact definitions missed in training.

Both held-out passes ask the same 20 questions in the same order with the same provider and model (Anthropic `claude-haiku-4-5-20251001` or OpenAI `gpt-6-luna`). Only the second pass receives steering. Each pass asks each question once, so a complete check does not estimate run-to-run variation. A completed recording contains the repository revision, model, seed and paired score counts. The browser recomputes macro F1 and displays all 20 scores.

## Record or review a comparison

The live runner accepts the [pinned public Ky commit](https://github.com/sindresorhus/ky/commit/3541888878c4d303a8bc2ad61815f4e048f55a5d). Use a local Git checkout that contains the commit and a new output path. Pick a provider with `--provider anthropic` (default, `claude-haiku-4-5-20251001`, key in `DOPPEL_ANTHROPIC_API_KEY`) or `--provider openai` (`gpt-6-luna` from the [OpenAI model page](https://developers.openai.com/api/docs/models/gpt-6-luna), key in `DOPPEL_OPENAI_API_KEY`, Responses API with reasoning effort `none`). The operator sets `DOPPEL_MODEL_RUN_APPROVED=1` after direct approval for one run. The runner makes at most 101 requests, shows no provider text in errors and writes the record once.

```sh
npm run record -- --provider openai --checkout /path/to/ky --repository sindresorhus/ky \
  --commit 3541888878c4d303a8bc2ad61815f4e048f55a5d --output /path/to/new-record.json
```

For a browser-triggered local test, use the following entry point instead of the recorder command for the same authorized run. The server listens on the loopback interface and accepts one start attempt per launch. The guest opens the printed address. The Node process supplies model access.

```sh
npm run build
node scripts/review-server.js /path/to/ky sindresorhus/ky \
  3541888878c4d303a8bc2ad61815f4e048f55a5d /path/to/new-record.json
```

For playback, serve a verified recording as `evaluation.json` alongside the built page and open `/?review=1`. Playback makes no model request. The synthetic recordings used for local QA are kept outside the served project source.

### Recorded comparison (OpenAI GPT-6 Luna, 2026-12-05 KST)

`public/evaluation.json` is a real run of `npm run record -- --provider openai` on the pinned Ky commit: model `gpt-6-luna`, seed 20261129, three responses per training question and one response per held-out question in each pass. Held-out macro F1 was 21.1% without steering and 28.4% with the generated steering document. Counting matched answer items per question, 5 of 20 questions improved, 2 got worse and 13 did not change. This is one run with one answer per question, so it says nothing about run-to-run variation or other repositories. The first attempt of the run failed on a transient request error and the second attempt completed; no partial record was kept.

## Kiro CLI comparison (recorded 2026-12-04)

`scripts/kiro-compare.js` asks Kiro CLI the same held-out questions on the pinned Ky commit. Kiro gets the file tree, README and package.json and no tools. The second condition adds a steering file, built from the definitions Kiro missed on the training questions, to the workspace's `.kiro/steering/`. This script batches the 20 questions into one Kiro call per condition and asks each question once, so its protocol differs from `scripts/record.js`.

Result: training mean F1 0, held-out mean F1 0 without steering and 0.05 with steering (one of 20 questions answered correctly). Kiro replied that the source was not provided instead of guessing, so the steering facts helped only for the one definition they covered. This is one run with 20 questions and does not show that steering raises an agent's understanding of a repository in general. Files: [`results/kiro-compare/`](results/kiro-compare/).

## Built with Kiro

The core and UI specs in [`.kiro/specs/`](.kiro/specs/) contain the requirements, designs and tasks. [`.kiro/steering/`](.kiro/steering/) describes the evidence and scoring rules. The repository also contains two hook configurations and a locally tested `repo-facts` MCP server. See [DESIGN.md](DESIGN.md) for the data flow and current implementation boundaries.

The static analyzer has partial CommonJS support. Dynamic calls, `eval` and reflection are outside its coverage. The model represents an agent with the provided context.

[MIT License](LICENSE)
