#!/usr/bin/env node
/**
 * scripts/facts-snapshot.js
 *
 * Analyses all JS/TS files under src/ using src/facts.js and prints a quick
 * count of definitions, imports, and call sites.  Used as a regression signal
 * by the facts-snapshot-on-save Kiro hook; also runnable manually.
 *
 * No network access, no side effects.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFacts } from '../src/facts.js';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const SRC_DIR = join(__dirname, '..', 'src');

const JS_TS_EXTS = new Set(['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs']);

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    if (JS_TS_EXTS.has(extname(entry.name).toLowerCase())) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

async function main() {
  const files = await collectFiles(SRC_DIR);

  let totalDefs = 0;
  let totalImports = 0;
  let totalCallSites = 0;
  const errors = [];

  for (const filePath of files.sort()) {
    const relPath = filePath.replace(SRC_DIR + '/', 'src/');
    try {
      const text = await readFile(filePath, 'utf8');
      const facts = extractFacts(text, relPath);
      totalDefs     += facts.definitions.length;
      totalImports  += facts.imports.length;
      totalCallSites+= facts.callSites.length;
      console.log(`  ✓ ${relPath.padEnd(30)}  defs=${String(facts.definitions.length).padStart(3)}  imports=${String(facts.imports.length).padStart(3)}  calls=${String(facts.callSites.length).padStart(3)}`);
    } catch (err) {
      errors.push({ relPath, message: err.message });
      console.error(`  ✗ ${relPath}: ${err.message}`);
    }
  }

  console.log('');
  console.log(`TOTAL  files=${files.length}  defs=${totalDefs}  imports=${totalImports}  calls=${totalCallSites}`);

  if (errors.length > 0) {
    console.error(`\n${errors.length} file(s) failed to parse:`);
    for (const { relPath, message } of errors) {
      console.error(`  ${relPath}: ${message}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('facts-snapshot failed:', err);
  process.exit(1);
});
