/**
 * test/score.test.js — Tests for src/score.js
 *
 * Uses node:test + fast-check.
 * Property-based tests: PBT-S1, PBT-S2, PBT-S3, PBT-S4, PBT-S5
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { scoreAnswer, scoreRepetitions, RepetitionCountError } from '../src/score.js';

// ---------------------------------------------------------------------------
// Unit tests — scoreAnswer
// ---------------------------------------------------------------------------

test('scoreAnswer: identical sets → { precision:1, recall:1, f1:1 }', () => {
  const result = scoreAnswer(['a', 'b', 'c'], ['a', 'b', 'c']);
  assert.equal(result.precision, 1);
  assert.equal(result.recall, 1);
  assert.equal(result.f1, 1);
});

test('scoreAnswer: empty answerSet → { precision:0, recall:0, f1:0 }', () => {
  const result = scoreAnswer(['a', 'b'], []);
  assert.equal(result.precision, 0);
  assert.equal(result.recall, 0);
  assert.equal(result.f1, 0);
});

test('scoreAnswer: empty truthSet → { precision:0, recall:0, f1:0 }', () => {
  const result = scoreAnswer([], ['a', 'b']);
  assert.equal(result.precision, 0);
  assert.equal(result.recall, 0);
  assert.equal(result.f1, 0);
});

test('scoreAnswer: both empty → { precision:0, recall:0, f1:0 }', () => {
  const result = scoreAnswer([], []);
  assert.equal(result.precision, 0);
  assert.equal(result.recall, 0);
  assert.equal(result.f1, 0);
});

test('scoreAnswer: partial overlap', () => {
  // truth = {a, b, c}, answer = {a, b, x}
  // tp=2, precision=2/3, recall=2/3, f1=2/3
  const result = scoreAnswer(['a', 'b', 'c'], ['a', 'b', 'x']);
  const expected = 2 / 3;
  assert.ok(Math.abs(result.precision - expected) < 1e-10);
  assert.ok(Math.abs(result.recall - expected) < 1e-10);
  assert.ok(Math.abs(result.f1 - expected) < 1e-10);
});

test('scoreAnswer: no overlap → f1=0', () => {
  const result = scoreAnswer(['a', 'b'], ['x', 'y']);
  assert.equal(result.f1, 0);
  assert.equal(result.precision, 0);
  assert.equal(result.recall, 0);
});

test('scoreAnswer: case-insensitive comparison', () => {
  const result = scoreAnswer(['Foo', 'BAR'], ['foo', 'bar']);
  assert.equal(result.f1, 1);
});

test('scoreAnswer: trims whitespace', () => {
  const result = scoreAnswer(['  foo  ', 'bar'], ['foo', '  bar  ']);
  assert.equal(result.f1, 1);
});

test('scoreAnswer: accepts Set inputs', () => {
  const result = scoreAnswer(new Set(['a', 'b']), new Set(['a', 'b']));
  assert.equal(result.f1, 1);
});

test('scoreAnswer: all values are in [0, 1]', () => {
  const result = scoreAnswer(['a', 'b', 'c'], ['b', 'c', 'd']);
  assert.ok(result.precision >= 0 && result.precision <= 1);
  assert.ok(result.recall >= 0 && result.recall <= 1);
  assert.ok(result.f1 >= 0 && result.f1 <= 1);
});

test('scoreAnswer: single element truth and answer, match', () => {
  const result = scoreAnswer(['hello'], ['hello']);
  assert.equal(result.f1, 1);
});

test('scoreAnswer: single element truth and answer, no match', () => {
  const result = scoreAnswer(['hello'], ['world']);
  assert.equal(result.f1, 0);
});

test('scoreAnswer: asymmetric precision and recall', () => {
  // truth = {a, b, c, d}, answer = {a, b}
  // tp=2, precision=2/2=1, recall=2/4=0.5
  const result = scoreAnswer(['a', 'b', 'c', 'd'], ['a', 'b']);
  assert.equal(result.precision, 1);
  assert.equal(result.recall, 0.5);
  assert.ok(Math.abs(result.f1 - (2 * 1 * 0.5) / (1 + 0.5)) < 1e-10);
});

// ---------------------------------------------------------------------------
// Unit tests — scoreRepetitions
// ---------------------------------------------------------------------------

test('scoreRepetitions: returns mean, stdDev, perRepetition', () => {
  const result = scoreRepetitions(['a', 'b'], [['a', 'b'], ['a'], ['a', 'b']]);
  assert.ok('mean' in result);
  assert.ok('stdDev' in result);
  assert.ok('perRepetition' in result);
  assert.ok(Array.isArray(result.perRepetition));
  assert.equal(result.perRepetition.length, 3);
});

test('scoreRepetitions: stdDev = 0 when all repetitions are identical', () => {
  const truth = ['a', 'b', 'c'];
  const answer = ['a', 'b', 'c'];
  const result = scoreRepetitions(truth, [answer, answer, answer]);
  assert.ok(Math.abs(result.stdDev) < 1e-10);
  assert.equal(result.mean, 1);
});

test('scoreRepetitions: empty answerSets → RepetitionCountError', () => {
  assert.throws(() => scoreRepetitions(['a'], []), RepetitionCountError);
});

test('scoreRepetitions: single repetition', () => {
  const result = scoreRepetitions(['a', 'b'], [['a', 'b']]);
  assert.equal(result.mean, 1);
  assert.equal(result.stdDev, 0);
  assert.equal(result.perRepetition.length, 1);
});

test('scoreRepetitions: mean is average of perRepetition', () => {
  const truth = ['a', 'b', 'c', 'd'];
  // Sets with different F1 scores
  const result = scoreRepetitions(truth, [
    ['a', 'b', 'c', 'd'], // f1=1
    ['a'],                 // f1 = 2*(1/1 * 1/4)/(1/1+1/4) = 2*0.25/1.25 = 0.4
    [],                    // f1=0
  ]);
  const expectedMean = (result.perRepetition[0] + result.perRepetition[1] + result.perRepetition[2]) / 3;
  assert.ok(Math.abs(result.mean - expectedMean) < 1e-10);
});

test('scoreRepetitions: population stdDev is correct', () => {
  const truth = ['a'];
  // answer sets that give f1 = 1, 0, 1
  const r = scoreRepetitions(truth, [['a'], ['x'], ['a']]);
  // perRepetition = [1, 0, 1], mean = 2/3
  const mean = 2 / 3;
  const variance = ((1 - mean) ** 2 + (0 - mean) ** 2 + (1 - mean) ** 2) / 3;
  const expectedStdDev = Math.sqrt(variance);
  assert.ok(Math.abs(r.stdDev - expectedStdDev) < 1e-10);
});

// ---------------------------------------------------------------------------
// PBT-S1: f1 is in [0, 1] for all non-empty set pairs
// ---------------------------------------------------------------------------

test('PBT-S1: f1 ∈ [0, 1] for all string pair inputs', () => {
  fc.assert(
    fc.property(
      fc.array(fc.string()),
      fc.array(fc.string()),
      (truth, answer) => {
        const result = scoreAnswer(truth, answer);
        return (
          result.f1 >= 0 &&
          result.f1 <= 1 &&
          result.precision >= 0 &&
          result.precision <= 1 &&
          result.recall >= 0 &&
          result.recall <= 1
        );
      }
    ),
    { numRuns: 200 }
  );
});

// ---------------------------------------------------------------------------
// PBT-S2: f1 = 1 iff truthSet = answerSet (non-empty)
// ---------------------------------------------------------------------------

test('PBT-S2: f1 = 1 iff truth = answer (non-empty)', () => {
  fc.assert(
    fc.property(
      fc.array(fc.string(), { minLength: 1 }),
      (arr) => {
        // Deduplicate and normalise manually
        const normalised = [...new Set(arr.map(s => s.toLowerCase().trim()))].filter(s => s.length > 0);
        if (normalised.length === 0) return true; // skip empty after norm
        const result = scoreAnswer(normalised, normalised);
        return result.f1 === 1;
      }
    ),
    { numRuns: 200 }
  );
});

// ---------------------------------------------------------------------------
// PBT-S3: Order invariance — shuffling input arrays doesn't change output
// ---------------------------------------------------------------------------

test('PBT-S3: result is order-invariant', () => {
  fc.assert(
    fc.property(
      fc.array(fc.string(), { minLength: 0, maxLength: 20 }),
      fc.array(fc.string(), { minLength: 0, maxLength: 20 }),
      (truth, answer) => {
        const r1 = scoreAnswer(truth, answer);
        // Reverse both arrays
        const r2 = scoreAnswer([...truth].reverse(), [...answer].reverse());
        return (
          r1.f1 === r2.f1 &&
          r1.precision === r2.precision &&
          r1.recall === r2.recall
        );
      }
    ),
    { numRuns: 200 }
  );
});

// ---------------------------------------------------------------------------
// PBT-S4: Empty answerSet → f1 = 0
// ---------------------------------------------------------------------------

test('PBT-S4: empty answerSet → f1 = 0', () => {
  fc.assert(
    fc.property(
      fc.array(fc.string(), { minLength: 1 }),
      (truth) => {
        const result = scoreAnswer(truth, []);
        return result.f1 === 0;
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-S5: stdDev = 0 when all repetitions produce the same F1
// ---------------------------------------------------------------------------

test('PBT-S5: stdDev = 0 when all repetitions are identical', () => {
  fc.assert(
    fc.property(
      fc.array(fc.string()),
      fc.array(fc.string()),
      fc.integer({ min: 1, max: 10 }),
      (truth, answer, reps) => {
        const result = scoreRepetitions(truth, Array.from({ length: reps }, () => answer));
        return Math.abs(result.stdDev) < 1e-10;
      }
    ),
    { numRuns: 100 }
  );
});
