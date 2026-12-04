import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFileRecords, selectFileEvidence } from '../src/records.js';

const files = [
  { path: 'src/app.ts', definitions: [{ name: 'start', line: 4 }], imports: [{ fromModule: './utils' }, { fromModule: 'pkg' }], callSites: [{ name: 'boot' }] },
  { path: 'src/utils.ts', definitions: [], imports: [], callSites: [] },
];

test('file records preserve files that contain no definitions', () => {
  const { paths, records } = buildFileRecords(files);
  assert.deepEqual(paths, ['src/app.ts', 'src/utils.ts']);
  assert.equal(records.get('src/utils.ts').definitions.length, 0);
});

test('maps draw only unambiguous relative links between analyzed files', () => {
  const { edges } = buildFileRecords(files);
  assert.deepEqual(edges, [{ from: 'src/app.ts', to: 'src/utils.ts' }]);
  assert.deepEqual(buildFileRecords([...files, { ...files[1], path: 'src/utils.js' }]).edges, []);
});

test('a file distinguishes unseen answers from misses on questions about it', () => {
  const question = { id: 'q1', text: 'Which file defines start?', answerSet: new Set(['src/app.ts']) };
  const answers = [{ questionId: 'q1', answerSets: [['src/app.ts', 'src/app.ts'], ['wrong.ts'], ['wrong.ts']] }];
  const { records } = buildFileRecords(files, [question], answers);
  assert.equal(records.get('src/app.ts').checks[0].agreement, 1 / 3);
  assert.equal(records.get('src/utils.ts').checks.length, 0);
});

test('a question about imports appears under its source file rather than imported symbol names', () => {
  const question = {
    id: 'q-import', text: 'What does src/app.ts import from ./utils?',
    answerSet: new Set(['helper']), sourceFiles: ['src/app.ts'],
  };
  const answers = [{ questionId: 'q-import', answerSets: [['helper']] }];
  const { records } = buildFileRecords(files, [question], answers);
  assert.equal(records.get('src/app.ts').checks[0]?.agreement, 1);
  assert.equal(records.has('helper'), false);
});

const proofGroups = {
  heldOut: [{
    id: 'held-start', text: 'Which file defines start?',
    sourceLocations: [{ filePath: 'src/app.ts', line: 4 }],
  }],
  training: [{
    id: 'train-util', text: 'Which file defines util?',
    sourceLocations: [{ filePath: 'src/utils.ts', line: 1 }, { filePath: 'src/app.ts', line: 2 }],
  }],
};

test('the selected file can show its part of a known definition question', () => {
  const result = selectFileEvidence(files[0], 'one\ntwo\nthree\n  function start() {}', proofGroups);
  assert.equal(result.filePath, 'src/app.ts');
  assert.equal(result.line, 4);
  assert.equal(result.source, '  function start() {}');
  assert.equal(result.question.text, 'Which file defines start?');
  assert.equal(result.split, 'Held-out');
  assert.equal(result.locations, 1);
});

test('a selected file uses its own line in a multi-file question', () => {
  const result = selectFileEvidence(files[1], 'export function util() {}', proofGroups);
  assert.equal(result.filePath, 'src/utils.ts');
  assert.equal(result.line, 1);
  assert.equal(result.source, 'export function util() {}');
  assert.equal(result.split, 'Training');
  assert.equal(result.locations, 2);
});

test('a declaration outside the generated questions has no question label', () => {
  const result = selectFileEvidence(files[0], 'one\ntwo\nthree\n  function start() {}', null);
  assert.equal(result.line, 4);
  assert.equal(result.source, '  function start() {}');
  assert.equal(result.question, null);
});

test('an empty selected file does not borrow an unrelated declaration', () => {
  assert.equal(selectFileEvidence(files[1], '', proofGroups), null);
});
