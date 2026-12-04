# Tasks — doppelganger-core

Tasks are ordered by dependency. Each task names the files it touches and the requirements it satisfies. No application code exists yet; these tasks drive the first implementation pass.

---

## T1 — Scaffold module stubs

**Source files:** `src/facts.js`, `src/questions.js`, `src/score.js`, `src/steer.js`  
**Satisfies:** R1, R10, R17, R26

Create each file with named exports and JSDoc signatures matching the schemas in `design.md`. No logic yet — each exported function throws `new Error('not implemented')`. This lets test files import without crashing and establishes the public API surface before any implementation begins.

---

## T2 — Implement `extractFacts` and `extractEntryPoints`

**Source file:** `src/facts.js`  
**Test file:** `src/facts.test.js`  
**Satisfies:** R1, R2, R3, R4, R5, R6, R7, R8, R9

Steps:
1. Add Acorn (or Meriyah) as a dev dependency for JS parsing; add the `typescript` package for TS parsing.
2. Implement `extractFacts(sourceText, filePath)`: walk the AST and populate `definitions`, `imports`, `callSites`, and `dynamicCallSites`.
3. Implement `extractEntryPoints(packageJson)`: read `main`, `module`, `exports`, and `bin` fields, omitting absent fields.
4. Define `FactsParseError` as a named export (custom Error subclass with a `filePath` property); throw it on parse failure (R8).
5. Collect `eval`, computed-callee calls, and `Function` constructor calls into `dynamicCallSites` instead of throwing (R7).

Write `src/facts.test.js`:
- Unit tests for each output field (definitions, imports, call sites, dynamic call sites, entry points).
- Unit test: invalid source → `FactsParseError` with correct `filePath`.
- Property-based tests PBT-F1 through PBT-F4 using `fast-check`.

---

## T3 — Implement `generateQuestions`

**Source file:** `src/questions.js`  
**Test file:** `src/questions.test.js`  
**Satisfies:** R10, R11, R12, R13, R14, R15, R16

Steps:
1. Implement a pure-JS seeded PRNG (mulberry32 is sufficient; keep it internal to this module).
2. Build the question pool from the four template types defined in `design.md` (definitions, imports, callSites, entryPoints).
3. Assign stable `id` values by hashing template name + primary key (e.g., symbol name).
4. Deduplicate by `id`.
5. Define `InsufficientFactsError` as a named export; throw it when pool size < 40, including `available` and `required` properties (R15).
6. Fisher-Yates shuffle the deduplicated pool with the PRNG; assign the first 20 to `training`, the next 20 to `heldOut`.

Write `src/questions.test.js`:
- Unit test: known facts + fixed seed → snapshot of first question `id` in each set.
- Unit test: pool < 40 → `InsufficientFactsError` with correct counts.
- Property-based tests PBT-Q1 through PBT-Q4 using `fast-check`.

---

## T4 — Implement `scoreAnswer` and `scoreRepetitions`

**Source file:** `src/score.js`  
**Test file:** `src/score.test.js`  
**Satisfies:** R17, R18, R19, R20, R21, R22, R23, R24, R25

Steps:
1. Implement string normalisation: `s => s.toLowerCase().trim()` applied to every element before set comparison (R25).
2. Implement `scoreAnswer(truthSet, answerSet)` using the formula from `design.md` (R24). Both parameters may be arrays or Sets.
3. Implement `scoreRepetitions(truthSet, answerSets)` returning `{ mean, stdDev, perRepetition }` using population standard deviation (R22).
4. Define `RepetitionCountError` as a named export; throw it when `answerSets` is empty (R23).

Write `src/score.test.js`:
- Unit tests: identical sets → 1, empty answer → 0, empty truth → 0, known partial overlap → expected numeric values.
- Unit test: `stdDev = 0` when all three repetition sets are identical.
- Unit test: `scoreRepetitions` with empty array → `RepetitionCountError`.
- Property-based tests PBT-S1 through PBT-S5 using `fast-check`.

---

## T5 — Implement `generateSteering`

**Source file:** `src/steer.js`  
**Test file:** `src/steer.test.js`  
**Satisfies:** R26, R27, R28, R29, R30, R31

Steps:
1. Implement `generateSteering(wrongFacts)` using the three-section template skeleton from `design.md`.
2. Return `""` immediately when `wrongFacts` is empty (R28).
3. Emit each section only when at least one wrong fact of that type (`definition`, `import`, `entryPoint`) is present.
4. Do not import `agent.js`, `questions.js`, or any module that calls `fetch` (R29).
5. Add a JSDoc comment noting that `wrongFacts` must be fact objects (from scoring), not question objects, to guard against misuse of the API (R31).

Write `src/steer.test.js`:
- Unit test PBT-ST1: `generateSteering([])` returns `""`.
- Property-based test PBT-ST2: output contains each `name` and `filePath` from arbitrary `wrongFacts`.
- Property-based test PBT-ST3: same `wrongFacts` → same output on two calls.

---

## T6 — Verify held-out isolation (architecture review)

**Files reviewed:** `src/questions.js`, `src/steer.js`  
**Satisfies:** R31, R32

Confirm by code inspection:
- `steer.js` has no `import` of `questions.js` and no parameter that accepts a `{ id, text, answerSet }` shape.
- `heldOut` is returned to the caller of `generateQuestions` and consumed nowhere inside `questions.js` or `steer.js`.
- The JSDoc on `generateSteering` documents that its input is wrong-fact objects, not question objects.

If any violation is found, fix it before proceeding to T7.

---

## T7 — Run full test suite and confirm all properties pass

**Command:** `node --test src/**/*.test.js`  
**Satisfies:** all R-numbers via test coverage

All unit tests and property-based tests must pass with zero failures. fast-check runs at least 100 examples per property by default; do not lower this. If fast-check produces a shrunk counterexample, fix the implementation — do not adjust the property to exclude the failing case. Record the final pass output before moving on to `agent.js`.
