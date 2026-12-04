# Design — doppelganger-core

## Module responsibilities

| Module | Input | Output | Side effects |
|---|---|---|---|
| `facts.js` | Source text string + file path | Facts object | None |
| `questions.js` | Facts object + integer seed | `{ training[20], heldOut[20] }` | None |
| `score.js` | Truth set + answer set(s) | `{ precision, recall, f1 }` or `{ mean, stdDev, perRepetition }` | None |
| `steer.js` | Array of wrong-fact objects | Markdown string | None |

All four modules are pure. They receive data from callers; they never fetch, write to the DOM, or call an LLM.

---

## Data flow

```
github.js
  └─ fetches file tree + raw source text
        │
        ▼
facts.js: extractFacts(sourceText, filePath) × N files
facts.js: extractEntryPoints(packageJson)
        │
        ▼ facts object
        │
questions.js: generateQuestions(facts, seed)
        │
        ├─ training[20] ──────────────────────────────────► agent.js (first call)
        │                                                        │
        │                                                   answers[20]
        │                                                        │
        │                                    score.js: scoreRepetitions(truthSet, answerSets × 3)
        │                                                        │
        │                                    wrongFacts ◄────────┘
        │                                         │
        │                                   steer.js: generateSteering(wrongFacts)
        │                                         │
        │                                  steeringMarkdown
        │                                         │
        └─ heldOut[20] ───────────────────────────► agent.js (second call, with steeringMarkdown)
                                                        │
                                                   answers[20]
                                                        │
                                         score.js: scoreRepetitions(truthSet, answerSets × 3)
                                                        │
                                                     ui.js (before / after delta)
```

The `heldOut` set flows only to `agent.js` for the second call. It never touches `steer.js`.

---

## facts object schema

```js
{
  definitions: [
    { name: string, kind: 'function'|'class'|'const'|'let'|'var', filePath: string, line: number, exported: boolean }
  ],
  imports: [
    { filePath: string, fromModule: string, importedNames: string[] }
  ],
  callSites: [
    { callerFile: string, callerFunction: string|null, callee: string, line: number }
  ],
  dynamicCallSites: [
    { filePath: string, line: number }
  ],
  entryPoints: string[]   // paths from package.json main/module/exports/bin
}
```

---

## question object schema

```js
{
  id: string,            // stable hash of template + key, e.g. "q-def-scoreAnswer"
  text: string,          // natural-language question, e.g. "Which file defines scoreAnswer?"
  answerSet: Set<string> // ground-truth answers from static analysis
}
```

---

## Question generation algorithm

1. Build a pool of candidate (template, fact) pairs from the facts object. Each template type maps to one fact field:
   - `definitions` → "Which file defines X?"
   - `imports` → "What does Y import from Z?"
   - `callSites` → "Which functions call X?"
   - `entryPoints` → "What are the entry points?"
2. Deduplicate by question ID (hash of template + primary key).
3. If the pool has fewer than 40 items, throw `InsufficientFactsError`.
4. Seed a deterministic PRNG (mulberry32 or similar pure-JS implementation) with `seed`.
5. Fisher-Yates shuffle the pool using the PRNG.
6. Assign the first 20 shuffled items to `training`, the next 20 to `heldOut`.

This guarantees disjointness and determinism without any external library.

---

## score.js algorithm

### scoreAnswer

```
tp        = |truthSet ∩ answerSet|   (after normalising: lowercase, trim)
precision = tp / |answerSet|          (0 if answerSet empty)
recall    = tp / |truthSet|           (0 if truthSet empty)
f1        = 2·precision·recall / (precision + recall)   (0 if denominator is 0)
```

### scoreRepetitions

```
scores = answerSets.map(a => scoreAnswer(truthSet, a).f1)
mean   = Σscores / n
stdDev = sqrt(Σ(score − mean)² / n)   // population standard deviation
```

---

## steer.js template skeleton

The steering document has three sections, each filled by template substitution:

```markdown
# Repository fact sheet

## Symbol definitions
<!-- for each wrong definition fact -->
- `{name}` ({kind}) is defined in `{filePath}` at line {line}.

## Import relationships
<!-- for each wrong import fact -->
- `{filePath}` imports `{importedNames}` from `{fromModule}`.

## Entry points
<!-- for each wrong entry-point fact -->
- Entry point: `{path}`
```

A section is omitted entirely when no wrong facts of that type exist. When `wrongFacts` is empty, `generateSteering` returns `""`.

---

## Property-based testing with fast-check

The properties below shall be expressed as `fc.property(...)` assertions in the test files.

### facts.js — src/facts.test.js

| ID | Property | Generators |
|---|---|---|
| PBT-F1 | `extractFacts` never throws for any valid JS source string | `fc.string()` filtered to parseable JS |
| PBT-F2 | Every entry in `definitions` has `name`, `kind`, `filePath`, and `line` | arbitrary JS source with known symbols |
| PBT-F3 | `extractFacts` is idempotent: calling it twice yields structurally equal results | `fc.string()` (valid JS) |
| PBT-F4 | A symbol declared with `export` has `exported: true`; one without has `exported: false` | `fc.boolean()` toggles export keyword |

### questions.js — src/questions.test.js

| ID | Property | Generators |
|---|---|---|
| PBT-Q1 | Same `facts` + same `seed` → identical `{ training, heldOut }` | `fc.integer()` as seed |
| PBT-Q2 | `training` and `heldOut` are always disjoint (no shared `id`) | `fc.integer()` as seed |
| PBT-Q3 | Each set has exactly 20 items when pool ≥ 40 | constructed facts object with ≥ 40 facts |
| PBT-Q4 | Different seeds → different partition (statistically; allow rare collision for tiny pools) | two distinct `fc.integer()` seeds |

### score.js — src/score.test.js

| ID | Property | Generators |
|---|---|---|
| PBT-S1 | `f1` is in [0, 1] for all non-empty set pairs | `fc.array(fc.string())` for both inputs |
| PBT-S2 | `f1 = 1` iff `truthSet = answerSet` (non-empty) | `fc.array(fc.string(), {minLength:1})` |
| PBT-S3 | Result is order-invariant: shuffling input arrays does not change output | shuffle both arrays with `fc.shuffledSubarray` |
| PBT-S4 | Empty `answerSet` → `f1 = 0` | any non-empty `truthSet` |
| PBT-S5 | `stdDev = 0` when all repetitions produce the same F1 | repeated identical `answerSet` |

### steer.js — src/steer.test.js

| ID | Property | Generators |
|---|---|---|
| PBT-ST1 | `generateSteering([])` returns `""` | unit test (no generator needed) |
| PBT-ST2 | Output contains each `name` and `filePath` from `wrongFacts` | `fc.array(fc.record({ name: fc.string(), filePath: fc.string(), kind: fc.constantFrom('function','class','const') }))` |
| PBT-ST3 | `generateSteering` is pure: same input → same output | same generator called twice |
