/**
 * questions.js — Deterministic question generation from a facts object.
 *
 * Uses a mulberry32 PRNG seeded with an integer.  Pure module; no side effects.
 */

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

export class InsufficientFactsError extends Error {
  /**
   * @param {number} available  Number of distinct answerable facts found
   * @param {number} required   Minimum required (40)
   */
  constructor(available, required) {
    super(
      `Need at least ${required} distinct answerable facts to generate questions, ` +
        `but only ${available} are available.`
    );
    this.name = 'InsufficientFactsError';
    this.available = available;
    this.required = required;
  }
}

// ---------------------------------------------------------------------------
// PRNG — mulberry32
// ---------------------------------------------------------------------------

/**
 * Returns a mulberry32 PRNG function seeded with `seed`.
 * Each call to the returned function yields a float in [0, 1).
 *
 * @param {number} seed  32-bit unsigned integer seed
 * @returns {() => number}
 */
function mulberry32(seed) {
  let s = seed >>> 0;
  return function () {
    s += 0x6d2b79f5;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Stable ID hashing
// ---------------------------------------------------------------------------

/**
 * Produces a short stable string ID by hashing `template + ":" + key`.
 * Uses the djb2 algorithm — fast, deterministic, pure-JS.
 *
 * @param {string} template  e.g. "def", "imp", "call", "entry"
 * @param {string} key       The primary discriminator (symbol name, file, etc.)
 * @returns {string}  e.g. "q-def-a1b2c3d4"
 */
function stableId(template, key) {
  const str = template + ':' + key;
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    hash = hash >>> 0; // keep 32-bit unsigned
  }
  return `q-${template}-${hash.toString(16).padStart(8, '0')}`;
}

// ---------------------------------------------------------------------------
// Question pool builders (one per template type)
// ---------------------------------------------------------------------------

/**
 * Builds question objects from `definitions` facts.
 *
 * Template: "Which file defines X?"
 * Answer set: { filePath }
 *
 * Only symbols that are present in `facts.definitions` are included (R34).
 */
function definitionQuestions(facts) {
  const byName = new Map();
  for (const def of facts.definitions) {
    if (!byName.has(def.name)) byName.set(def.name, new Map());
    const locations = byName.get(def.name);
    if (!locations.has(def.filePath)) {
      locations.set(def.filePath, { filePath: def.filePath, line: def.line });
    }
  }
  const questions = [];
  for (const [name, locations] of byName) {
    questions.push({
      id: stableId('def', name),
      text: `Which file defines ${name}?`,
      answerSet: new Set(locations.keys()),
      sourceLocations: [...locations.values()],
    });
  }
  return questions;
}

/**
 * Builds question objects from `imports` facts.
 *
 * Template: "What does Y import from Z?"
 * Answer set: { importedNames }
 */
function importQuestions(facts) {
  // Key: filePath + "::" + fromModule
  const byKey = new Map();
  for (const imp of facts.imports) {
    const key = imp.filePath + '::' + imp.fromModule;
    if (!byKey.has(key)) byKey.set(key, new Set());
    for (const name of imp.importedNames) byKey.get(key).add(name);
  }
  const questions = [];
  for (const [key, names] of byKey) {
    const [filePath, fromModule] = key.split('::');
    questions.push({
      id: stableId('imp', key),
      text: `What does ${filePath} import from ${fromModule}?`,
      answerSet: names,
      sourceFiles: [filePath],
    });
  }
  return questions;
}

/**
 * Builds question objects from `callSites` facts.
 *
 * Template: "Which files call X?"
 * Answer set: { callerFile values }
 *
 * Only callees whose name appears in `facts.definitions` are included (R35).
 * This prevents questions about builtins (fetch, startsWith, console.log, etc.)
 * or external library functions that the agent cannot be expected to map.
 */
function callSiteQuestions(facts) {
  // Build a set of all symbol names defined in the repo
  const definedNames = new Set(facts.definitions.map((d) => d.name));

  const byCallee = new Map();
  for (const cs of facts.callSites) {
    // Skip callees that are not repo-defined symbols (R35)
    if (!definedNames.has(cs.callee)) continue;
    if (!byCallee.has(cs.callee)) byCallee.set(cs.callee, new Set());
    // Answer is always the file that contains the call site (R36 / audit finding)
    byCallee.get(cs.callee).add(cs.callerFile);
  }
  const questions = [];
  for (const [callee, callers] of byCallee) {
    questions.push({
      id: stableId('call', callee),
      text: `Which files call ${callee}?`,
      answerSet: callers,
    });
  }
  return questions;
}

/**
 * Builds a single question from `entryPoints`.
 *
 * Template: "What are the entry points?"
 * Answer set: { all entry point paths }
 */
function entryPointQuestions(facts) {
  if (!facts.entryPoints || facts.entryPoints.length === 0) return [];
  return [
    {
      id: stableId('entry', 'entryPoints'),
      text: 'What are the entry points?',
      answerSet: new Set(facts.entryPoints),
    },
  ];
}

// ---------------------------------------------------------------------------
// Fisher-Yates shuffle (in-place)
// ---------------------------------------------------------------------------

/**
 * @param {any[]} arr
 * @param {() => number} rand  PRNG returning [0, 1)
 */
function shuffle(arr, rand) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
}

// ---------------------------------------------------------------------------
// generateQuestions — main public API
// ---------------------------------------------------------------------------

const REQUIRED = 40;
const SPLIT = 20;

/**
 * Generates a deterministic set of 40 questions from a facts object,
 * split into 20 training questions and 20 held-out questions.
 *
 * @param {object} facts  Output of extractFacts (merged across files) + entryPoints
 * @param {number} seed   Integer seed for the PRNG
 * @returns {{ training: object[], heldOut: object[] }}
 * @throws {InsufficientFactsError} When fewer than 40 distinct questions can be built
 */
export function generateQuestions(facts, seed) {
  // Build the full pool from all template types
  const pool = [
    ...definitionQuestions(facts),
    ...importQuestions(facts),
    ...callSiteQuestions(facts),
    ...entryPointQuestions(facts),
  ];

  // Deduplicate by ID
  const seen = new Set();
  const deduped = [];
  for (const q of pool) {
    if (!seen.has(q.id)) {
      seen.add(q.id);
      deduped.push(q);
    }
  }

  if (deduped.length < REQUIRED) {
    throw new InsufficientFactsError(deduped.length, REQUIRED);
  }

  // Seed PRNG and shuffle
  const rand = mulberry32(seed);
  shuffle(deduped, rand);

  return {
    training: deduped.slice(0, SPLIT),
    heldOut: deduped.slice(SPLIT, SPLIT * 2),
  };
}

/** Selects a definition question whose full answer can be read from the fetched files. */
export function buildSourceEvidence(questions, files) {
  for (const [set, candidates] of [['Held-out', questions.heldOut], ['Training', questions.training]]) {
    for (const question of candidates) {
      if (!question.sourceLocations?.length) continue;
      const locations = question.sourceLocations.map(({ filePath, line }) => ({
        filePath,
        line,
        source: files.get(filePath)?.split(/\r?\n/)[line - 1],
      }));
      if (locations.every(({ source }) => source !== undefined)) {
        return { questionId: question.id, question: question.text, set, locations };
      }
    }
  }
  return null;
}
