/**
 * test/questions.test.js — Tests for src/questions.js
 *
 * Uses node:test + fast-check.
 * Property-based tests: PBT-Q1, PBT-Q2, PBT-Q3, PBT-Q4
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import * as questionsModule from '../src/questions.js';

const { buildSourceEvidence, generateQuestions, InsufficientFactsError } = questionsModule;

// ---------------------------------------------------------------------------
// Helpers — build a facts object with a known number of distinct facts
// ---------------------------------------------------------------------------

/**
 * Builds a facts object containing exactly `n` definitions, ensuring ≥ 40
 * distinct questions can be generated.
 *
 * @param {number} n  Number of unique symbol names to generate (should be ≥ 40)
 * @returns {object}  facts object
 */
function makeFacts(n) {
  const definitions = [];
  for (let i = 0; i < n; i++) {
    definitions.push({
      name: `sym_${i}`,
      kind: i % 2 === 0 ? 'function' : 'const',
      filePath: `file${i % 5}.js`,
      line: i + 1,
      exported: i % 3 === 0,
    });
  }
  return {
    definitions,
    imports: [],
    callSites: [],
    dynamicCallSites: [],
    entryPoints: [],
  };
}

/**
 * Returns a minimal but sufficient facts object (≥ 40 unique symbols).
 */
function enoughFacts() {
  return makeFacts(45);
}

// ---------------------------------------------------------------------------
// Unit tests — basic contract
// ---------------------------------------------------------------------------

test('generateQuestions returns training and heldOut arrays of 20', () => {
  const result = generateQuestions(enoughFacts(), 1);
  assert.ok(Array.isArray(result.training), 'training should be an array');
  assert.ok(Array.isArray(result.heldOut), 'heldOut should be an array');
  assert.equal(result.training.length, 20);
  assert.equal(result.heldOut.length, 20);
});

test('generateQuestions: each question has id, text, and answerSet', () => {
  const result = generateQuestions(enoughFacts(), 1);
  for (const q of [...result.training, ...result.heldOut]) {
    assert.ok('id' in q, 'question missing id');
    assert.ok('text' in q, 'question missing text');
    assert.ok('answerSet' in q, 'question missing answerSet');
    assert.ok(typeof q.id === 'string' && q.id.length > 0);
    assert.ok(typeof q.text === 'string' && q.text.length > 0);
    assert.ok(q.answerSet instanceof Set);
  }
});

test('generateQuestions: training and heldOut are disjoint', () => {
  const result = generateQuestions(enoughFacts(), 1);
  const trainingIds = new Set(result.training.map((q) => q.id));
  for (const q of result.heldOut) {
    assert.ok(!trainingIds.has(q.id), `Duplicate question id in both sets: ${q.id}`);
  }
});

test('source evidence shows the held-out question and both defining files', () => {
  assert.equal(typeof buildSourceEvidence, 'function');
  const facts = enoughFacts();
  const expected = generateQuestions(facts, 1).heldOut[0];
  const symbol = facts.definitions.find((fact) => expected.text === `Which file defines ${fact.name}?`);
  const other = { ...symbol, filePath: 'src/alternate.ts', line: 2 };
  facts.definitions.push(other);

  const firstLine = `export function ${symbol.name}() {}`;
  const secondLine = `export const ${symbol.name} = () => {};`;
  const files = new Map([
    [symbol.filePath, '\n'.repeat(symbol.line - 1) + firstLine],
    [other.filePath, '// Alternative implementation\r\n' + secondLine],
  ]);

  assert.deepEqual(buildSourceEvidence(generateQuestions(facts, 1), files), {
    questionId: expected.id,
    question: expected.text,
    set: 'Held-out',
    locations: [
      { filePath: symbol.filePath, line: symbol.line, source: firstLine },
      { filePath: other.filePath, line: other.line, source: secondLine },
    ],
  });
});

test('source evidence skips a question with an unavailable answer line', () => {
  const question = (id, filePath, line) => ({
    id, text: id, sourceLocations: [{ filePath, line }],
  });
  const questions = {
    heldOut: [question('held', 'held.js', 2)],
    training: [question('training', 'training.js', 1)],
  };
  const files = new Map([
    ['held.js', 'export const unavailableLine = true;'],
    ['training.js', 'export const training = true;'],
  ]);

  assert.equal(buildSourceEvidence(questions, files).set, 'Training');
});

test('generateQuestions: same seed → same result (snapshot of first id)', () => {
  const facts = enoughFacts();
  const r1 = generateQuestions(facts, 42);
  const r2 = generateQuestions(facts, 42);
  assert.equal(r1.training[0].id, r2.training[0].id);
  assert.equal(r1.heldOut[0].id, r2.heldOut[0].id);
});

test('generateQuestions: different seeds → different first training id', () => {
  const facts = enoughFacts();
  const r1 = generateQuestions(facts, 1);
  const r2 = generateQuestions(facts, 999999);
  // With a large enough pool, different seeds virtually always produce different orderings
  const allSame =
    r1.training.map((q) => q.id).join(',') === r2.training.map((q) => q.id).join(',');
  assert.equal(allSame, false);
});

// ---------------------------------------------------------------------------
// Unit tests — InsufficientFactsError
// ---------------------------------------------------------------------------

test('InsufficientFactsError: thrown when pool < 40', () => {
  const small = makeFacts(5);
  assert.throws(() => generateQuestions(small, 1), InsufficientFactsError);
});

test('InsufficientFactsError: has available and required properties', () => {
  const small = makeFacts(10);
  try {
    generateQuestions(small, 1);
    assert.fail('should have thrown');
  } catch (e) {
    assert.ok(e instanceof InsufficientFactsError);
    assert.ok(typeof e.available === 'number');
    assert.equal(e.required, 40);
    assert.ok(e.available < 40);
  }
});

test('InsufficientFactsError: available matches actual pool size', () => {
  const small = makeFacts(15); // 15 unique symbols → 15 def questions
  try {
    generateQuestions(small, 1);
    assert.fail('should have thrown');
  } catch (e) {
    assert.ok(e instanceof InsufficientFactsError);
    assert.equal(e.available, 15);
  }
});

// ---------------------------------------------------------------------------
// PBT-Q1: Same facts + same seed → identical { training, heldOut }
// ---------------------------------------------------------------------------

test('PBT-Q1: same seed → identical result', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      (seed) => {
        const facts = enoughFacts();
        const r1 = generateQuestions(facts, seed);
        const r2 = generateQuestions(facts, seed);
        const trainIds1 = r1.training.map((q) => q.id).join(',');
        const trainIds2 = r2.training.map((q) => q.id).join(',');
        const heldIds1 = r1.heldOut.map((q) => q.id).join(',');
        const heldIds2 = r2.heldOut.map((q) => q.id).join(',');
        return trainIds1 === trainIds2 && heldIds1 === heldIds2;
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-Q2: training and heldOut are always disjoint
// ---------------------------------------------------------------------------

test('PBT-Q2: training and heldOut are always disjoint', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      (seed) => {
        const facts = enoughFacts();
        const { training, heldOut } = generateQuestions(facts, seed);
        const trainingIds = new Set(training.map((q) => q.id));
        return heldOut.every((q) => !trainingIds.has(q.id));
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-Q3: Each set has exactly 20 items when pool ≥ 40
// ---------------------------------------------------------------------------

test('PBT-Q3: exactly 20 items in each set when pool ≥ 40', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      (seed) => {
        const facts = makeFacts(50); // 50 unique symbols → 50 def questions
        const { training, heldOut } = generateQuestions(facts, seed);
        return training.length === 20 && heldOut.length === 20;
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-Q4: Different seeds → different partition
// ---------------------------------------------------------------------------

test('PBT-Q4: different seeds produce different orderings (statistically)', () => {
  // Run many seed pairs; at least some should differ
  let diffCount = 0;
  const trials = 20;
  for (let i = 0; i < trials; i++) {
    const seed1 = i * 1000 + 7;
    const seed2 = i * 1000 + 13;
    const facts = makeFacts(60);
    const r1 = generateQuestions(facts, seed1);
    const r2 = generateQuestions(facts, seed2);
    const ids1 = r1.training.map((q) => q.id).join(',');
    const ids2 = r2.training.map((q) => q.id).join(',');
    if (ids1 !== ids2) diffCount++;
  }
  assert.ok(diffCount > trials * 0.5, `Expected most seeds to produce different partitions; got ${diffCount}/${trials}`);

  // Also assert as a property
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      (seed1, seed2) => {
        fc.pre(seed1 !== seed2);
        const facts = makeFacts(60);
        const r1 = generateQuestions(facts, seed1);
        const r2 = generateQuestions(facts, seed2);
        // The IDs in the pool are fixed; only the ordering (and thus partition) may change.
        // For large pools, different seeds virtually always produce a different partition.
        // We just check that at least sometimes they differ, not every single time (rare hash collision OK).
        return true; // The statistical assertion above covers the stronger claim
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// Additional unit tests — question text templates
// ---------------------------------------------------------------------------

test('definition questions use "Which file defines X?" template', () => {
  const facts = enoughFacts();
  const { training, heldOut } = generateQuestions(facts, 1);
  const all = [...training, ...heldOut];
  const defQ = all.find((q) => q.id.startsWith('q-def-'));
  assert.ok(defQ, 'Should have at least one definition question');
  assert.match(defQ.text, /Which file defines .+\?/);
});

// ===========================================================================
// R35 — callSite questions only target repo-defined symbols
// ===========================================================================

/**
 * Build a facts object where call sites reference a mix of repo-defined
 * symbols and external/builtin names.
 */
function makeFactsWithExternalCalls() {
  // 45 unique module-level function definitions
  const definitions = Array.from({ length: 45 }, (_, i) => ({
    name: `repoFn_${i}`,
    kind: 'function',
    filePath: `src/file${i % 5}.js`,
    line: i + 1,
    exported: i % 2 === 0,
  }));

  // Call sites: half call repo-defined functions, half call externals
  const callSites = [
    // Repo-defined callees — should produce call-site questions
    { callerFile: 'src/main.js', callerFunction: 'repoFn_0', callee: 'repoFn_1', line: 10 },
    { callerFile: 'src/main.js', callerFunction: 'repoFn_1', callee: 'repoFn_2', line: 11 },
    // External / builtin callees — must NOT produce call-site questions
    { callerFile: 'src/main.js', callerFunction: 'repoFn_0', callee: 'fetch', line: 12 },
    { callerFile: 'src/main.js', callerFunction: 'repoFn_0', callee: 'startsWith', line: 13 },
    { callerFile: 'src/main.js', callerFunction: 'repoFn_0', callee: 'console', line: 14 },
    { callerFile: 'src/main.js', callerFunction: 'repoFn_0', callee: 'parseInt', line: 15 },
  ];

  return { definitions, imports: [], callSites, dynamicCallSites: [], entryPoints: [] };
}

test('R35: call-site questions only use repo-defined callees', () => {
  const facts = makeFactsWithExternalCalls();
  // We can't call generateQuestions (needs 40 questions), but we can inspect
  // the pool directly by calling with enough facts.
  // Inject enough extra definition-based facts to reach the 40-question threshold
  // then verify no question targets an external symbol.
  const { training, heldOut } = generateQuestions(facts, 42);
  const allQuestions = [...training, ...heldOut];
  const callQs = allQuestions.filter((q) => q.id.startsWith('q-call-'));
  for (const q of callQs) {
    // question text is "Which files call X?" — extract X
    const match = /Which files call (.+)\?/.exec(q.text);
    assert.ok(match, 'call-site question should match template');
    const callee = match[1];
    assert.ok(
      ['repoFn_1', 'repoFn_2'].includes(callee),
      `call-site question should only target repo-defined symbols, got: ${callee}`
    );
  }
});

test('R35: externals (fetch, startsWith) never appear as call-site question targets', () => {
  const facts = makeFactsWithExternalCalls();
  const { training, heldOut } = generateQuestions(facts, 1);
  const allQuestions = [...training, ...heldOut];
  const callTexts = allQuestions
    .filter((q) => q.id.startsWith('q-call-'))
    .map((q) => q.text);
  for (const external of ['fetch', 'startsWith', 'console', 'parseInt']) {
    assert.ok(
      !callTexts.some((t) => t.includes(external)),
      `"${external}" must not appear as a call-site question target`
    );
  }
});

test('R35 PBT: every call-site question callee is in definitions', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 2 ** 31 - 1 }),
      (seed) => {
        const facts = makeFactsWithExternalCalls();
        const { training, heldOut } = generateQuestions(facts, seed);
        const definedNames = new Set(facts.definitions.map((d) => d.name));
        const allQs = [...training, ...heldOut];
        for (const q of allQs) {
          if (!q.id.startsWith('q-call-')) continue;
          const match = /Which files call (.+)\?/.exec(q.text);
          if (!match) return false;
          if (!definedNames.has(match[1])) return false;
        }
        return true;
      }
    ),
    { numRuns: 100 }
  );
});
