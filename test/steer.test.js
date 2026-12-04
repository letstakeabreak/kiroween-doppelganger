/**
 * test/steer.test.js — Tests for src/steer.js
 *
 * Uses node:test + fast-check.
 * Property-based tests: PBT-ST1, PBT-ST2, PBT-ST3
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { generateSteering } from '../src/steer.js';

// ---------------------------------------------------------------------------
// Unit tests — basic contract
// ---------------------------------------------------------------------------

test('generateSteering([]): returns empty string', () => {
  assert.equal(generateSteering([]), '');
});

test('generateSteering(empty array): returns empty string', () => {
  assert.equal(generateSteering([]), '');
});

test('generateSteering: returns non-empty string for definition facts', () => {
  const wrongFacts = [
    { name: 'myFunc', kind: 'function', filePath: 'src/utils.js', line: 10, exported: true },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.length > 0, 'should return non-empty string');
});

test('generateSteering: includes fact name', () => {
  const wrongFacts = [
    { name: 'scoreAnswer', kind: 'function', filePath: 'src/score.js', line: 42, exported: true },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('scoreAnswer'), 'output should contain the fact name');
});

test('generateSteering: includes fact filePath', () => {
  const wrongFacts = [
    { name: 'scoreAnswer', kind: 'function', filePath: 'src/score.js', line: 42, exported: true },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('src/score.js'), 'output should contain the filePath');
});

test('generateSteering: includes fact kind', () => {
  const wrongFacts = [
    { name: 'MyClass', kind: 'class', filePath: 'src/model.js', line: 5, exported: false },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('class'), 'output should contain the kind');
});

test('generateSteering: includes line number', () => {
  const wrongFacts = [
    { name: 'fn', kind: 'function', filePath: 'src/fn.js', line: 99, exported: true },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('99'), 'output should contain the line number');
});

test('generateSteering: import fact section', () => {
  const wrongFacts = [
    { filePath: 'src/main.js', fromModule: './utils.js', importedNames: ['helper', 'transform'] },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('src/main.js'), 'should include filePath');
  assert.ok(result.includes('./utils.js'), 'should include fromModule');
  assert.ok(result.includes('helper'), 'should include imported name');
});

test('generateSteering: entryPoint fact section', () => {
  const wrongFacts = [
    { type: 'entryPoint', path: './index.js' },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('./index.js'), 'should include entry point path');
});

test('generateSteering: omits definition section when no definition facts', () => {
  const wrongFacts = [
    { filePath: 'src/main.js', fromModule: './x.js', importedNames: ['x'] },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(!result.includes('## Symbol definitions'), 'should omit definition section');
});

test('generateSteering: omits import section when no import facts', () => {
  const wrongFacts = [
    { name: 'fn', kind: 'function', filePath: 'src/fn.js', line: 1, exported: false },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(!result.includes('## Import relationships'), 'should omit import section');
});

test('generateSteering: omits entry point section when no entry point facts', () => {
  const wrongFacts = [
    { name: 'fn', kind: 'function', filePath: 'src/fn.js', line: 1, exported: false },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(!result.includes('## Entry points'), 'should omit entry point section');
});

test('generateSteering: includes all three sections when all types present', () => {
  const wrongFacts = [
    { name: 'fn', kind: 'function', filePath: 'src/fn.js', line: 1, exported: false },
    { filePath: 'src/main.js', fromModule: './x.js', importedNames: ['x'] },
    { type: 'entryPoint', path: './index.js' },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('## Symbol definitions'));
  assert.ok(result.includes('## Import relationships'));
  assert.ok(result.includes('## Entry points'));
});

test('generateSteering: starts with repository fact sheet heading', () => {
  const wrongFacts = [
    { name: 'fn', kind: 'function', filePath: 'src/fn.js', line: 1, exported: false },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.startsWith('# Repository fact sheet'));
});

test('generateSteering: handles multiple definition facts', () => {
  const wrongFacts = [
    { name: 'alpha', kind: 'function', filePath: 'a.js', line: 1, exported: false },
    { name: 'beta', kind: 'class', filePath: 'b.js', line: 2, exported: true },
  ];
  const result = generateSteering(wrongFacts);
  assert.ok(result.includes('alpha'));
  assert.ok(result.includes('beta'));
  assert.ok(result.includes('a.js'));
  assert.ok(result.includes('b.js'));
});

// ---------------------------------------------------------------------------
// PBT-ST1: generateSteering([]) returns "" (also unit-tested above)
// ---------------------------------------------------------------------------

test('PBT-ST1: generateSteering([]) returns ""', () => {
  assert.equal(generateSteering([]), '');
});

// ---------------------------------------------------------------------------
// PBT-ST2: Output contains each name and filePath from wrongFacts
// ---------------------------------------------------------------------------

test('PBT-ST2: output contains each name and filePath from arbitrary wrongFacts', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          name: fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.includes('`')),
          filePath: fc.string({ minLength: 1, maxLength: 30 }).filter(s => !s.includes('`')),
          kind: fc.constantFrom('function', 'class', 'const'),
          line: fc.integer({ min: 1, max: 9999 }),
          exported: fc.boolean(),
        }),
        { minLength: 1, maxLength: 10 }
      ),
      (wrongFacts) => {
        const result = generateSteering(wrongFacts);
        for (const fact of wrongFacts) {
          if (!result.includes(fact.name)) return false;
          if (!result.includes(fact.filePath)) return false;
        }
        return true;
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-ST3: generateSteering is pure — same input → same output
// ---------------------------------------------------------------------------

test('PBT-ST3: generateSteering is pure (same input → same output)', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          name: fc.string({ minLength: 1, maxLength: 20 }).filter(s => !s.includes('`')),
          filePath: fc.string({ minLength: 1, maxLength: 30 }).filter(s => !s.includes('`')),
          kind: fc.constantFrom('function', 'class', 'const'),
          line: fc.integer({ min: 1, max: 9999 }),
          exported: fc.boolean(),
        }),
        { minLength: 0, maxLength: 10 }
      ),
      (wrongFacts) => {
        const r1 = generateSteering(wrongFacts);
        const r2 = generateSteering(wrongFacts);
        return r1 === r2;
      }
    ),
    { numRuns: 100 }
  );
});
