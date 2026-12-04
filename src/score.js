/**
 * score.js — Set-comparison F1 scoring.
 *
 * Pure module; no side effects, no LLM calls.
 */

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

export class RepetitionCountError extends Error {
  constructor() {
    super('answerSets must contain at least one element.');
    this.name = 'RepetitionCountError';
  }
}

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

/**
 * Normalises a string for comparison: lowercase + trim.
 * @param {string} s
 * @returns {string}
 */
function norm(s) {
  return String(s).toLowerCase().trim();
}

/**
 * Converts an array or Set to a normalised Set of strings.
 * @param {Iterable<string>} input
 * @returns {Set<string>}
 */
function toNormSet(input) {
  const s = new Set();
  for (const item of input) s.add(norm(item));
  return s;
}

// ---------------------------------------------------------------------------
// scoreAnswer
// ---------------------------------------------------------------------------

/**
 * Computes precision, recall, and F1 for a single answer set against a truth set.
 *
 * Both inputs may be arrays or Sets.  Comparison is case-insensitive and
 * trims leading/trailing whitespace.
 *
 * @param {Iterable<string>} truthSet
 * @param {Iterable<string>} answerSet
 * @returns {{ precision: number, recall: number, f1: number }}
 */
export function scoreAnswer(truthSet, answerSet) {
  const truth = toNormSet(truthSet);
  const answer = toNormSet(answerSet);

  if (truth.size === 0 || answer.size === 0) {
    return { precision: 0, recall: 0, f1: 0 };
  }

  let tp = 0;
  for (const item of answer) {
    if (truth.has(item)) tp++;
  }

  const precision = tp / answer.size;
  const recall = tp / truth.size;
  const denom = precision + recall;
  const f1 = denom === 0 ? 0 : (2 * precision * recall) / denom;

  return { precision, recall, f1 };
}

// ---------------------------------------------------------------------------
// scoreRepetitions
// ---------------------------------------------------------------------------

/**
 * Computes mean F1, population standard deviation, and per-repetition F1 scores
 * over multiple answer sets (one per repetition).
 *
 * @param {Iterable<string>} truthSet
 * @param {Array<Iterable<string>>} answerSets  One answer set per repetition
 * @returns {{ mean: number, stdDev: number, perRepetition: number[] }}
 * @throws {RepetitionCountError} When answerSets is empty
 */
export function scoreRepetitions(truthSet, answerSets) {
  if (!Array.isArray(answerSets) || answerSets.length === 0) {
    throw new RepetitionCountError();
  }

  const perRepetition = answerSets.map((a) => scoreAnswer(truthSet, a).f1);
  const n = perRepetition.length;
  const mean = perRepetition.reduce((acc, v) => acc + v, 0) / n;
  const variance = perRepetition.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n;
  const stdDev = Math.sqrt(variance);

  return { mean, stdDev, perRepetition };
}
