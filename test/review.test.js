import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEvaluation } from '../src/review.js';

function recording() {
  return {
    version: 1,
    provenance: 'fixture',
    repository: 'sindresorhus/ky',
    commit: '3541888878c4d303a8bc2ad61815f4e048f55a5d',
    model: 'claude-haiku-4-5-20251001',
    recordedAt: '2026-12-01T02:50:00.000Z',
    seed: 20261129,
    trainingRepeats: 3,
    heldOutRepeats: 1,
    heldOut: Array.from({ length: 20 }, (_, index) => ({
      id: 'q-' + index,
      baseline: { matched: 1, expected: 3, answered: 5 },
      steered: { matched: 3, expected: 3, answered: 5 },
    })),
  };
}

test('review recomputes both macro F1 scores from twenty paired counts', () => {
  const input = recording();
  input.rawPrompt = 'discard this field';
  const review = readEvaluation(input);
  assert.equal(review.withoutSteering, 0.25);
  assert.equal(review.withSteering, 0.75);
  assert.equal(review.provenance, 'fixture');
  assert.equal(review.heldOut.length, 20);
  assert.equal('rawPrompt' in review, false);
});

test('review rejects duplicates, incomplete pairs and unpaired reference counts', () => {
  const duplicate = recording();
  duplicate.heldOut[1].id = duplicate.heldOut[0].id;
  const incomplete = recording();
  incomplete.heldOut.pop();
  const unpaired = recording();
  unpaired.heldOut[0].steered.expected = 4;
  for (const input of [duplicate, incomplete, unpaired]) {
    assert.throws(() => readEvaluation(input), /Invalid evaluation recording/);
  }
});

test('review rejects impossible counters and invalid provenance', () => {
  const impossible = recording();
  impossible.heldOut[0].baseline.matched = 4;
  const unlabelled = recording();
  delete unlabelled.provenance;
  for (const input of [impossible, unlabelled]) {
    assert.throws(() => readEvaluation(input), /Invalid evaluation recording/);
  }
});
