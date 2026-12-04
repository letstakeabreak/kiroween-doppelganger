/**
 * steer.js — Steering markdown generation from wrong-fact objects.
 *
 * Pure module; no side effects.  Input must be fact objects (from scoring),
 * NOT question objects — fact objects have a `kind` and `filePath` field,
 * whereas question objects have `id`, `text`, and `answerSet`.
 *
 * @module steer
 */

// ---------------------------------------------------------------------------
// generateSteering
// ---------------------------------------------------------------------------

/**
 * Generates a Kiro steering markdown document from an array of wrong facts.
 *
 * Each element in `wrongFacts` should be a fact object as produced by
 * `facts.js` — specifically an object with at least one of:
 *   - `{ name, kind, filePath, line }` — a definition fact
 *   - `{ filePath, fromModule, importedNames }` — an import fact
 *   - a string entry point path (tagged via `{ type: 'entryPoint', path }`)
 *
 * @param {object[]} wrongFacts  Fact objects the agent answered incorrectly.
 *   Must NOT be question objects (`{ id, text, answerSet }`).
 * @returns {string}  Markdown string, or `""` when `wrongFacts` is empty.
 */
export function generateSteering(wrongFacts) {
  if (!Array.isArray(wrongFacts) || wrongFacts.length === 0) {
    return '';
  }

  // Partition by fact type
  const definitions = [];
  const imports = [];
  const entryPoints = [];

  for (const fact of wrongFacts) {
    if (fact == null || typeof fact !== 'object') continue;

    if (fact.type === 'entryPoint') {
      // { type: 'entryPoint', path: string }
      entryPoints.push(fact);
    } else if ('fromModule' in fact && 'importedNames' in fact) {
      // Import fact
      imports.push(fact);
    } else if ('kind' in fact && 'name' in fact && 'filePath' in fact) {
      // Definition fact
      definitions.push(fact);
    }
  }

  // If nothing matched, treat every entry that has name+filePath as a definition
  // (graceful handling of loosely-typed input)
  if (definitions.length === 0 && imports.length === 0 && entryPoints.length === 0) {
    for (const fact of wrongFacts) {
      if (fact && typeof fact === 'object' && 'name' in fact && 'filePath' in fact) {
        definitions.push(fact);
      }
    }
  }

  const sections = [];

  sections.push('# Repository fact sheet\n');

  // Definitions section
  if (definitions.length > 0) {
    sections.push('## Symbol definitions\n');
    for (const d of definitions) {
      const name = d.name ?? '(unknown)';
      const kind = d.kind ?? 'symbol';
      const filePath = d.filePath ?? '(unknown)';
      const line = d.line != null ? d.line : '?';
      sections.push(`- \`${name}\` (${kind}) is defined in \`${filePath}\` at line ${line}.`);
    }
    sections.push('');
  }

  // Imports section
  if (imports.length > 0) {
    sections.push('## Import relationships\n');
    for (const imp of imports) {
      const filePath = imp.filePath ?? '(unknown)';
      const fromModule = imp.fromModule ?? '(unknown)';
      const names = Array.isArray(imp.importedNames) ? imp.importedNames.join(', ') : String(imp.importedNames ?? '');
      sections.push(`- \`${filePath}\` imports \`${names}\` from \`${fromModule}\`.`);
    }
    sections.push('');
  }

  // Entry points section
  if (entryPoints.length > 0) {
    sections.push('## Entry points\n');
    for (const ep of entryPoints) {
      const path = ep.path ?? String(ep);
      sections.push(`- Entry point: \`${path}\``);
    }
    sections.push('');
  }

  return sections.join('\n').trimEnd() + '\n';
}
