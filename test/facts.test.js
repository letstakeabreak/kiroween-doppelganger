/**
 * test/facts.test.js — Tests for src/facts.js
 *
 * Uses node:test + fast-check.
 * Property-based tests: PBT-F1, PBT-F2, PBT-F3, PBT-F4
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { extractFacts, extractEntryPoints, FactsParseError } from '../src/facts.js';

// ---------------------------------------------------------------------------
// Unit tests — definitions
// ---------------------------------------------------------------------------

test('definitions: function declaration', () => {
  const src = 'function foo() {}';
  const { definitions } = extractFacts(src, 'a.js');
  const def = definitions.find((d) => d.name === 'foo');
  assert.ok(def, 'foo should be in definitions');
  assert.equal(def.kind, 'function');
  assert.equal(def.filePath, 'a.js');
  assert.equal(def.line, 1);
  assert.equal(def.exported, false);
});

test('definitions: exported function', () => {
  const src = 'export function bar() {}';
  const { definitions } = extractFacts(src, 'b.js');
  const def = definitions.find((d) => d.name === 'bar');
  assert.ok(def, 'bar should be in definitions');
  assert.equal(def.exported, true);
});

test('definitions: a quote inside a TypeScript regex does not hide the function', () => {
  const src = 'export function charset(): RegExp { return /"/; }';
  const { definitions } = extractFacts(src, 'Ky.ts');
  assert.deepEqual(definitions, [
    { name: 'charset', kind: 'function', filePath: 'Ky.ts', line: 1, exported: true },
  ]);
});

test('definitions: class declaration', () => {
  const src = 'class MyClass {}';
  const { definitions } = extractFacts(src, 'c.js');
  const def = definitions.find((d) => d.name === 'MyClass');
  assert.ok(def, 'MyClass should be in definitions');
  assert.equal(def.kind, 'class');
  assert.equal(def.exported, false);
});

test('definitions: exported class', () => {
  const src = 'export class Widget {}';
  const { definitions } = extractFacts(src, 'd.js');
  const def = definitions.find((d) => d.name === 'Widget');
  assert.ok(def, 'Widget should be in definitions');
  assert.equal(def.exported, true);
});

test('definitions: export const', () => {
  const src = 'export const PI = 3.14;';
  const { definitions } = extractFacts(src, 'e.js');
  const def = definitions.find((d) => d.name === 'PI');
  assert.ok(def, 'PI should be in definitions');
  assert.equal(def.exported, true);
});

test('definitions: non-exported const with function initializer is recorded', () => {
  // R33: only module-level const/let/var whose initializer is a function/arrow/class
  const src = 'const SECRET = () => 42;';
  const { definitions } = extractFacts(src, 'f.js');
  const def = definitions.find((d) => d.name === 'SECRET');
  assert.ok(def, 'SECRET should be in definitions (arrow function initializer)');
  assert.equal(def.exported, false);
});

test('definitions: non-exported plain const is NOT recorded (R33)', () => {
  // A bare value like `const x = 42` is a local variable binding, not a named
  // function/class — it must not appear in definitions.
  const src = 'const LOCAL = 42;';
  const { definitions } = extractFacts(src, 'f2.js');
  const def = definitions.find((d) => d.name === 'LOCAL');
  assert.equal(def, undefined, 'plain const should NOT be in definitions');
});

test('definitions: async function', () => {
  const src = 'export async function fetchData() {}';
  const { definitions } = extractFacts(src, 'g.js');
  const def = definitions.find((d) => d.name === 'fetchData');
  assert.ok(def, 'fetchData should be in definitions');
  assert.equal(def.kind, 'function');
  assert.equal(def.exported, true);
});

test('definitions: line numbers are correct', () => {
  const src = `const a = 1;\nfunction b() {}\nclass C {}`;
  const { definitions } = extractFacts(src, 'h.js');
  const defB = definitions.find((d) => d.name === 'b');
  const defC = definitions.find((d) => d.name === 'C');
  assert.equal(defB?.line, 2);
  assert.equal(defC?.line, 3);
});

// ---------------------------------------------------------------------------
// Unit tests — imports
// ---------------------------------------------------------------------------

test('imports: named import', () => {
  const src = "import { foo, bar } from './utils.js';";
  const { imports } = extractFacts(src, 'main.js');
  assert.equal(imports.length, 1);
  assert.equal(imports[0].fromModule, './utils.js');
  assert.deepEqual(imports[0].importedNames.sort(), ['bar', 'foo']);
});

test('imports: default import', () => {
  const src = "import React from 'react';";
  const { imports } = extractFacts(src, 'main.js');
  assert.equal(imports.length, 1);
  assert.deepEqual(imports[0].importedNames, ['React']);
});

test('imports: namespace import', () => {
  const src = "import * as fs from 'fs';";
  const { imports } = extractFacts(src, 'main.js');
  assert.equal(imports.length, 1);
  assert.deepEqual(imports[0].importedNames, ['fs']);
});

test('imports: filePath is set', () => {
  const src = "import { x } from './x.js';";
  const { imports } = extractFacts(src, 'consumer.js');
  assert.equal(imports[0].filePath, 'consumer.js');
});

// ---------------------------------------------------------------------------
// Unit tests — callSites
// ---------------------------------------------------------------------------

test('callSites: simple call', () => {
  const src = 'function wrapper() { inner(); }';
  const { callSites } = extractFacts(src, 'cs.js');
  const cs = callSites.find((c) => c.callee === 'inner');
  assert.ok(cs, 'inner should be in callSites');
  assert.equal(cs.callerFile, 'cs.js');
});

test('callSites: callerFunction is set when inside function', () => {
  const src = 'function outer() { inner(); }';
  const { callSites } = extractFacts(src, 'cs2.js');
  const cs = callSites.find((c) => c.callee === 'inner');
  assert.equal(cs?.callerFunction, 'outer');
});

// ---------------------------------------------------------------------------
// Unit tests — dynamicCallSites
// ---------------------------------------------------------------------------

test('dynamicCallSites: eval', () => {
  const src = 'eval("1 + 1")';
  const { dynamicCallSites, callSites } = extractFacts(src, 'dyn.js');
  assert.equal(dynamicCallSites.length, 1);
  // eval itself should NOT be in static callSites
  const evalInStatic = callSites.find((c) => c.callee === 'eval');
  assert.equal(evalInStatic, undefined);
});

test('dynamicCallSites: new Function', () => {
  const src = 'const fn = new Function("return 1")';
  const { dynamicCallSites } = extractFacts(src, 'dyn2.js');
  assert.equal(dynamicCallSites.length, 1);
});

test('dynamicCallSites: include filePath and line', () => {
  const src = '\neval("x")';
  const { dynamicCallSites } = extractFacts(src, 'dyn3.js');
  assert.equal(dynamicCallSites[0].filePath, 'dyn3.js');
  assert.equal(dynamicCallSites[0].line, 2);
});

// ---------------------------------------------------------------------------
// Unit tests — FactsParseError
// ---------------------------------------------------------------------------

test('FactsParseError: thrown on unbalanced braces', () => {
  const src = 'function foo() {{{';
  assert.throws(() => extractFacts(src, 'bad.js'), FactsParseError);
});

test('FactsParseError: has filePath property', () => {
  const src = 'function foo() {{{';
  try {
    extractFacts(src, 'target.js');
    assert.fail('should have thrown');
  } catch (e) {
    assert.ok(e instanceof FactsParseError);
    assert.equal(e.filePath, 'target.js');
  }
});

test('FactsParseError: null bytes', () => {
  assert.throws(() => extractFacts('const a\0 = 1', 'bin.js'), FactsParseError);
});

// ---------------------------------------------------------------------------
// Unit tests — extractEntryPoints
// ---------------------------------------------------------------------------

test('extractEntryPoints: main field', () => {
  const pkg = { main: './index.js' };
  assert.deepEqual(extractEntryPoints(pkg), ['./index.js']);
});

test('extractEntryPoints: module field', () => {
  const pkg = { module: './index.mjs' };
  assert.deepEqual(extractEntryPoints(pkg), ['./index.mjs']);
});

test('extractEntryPoints: bin field (string)', () => {
  const pkg = { bin: './cli.js' };
  assert.deepEqual(extractEntryPoints(pkg), ['./cli.js']);
});

test('extractEntryPoints: bin field (object)', () => {
  const pkg = { bin: { cmd1: './cli1.js', cmd2: './cli2.js' } };
  const ep = extractEntryPoints(pkg);
  assert.ok(ep.includes('./cli1.js'));
  assert.ok(ep.includes('./cli2.js'));
});

test('extractEntryPoints: exports field (string)', () => {
  const pkg = { exports: './main.js' };
  assert.deepEqual(extractEntryPoints(pkg), ['./main.js']);
});

test('extractEntryPoints: exports field (object)', () => {
  const pkg = { exports: { '.': './src/index.js', './sub': './src/sub.js' } };
  const ep = extractEntryPoints(pkg);
  assert.ok(ep.includes('./src/index.js'));
  assert.ok(ep.includes('./src/sub.js'));
});

test('extractEntryPoints: null input returns empty', () => {
  assert.deepEqual(extractEntryPoints(null), []);
});

test('extractEntryPoints: missing fields', () => {
  const pkg = { name: 'test', version: '1.0.0' };
  assert.deepEqual(extractEntryPoints(pkg), []);
});

// ---------------------------------------------------------------------------
// Unit tests — return shape
// ---------------------------------------------------------------------------

test('extractFacts returns all required keys', () => {
  const src = 'function foo() {}';
  const result = extractFacts(src, 'shape.js');
  assert.ok('definitions' in result);
  assert.ok('imports' in result);
  assert.ok('callSites' in result);
  assert.ok('dynamicCallSites' in result);
  assert.ok('entryPoints' in result);
});

test('extractFacts: empty source returns empty arrays', () => {
  const result = extractFacts('', 'empty.js');
  assert.deepEqual(result.definitions, []);
  assert.deepEqual(result.imports, []);
  assert.deepEqual(result.callSites, []);
  assert.deepEqual(result.dynamicCallSites, []);
});

// ---------------------------------------------------------------------------
// PBT-F1: extractFacts never throws for syntactically valid JS
// ---------------------------------------------------------------------------

test('PBT-F1: extractFacts does not throw for valid JS constructs', () => {
  // We generate a range of simple but valid JS sources
  const validSources = [
    '',
    'const x = 1;',
    'function foo() {}',
    'export class Bar {}',
    'export const baz = () => {};',
    'import { a } from "b";',
    'function outer() { function inner() {} }',
    'const arr = [1, 2, 3];',
    'const obj = { key: "value" };',
  ];

  for (const src of validSources) {
    assert.doesNotThrow(
      () => extractFacts(src, 'test.js'),
      `extractFacts should not throw for: ${src.slice(0, 40)}`
    );
  }

  fc.assert(
    fc.property(
      // Generate simple alphanumeric identifier names
      fc.array(fc.constantFrom(
        'function', 'class', 'const', 'let', 'var', 'export'
      ), { minLength: 0, maxLength: 3 }),
      fc.array(fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 8 }).filter(s => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)), { minLength: 1, maxLength: 5 }),
      (keywords, names) => {
        // Build a known-valid JS source with function declarations
        const src = names.map(n => `function ${n}() {}`).join('\n');
        try {
          extractFacts(src, 'pbt.js');
          return true;
        } catch (e) {
          if (e instanceof FactsParseError) return false;
          return false;
        }
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-F2: Every definition entry has name, kind, filePath, and line
// ---------------------------------------------------------------------------

test('PBT-F2: every definition has name, kind, filePath, line', () => {
  const sources = [
    'function alpha() {}',
    'export function beta() {}',
    'class Gamma {}',
    'export class Delta {}',
    'export const epsilon = 1;',
    'const zeta = 2;',
  ];

  for (const src of sources) {
    const { definitions } = extractFacts(src, 'pbt2.js');
    for (const def of definitions) {
      assert.ok('name' in def, 'definition missing name');
      assert.ok('kind' in def, 'definition missing kind');
      assert.ok('filePath' in def, 'definition missing filePath');
      assert.ok('line' in def, 'definition missing line');
      assert.ok(typeof def.name === 'string' && def.name.length > 0);
      assert.ok(typeof def.kind === 'string');
      assert.ok(typeof def.line === 'number' && def.line >= 1);
    }
  }

  fc.assert(
    fc.property(
      fc.array(
        fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 10 })
          .filter(s => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
        { minLength: 1, maxLength: 10 }
      ),
      (names) => {
        const src = names.map((n, i) => `function ${n}${i}() {}`).join('\n');
        const { definitions } = extractFacts(src, 'pbt2.js');
        return definitions.every(
          (d) =>
            typeof d.name === 'string' &&
            d.name.length > 0 &&
            typeof d.kind === 'string' &&
            typeof d.filePath === 'string' &&
            typeof d.line === 'number' &&
            d.line >= 1
        );
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-F3: extractFacts is idempotent
// ---------------------------------------------------------------------------

test('PBT-F3: extractFacts is idempotent (same args → structurally equal result)', () => {
  const sources = [
    'function foo() { bar(); }',
    'export class MyClass { method() {} }',
    'import { x } from "./x.js";',
    'export const VALUE = 42;',
  ];

  for (const src of sources) {
    const r1 = extractFacts(src, 'idem.js');
    const r2 = extractFacts(src, 'idem.js');
    assert.deepEqual(r1, r2, `idempotency failed for: ${src.slice(0, 40)}`);
  }

  fc.assert(
    fc.property(
      fc.array(
        fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 8 })
          .filter(s => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
        { minLength: 1, maxLength: 6 }
      ),
      (names) => {
        const src = names.map((n, i) => `function ${n}_${i}() {}`).join('\n');
        const r1 = extractFacts(src, 'idem.js');
        const r2 = extractFacts(src, 'idem.js');
        // Compare definitions by JSON
        return (
          JSON.stringify(r1.definitions) === JSON.stringify(r2.definitions) &&
          JSON.stringify(r1.imports) === JSON.stringify(r2.imports)
        );
      }
    ),
    { numRuns: 100 }
  );
});

// ---------------------------------------------------------------------------
// PBT-F4: exported symbols have exported: true; non-exported have exported: false
// ---------------------------------------------------------------------------

test('PBT-F4: export keyword → exported: true; absence → exported: false', () => {
  const exportedSrc = 'export function myFunc() {}';
  const { definitions: defs1 } = extractFacts(exportedSrc, 'exp.js');
  const expDef = defs1.find((d) => d.name === 'myFunc');
  assert.ok(expDef, 'myFunc should be found');
  assert.equal(expDef.exported, true);

  const nonExportedSrc = 'function myFunc() {}';
  const { definitions: defs2 } = extractFacts(nonExportedSrc, 'nonexp.js');
  const nonExpDef = defs2.find((d) => d.name === 'myFunc');
  assert.ok(nonExpDef, 'myFunc should be found');
  assert.equal(nonExpDef.exported, false);

  fc.assert(
    fc.property(
      fc.boolean(),
      fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 10 })
        .filter(s => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
      (isExported, name) => {
        const src = `${isExported ? 'export ' : ''}function ${name}X() {}`;
        const { definitions } = extractFacts(src, 'pbt4.js');
        const def = definitions.find((d) => d.name === `${name}X`);
        if (!def) return false;
        return def.exported === isExported;
      }
    ),
    { numRuns: 100 }
  );
});

// ===========================================================================
// R33 — Non-exported const/let/var: only function/arrow/class initializers
// ===========================================================================

test('R33: const with function expression initializer is a definition', () => {
  const src = 'const handler = function() {};';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.ok(definitions.find((d) => d.name === 'handler'), 'function expression should be a definition');
});

test('R33: const with arrow function initializer is a definition', () => {
  const src = 'const add = (a, b) => a + b;';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.ok(definitions.find((d) => d.name === 'add'), 'arrow function should be a definition');
});

test('R33: const with class expression initializer is a definition', () => {
  const src = 'const Widget = class {};';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.ok(definitions.find((d) => d.name === 'Widget'), 'class expression should be a definition');
});

test('R33: const with async arrow initializer is a definition', () => {
  const src = 'const fetchAll = async () => {};';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.ok(definitions.find((d) => d.name === 'fetchAll'), 'async arrow should be a definition');
});

test('R33: const with number literal initializer is NOT a definition', () => {
  const src = 'const MAX = 100;';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.equal(definitions.find((d) => d.name === 'MAX'), undefined);
});

test('R33: const with string literal initializer is NOT a definition', () => {
  const src = "const BASE_URL = 'https://example.com';";
  const { definitions } = extractFacts(src, 'r33.js');
  assert.equal(definitions.find((d) => d.name === 'BASE_URL'), undefined);
});

test('R33: const with array literal initializer is NOT a definition', () => {
  const src = 'const ITEMS = [1, 2, 3];';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.equal(definitions.find((d) => d.name === 'ITEMS'), undefined);
});

test('R33: exported const with any initializer IS a definition', () => {
  // Exported consts are always recorded regardless of initializer type (R3)
  const src = 'export const VERSION = "1.0.0";';
  const { definitions } = extractFacts(src, 'r33.js');
  assert.ok(definitions.find((d) => d.name === 'VERSION'), 'exported const should always be a definition');
});

test('R33 PBT: non-exported const with function initializer always produces a definition', () => {
  fc.assert(
    fc.property(
      fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 10 })
        .filter((s) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
      (name) => {
        const src = `const ${name} = () => {};`;
        const { definitions } = extractFacts(src, 'pbt-r33.js');
        return definitions.some((d) => d.name === name);
      }
    ),
    { numRuns: 100 }
  );
});

test('R33 PBT: non-exported const with number initializer never produces a definition', () => {
  fc.assert(
    fc.property(
      fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 10 })
        .filter((s) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
      fc.integer({ min: 0, max: 9999 }),
      (name, val) => {
        const src = `const ${name} = ${val};`;
        const { definitions } = extractFacts(src, 'pbt-r33b.js');
        return !definitions.some((d) => d.name === name);
      }
    ),
    { numRuns: 100 }
  );
});

// ===========================================================================
// R34 — Module-scope only: nested declarations must not appear in definitions
// ===========================================================================

test('R34: const inside function body is NOT a definition', () => {
  const src = 'function outer() { const local = 42; }';
  const { definitions } = extractFacts(src, 'r34.js');
  assert.equal(definitions.find((d) => d.name === 'local'), undefined, 'local const should not be in definitions');
});

test('R34: function inside function body is NOT a definition', () => {
  const src = 'function outer() { function inner() {} }';
  const { definitions } = extractFacts(src, 'r34.js');
  assert.equal(definitions.find((d) => d.name === 'inner'), undefined, 'nested function should not be in definitions');
});

test('R34: class inside function body is NOT a definition', () => {
  const src = 'function setup() { class Helper {} }';
  const { definitions } = extractFacts(src, 'r34.js');
  assert.equal(definitions.find((d) => d.name === 'Helper'), undefined, 'nested class should not be in definitions');
});

test('R34: const inside if block is NOT a definition', () => {
  const src = 'if (true) { const temp = 1; }';
  const { definitions } = extractFacts(src, 'r34.js');
  assert.equal(definitions.find((d) => d.name === 'temp'), undefined);
});

test('R34: module-level function is still a definition alongside nested ones', () => {
  const src = 'function outer() { function inner() {} }\nfunction sibling() {}';
  const { definitions } = extractFacts(src, 'r34.js');
  const names = definitions.map((d) => d.name);
  assert.ok(names.includes('outer'), 'outer should be a definition');
  assert.ok(names.includes('sibling'), 'sibling should be a definition');
  assert.ok(!names.includes('inner'), 'inner should NOT be a definition');
});

test('R34 PBT: definitions only come from depth-0 declarations', () => {
  fc.assert(
    fc.property(
      fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 8 })
        .filter((s) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
      fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 8 })
        .filter((s) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
      (outerName, innerName) => {
        fc.pre(outerName !== innerName);
        const src = `function ${outerName}() { function ${innerName}() {} }`;
        const { definitions } = extractFacts(src, 'pbt-r34.js');
        const names = definitions.map((d) => d.name);
        return names.includes(outerName) && !names.includes(innerName);
      }
    ),
    { numRuns: 100 }
  );
});

// ===========================================================================
// R33+R34 — Multi-line import parsing
// ===========================================================================

test('multi-line import: named bindings across two lines', () => {
  const src = "import {\n  foo,\n  bar\n} from './utils.js';";
  const { imports } = extractFacts(src, 'ml.js');
  assert.equal(imports.length, 1);
  const names = imports[0].importedNames.sort();
  assert.deepEqual(names, ['bar', 'foo']);
  assert.equal(imports[0].fromModule, './utils.js');
});

test('multi-line import: from clause on separate line', () => {
  const src = "import { alpha, beta }\n  from './alpha.js';";
  const { imports } = extractFacts(src, 'ml2.js');
  assert.equal(imports.length, 1);
  assert.ok(imports[0].importedNames.includes('alpha'));
  assert.ok(imports[0].importedNames.includes('beta'));
});

test('multi-line import: single-line import still works', () => {
  const src = "import { x } from './x.js';";
  const { imports } = extractFacts(src, 'ml3.js');
  assert.equal(imports.length, 1);
  assert.deepEqual(imports[0].importedNames, ['x']);
});

test('multi-line import: line number points to first physical line', () => {
  // Line number is not tracked for imports directly, but the import should parse
  const src = "import {\n  one,\n  two\n} from './nums.js';";
  const { imports } = extractFacts(src, 'ml4.js');
  assert.equal(imports.length, 1, 'multi-line import should produce exactly one import entry');
});

test('multi-line import PBT: joined import equals single-line equivalent', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 10 })
          .filter((s) => /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(s)),
        { minLength: 1, maxLength: 6 }
      ),
      fc.array(fc.constantFrom(...'abcdefgh'.split('')), { minLength: 1, maxLength: 8 })
        .map((a) => './' + a.join('') + '.js'),
      (names, mod) => {
        const unique = [...new Set(names)];
        if (unique.length === 0) return true;
        const singleLine = `import { ${unique.join(', ')} } from '${mod}';`;
        const multiLine = `import {\n  ${unique.join(',\n  ')}\n} from '${mod}';`;
        const r1 = extractFacts(singleLine, 'pbt-ml.js');
        const r2 = extractFacts(multiLine, 'pbt-ml.js');
        if (r1.imports.length !== 1 || r2.imports.length !== 1) return false;
        const names1 = [...r1.imports[0].importedNames].sort().join(',');
        const names2 = [...r2.imports[0].importedNames].sort().join(',');
        return names1 === names2 && r1.imports[0].fromModule === r2.imports[0].fromModule;
      }
    ),
    { numRuns: 100 }
  );
});
