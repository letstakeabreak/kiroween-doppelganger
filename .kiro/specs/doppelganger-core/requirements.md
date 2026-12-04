# Requirements — doppelganger-core

Scope: `src/facts.js`, `src/questions.js`, `src/score.js`, `src/steer.js`.
These four modules are pure functions; no DOM access, no network I/O, no LLM calls.

---

## facts.js — Static fact extraction

**R1** When `extractFacts(sourceText, filePath)` is called with a JavaScript or TypeScript source string, it shall return a facts object containing at least the keys `definitions`, `imports`, `callSites`, and `entryPoints`.

**R2** When a function or class declaration is present in `sourceText`, the returned `definitions` array shall include an entry with `{ name, kind, filePath, line }`.

**R3** When a named export is present (`export function`, `export class`, `export const`), the returned `definitions` entry for that symbol shall include `exported: true`.

**R4** When an `import` statement is present, the returned `imports` array shall include an entry with `{ filePath, fromModule, importedNames }` where `importedNames` lists each named binding.

**R5** When a function call expression is present and the callee is statically resolvable to a name, the returned `callSites` array shall include an entry with `{ callerFile, callerFunction, callee, line }`.

**R6** When `extractEntryPoints(packageJson)` is called with a parsed `package.json` object, it shall return the array of paths referenced by the `main`, `module`, `exports`, and `bin` fields, omitting fields that are absent.

**R7** When `sourceText` contains a dynamic call (`eval`, computed member access as a callee, or `Function` constructor), `extractFacts` shall not throw; it shall omit that call from `callSites` and include it in a `dynamicCallSites` array with `{ filePath, line }`.

**R8** When `sourceText` is not valid JavaScript or TypeScript, `extractFacts` shall throw a `FactsParseError` with a `filePath` property set to the supplied `filePath`.

**R9** `extractFacts` shall be a pure function: calling it twice with the same arguments shall return structurally equal objects, and it shall produce no side effects.

---

## questions.js — Deterministic question generation

**R10** When `generateQuestions(facts, seed)` is called, it shall return an object `{ training, heldOut }` where `training` and `heldOut` are each arrays of exactly 20 question objects.

**R11** The union of `training` and `heldOut` shall contain no duplicate question IDs; the two sets shall be disjoint.

**R12** When `generateQuestions` is called twice with the same `facts` and `seed`, it shall return structurally equal `{ training, heldOut }` objects.

**R13** When `generateQuestions` is called with the same `facts` but a different `seed`, the returned question arrays shall differ from those produced with the original seed (the assignment of questions to sets shall change).

**R14** Each question object shall contain at least `{ id, text, answerSet }` where `answerSet` is the ground-truth answer derived from `facts` by static analysis only.

**R15** When `facts` contains fewer than 40 distinct answerable facts, `generateQuestions` shall throw an `InsufficientFactsError` naming the count available and the count required.

**R16** Question text shall be derived deterministically from `facts` by template substitution; no LLM shall be called inside `questions.js`.

---

## score.js — F1 scoring and repetition averaging

**R17** When `scoreAnswer(truthSet, answerSet)` is called with two sets of strings, it shall return `{ precision, recall, f1 }` as numbers in the range [0, 1].

**R18** When `truthSet` and `answerSet` are identical non-empty sets, `scoreAnswer` shall return `{ precision: 1, recall: 1, f1: 1 }`.

**R19** When `answerSet` is empty, `scoreAnswer` shall return `{ precision: 0, recall: 0, f1: 0 }`.

**R20** When `truthSet` is empty, `scoreAnswer` shall return `{ precision: 0, recall: 0, f1: 0 }`.

**R21** `scoreAnswer` shall be order-invariant: the result shall be identical regardless of the order in which elements appear in the input sets.

**R22** When `scoreRepetitions(truthSet, answerSets)` is called with a truth set and an array of answer sets (one per repetition), it shall return `{ mean, stdDev, perRepetition }` where `perRepetition` is the array of individual `f1` scores, `mean` is their arithmetic mean, and `stdDev` is their population standard deviation.

**R23** When `answerSets` contains fewer than 1 element, `scoreRepetitions` shall throw a `RepetitionCountError`.

**R24** `scoreAnswer` shall compute F1 as `(2 * precision * recall) / (precision + recall)`, returning 0 when the denominator is zero.

**R25** Answer string comparison shall be case-insensitive and trim leading and trailing whitespace before comparing.

---

## steer.js — Steering markdown generation

**R26** When `generateSteering(wrongFacts)` is called with an array of fact objects that the agent answered incorrectly, it shall return a non-empty markdown string.

**R27** The returned markdown shall include, for each wrong fact, the fact's `filePath`, `name`, and `kind` and the correct value derived from the fact object — not from an LLM.

**R28** When `wrongFacts` is empty, `generateSteering` shall return an empty string.

**R29** `generateSteering` shall build its output by template substitution into a fixed markdown skeleton; it shall not call any LLM or external service.

**R30** `generateSteering` shall be a pure function: same input, same output; no side effects.

---

## Cross-cutting: held-out isolation

**R31** The `heldOut` questions returned by `generateQuestions` shall never be passed to `generateSteering` or used as input to build the steering document. This constraint is architectural: `steer.js` accepts wrong facts (derived from scoring the `training` questions), not question objects.

**R32** The `training` and `heldOut` questions shall be generated in a single deterministic pass so that neither set can be inferred from the other without the seed.

---

## facts.js — Definition scope and import parsing (additions)

**R33** When `extractFacts` records a `const`, `let`, or `var` declaration that is not preceded by `export`, it shall include that declaration in `definitions` only when its initializer is a function expression, an arrow function, or a class expression. Plain value bindings (e.g. `const x = 42`, `let url = ''`) shall not appear in `definitions`.

**R34** `extractFacts` shall record definitions only for declarations at module scope (brace depth zero). Declarations inside function bodies, class bodies, `if` blocks, loops, or any other nested block shall not appear in `definitions`.

**R35** When `generateQuestions` builds call-site questions, it shall include a callee only when that callee's name appears in `facts.definitions`. Calls to built-in functions, standard-library methods, or names from external packages that are not defined within the analysed repository shall be excluded.

**R36** When `parseImportClause` processes a TypeScript import clause that contains `type` or `typeof` modifiers on individual bindings (e.g. `{ type Foo, typeof Bar }`), or a whole-clause `type` modifier (e.g. `import type { Foo }`), it shall record the bare name (`Foo`, `Bar`) in `importedNames` — the `type` and `typeof` keywords shall not appear in the recorded names.
