import { scoreRepetitions } from './score.js';

const extensions = ['js', 'ts', 'jsx', 'tsx', 'mjs', 'cjs'];

function resolveRelative(from, name, records) {
  if (!name.startsWith('./') && !name.startsWith('../')) return;
  const parts = from.split('/').slice(0, -1);
  for (const segment of name.split('/')) {
    if (segment === '..') {
      if (!parts.length) return;
      parts.pop();
    } else if (segment && segment !== '.') {
      parts.push(segment);
    }
  }
  const target = parts.join('/');
  if (records.has(target)) return target;
  const candidates = extensions.flatMap((ext) => [target + '.' + ext, target + '/index.' + ext]);
  const matches = candidates.filter((candidate) => records.has(candidate));
  if (matches.length === 1) return matches[0];
}

/** Creates the common file index used by the source and agent views. */
export function buildFileRecords(files, questions = [], answers = []) {
  const paths = files.map(({ path }) => path).sort();
  const records = new Map(files.map((file) => [file.path, { ...file, checks: [] }]));
  const answerSets = new Map(answers.map((answer) => [answer.questionId, answer.answerSets]));

  for (const question of questions) {
    const replies = answerSets.get(question.id);
    if (!replies?.length) continue;
    const agreement = scoreRepetitions(question.answerSet, replies).mean;
    for (const path of question.sourceFiles ?? question.answerSet) {
      records.get(path)?.checks.push({ question, replies, agreement });
    }
  }

  const edges = [];
  for (const { path: from, imports } of files) {
    const targets = new Set(imports.map(({ fromModule }) => resolveRelative(from, fromModule, records)));
    for (const to of targets) {
      if (to && from !== to) edges.push({ from, to });
    }
  }
  return { paths, records, edges };
}

/** Reads one declaration from the selected file's captured source bytes. */
export function selectFileEvidence(record, source, questions) {
  if (!record || typeof source !== 'string') return null;
  const lines = source.split(/\r?\n/);
  for (const [split, candidates] of [
    ['Held-out', questions?.heldOut ?? []],
    ['Training', questions?.training ?? []],
  ]) {
    for (const question of candidates) {
      const location = question.sourceLocations?.find(({ filePath }) => filePath === record.path);
      if (!location) continue;
      const text = lines[location.line - 1];
      if (text?.trim()) {
        return { ...location, source: text, question, split, locations: question.sourceLocations.length };
      }
    }
  }
  for (const { line } of record.definitions) {
    const text = lines[line - 1];
    if (text?.trim()) return { filePath: record.path, line, source: text, question: null };
  }
  return null;
}
