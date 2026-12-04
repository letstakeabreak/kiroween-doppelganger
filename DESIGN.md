# Doppelgänger design

Doppelgänger lets developers inspect whether an AI agent's answers about a repository agree with facts from the source code. It combines JavaScript and TypeScript analysis, set-based scoring and steering generation in a file comparison workspace.

## Interface

The interface uses white `#FFFFFF`, grey surfaces `#F5F5F7`, graphite `#1F2123` and blue `#0B65DF`. Green `#1A7F37` and red `#C4302B` mark improved and worse questions, always next to a text label. The first screen pairs the repository input with the recorded result, so the purpose is visible before any input. Source evidence shows the declaration line highlighted with three lines of context, in the manner of code review tools.

The repository contains analysed files. A source question points to exact declaration lines in one or more files. Source evidence belongs to the selected file. A separate comparison view shows results from the pinned evaluation, including its source revision. The Node process holds the model credential for authorized runs.

| State | First useful action |
| --- | --- |
| Start | Analyse a public repository |
| Loading | Read which step is in progress |
| Invalid or inaccessible repository | Correct the address or retry |
| Partial or empty source | Review scan coverage and open available files |
| Source ready | Follow a declaration or choose another file |
| Saved comparison ready | Open the paired scores and question breakdown |
| Prepared local session | Start the comparison from the review view |
| Interrupted session | Read the error and contact the review host |

The selected path is the shared heading above the Source and Agent panes. Source shows the exact captured declaration for that file. A generated definition question identifies its split and labels the declaration as an expected source location. Other cases use a declaration-only or empty state. The Agent pane opens the separate comparison view. The results identify their own repository revision, so the user can tell which input they refer to.

At narrow widths the file selector precedes the same shared heading and the two panes stack in reading order. Repository maps share one sorted coordinate list and make resolved relative imports visible in the source view. An accessible file list provides equivalent file selection.

| Criterion | Prior browser state | Current browser state |
| --- | --- | --- |
| Shared file identity | Changing the selected record could leave the repository-wide proof from another file above it | File selection changes the heading, declaration and Agent data together |
| Evidence status | A held-out question could appear next to a panel aimed at training | The Source pane labels the split or declaration-only evidence. The review identifies the pinned repository for the displayed results |
| Path action | The proof path moved focus to the record title | The proof path moves focus directly to the declaration |

Field reference on November 28, 2026 was the [VESA floating speaker display](https://drive.google.com/file/d/1ULxAwx22oDm9AoydVNUQ7Hyp_6QggAxs/view). The same speaker established a comparison point across mounting orientations. For the task of finding one named file, the [file-first Figma study](https://www.figma.com/design/8ED7q8x7R9phGuKNEAXx25?node-id=22-64) keeps the file name above the two kinds of record. The [question-first study](https://www.figma.com/design/8ED7q8x7R9phGuKNEAXx25?node-id=22-89) works from a known question, so it omits files beyond the question bank.

## Data flow

1. The browser reads a public GitHub repository tree and fetches JavaScript and TypeScript files, the README, and package metadata.
2. The static analyzer extracts definitions, imports, call sites, and package entry points. A fixed seed generates 20 training questions and 20 held-out questions when enough facts are available.
3. The keyless path displays coverage, a file index and the paired repository maps. Source evidence traces one definition question to the lines analyzed when questions are available. It needs network access to GitHub.
4. The Node recorder assembles context from the pinned Git tree, README excerpt and package metadata. It generates steering from exact missed training definitions and applies set F1 to both held-out passes.
5. Each pass asks the same questions once with the same model settings. The second pass includes steering. A completed record contains only metadata and score counts. The browser can recalculate the scores from a saved record or request a prepared run on the loopback review server.

## Implementation boundaries

- `src/facts.js`, `src/questions.js`, `src/score.js`, and `src/steer.js` hold the core logic.
- `src/github.js` loads public GitHub data. `scripts/record.js` owns the approved Node model request. `scripts/review-server.js` serves the local review flow.
- `src/main.js` connects the pipeline to the page. `src/records.js` builds the common file index and `src/ui.js` renders it.
- The `repo-facts` development MCP server reuses the static analyzer and has its own locked npm dependencies.
- Kiro CLI produced the steering rules, requirements, designs, task lists, and hook configurations in `.kiro/`. The specifications document the work as originally scoped. The README is the current setup guide.

The analyzer has partial CommonJS support and cannot resolve dynamic calls or reflection. The model runner represents a constrained experimental agent with limited repository context.
