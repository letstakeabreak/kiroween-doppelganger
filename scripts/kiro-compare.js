// Measures whether a generated steering document changes the answers Kiro itself gives.
// Protocol (differs from scripts/record.js): questions are batched, one Kiro CLI call per condition.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { scoreAnswer } from '../src/score.js';
import { generateSteering } from '../src/steer.js';
import { prepare, readCheckout } from './record.js';

const { values } = parseArgs({ options: { checkout: { type: 'string' }, output: { type: 'string' } } });
const target = { repository: 'sindresorhus/ky', commit: '3541888878c4d303a8bc2ad61815f4e048f55a5d', checkout: values.checkout };
const { questions, facts, context } = prepare(readCheckout(target));

function askKiro(workspace, questionList, label) {
  const numbered = questionList.map((q, i) => `${i + 1}. ${q.text}`).join('\n');
  const prompt = `${context}\n\nAnswer every question below using only the information above. Do not use any tools or read any files.\n` +
    `Reply with ONLY one JSON object whose keys are the question numbers as strings and whose values are arrays of strings (file paths or names, nothing else).\n\n${numbered}\n`;
  const output = execFileSync('kiro-cli', ['chat', '--no-interactive', '--trust-tools=', prompt], {
    cwd: workspace, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 280_000,
  });
  const start = output.indexOf('{');
  const end = output.lastIndexOf('}');
  let parsed;
  try { parsed = JSON.parse(output.slice(start, end + 1)); } catch { throw new Error(`${label}: Kiro reply was not JSON`); }
  return questionList.map((_, i) => (Array.isArray(parsed[String(i + 1)]) ? parsed[String(i + 1)].map(String) : []));
}

const norm = (s) => s.trim().toLowerCase();
const f1 = (q, answer) => scoreAnswer(new Set([...q.answerSet].map(norm)), new Set(answer.map(norm))).f1;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

const emptyWorkspace = mkdtempSync(join(tmpdir(), 'dg-kiro-plain-'));
const trainingAnswers = askKiro(emptyWorkspace, questions.training, 'training');
const trainingF1 = questions.training.map((q, i) => f1(q, trainingAnswers[i]));

const wrongDefinitions = new Set();
questions.training.forEach((question, i) => {
  if (!question.id.startsWith('q-def-') || trainingF1[i] === 1) return;
  for (const fact of facts.definitions) {
    if (question.text === `Which file defines ${fact.name}?` &&
      question.sourceLocations.some(({ filePath, line }) => filePath === fact.filePath && line === fact.line)) wrongDefinitions.add(fact);
  }
});
const steering = generateSteering([...wrongDefinitions]);
if (!steering) throw new Error('Training produced no steering (Kiro answered every definition question correctly).');

const steeredWorkspace = mkdtempSync(join(tmpdir(), 'dg-kiro-steered-'));
mkdirSync(join(steeredWorkspace, '.kiro', 'steering'), { recursive: true });
writeFileSync(join(steeredWorkspace, '.kiro', 'steering', 'architecture.md'), steering);

const baselineAnswers = askKiro(emptyWorkspace, questions.heldOut, 'held-out without steering');
const steeredAnswers = askKiro(steeredWorkspace, questions.heldOut, 'held-out with steering');
const baseline = questions.heldOut.map((q, i) => f1(q, baselineAnswers[i]));
const steered = questions.heldOut.map((q, i) => f1(q, steeredAnswers[i]));

const record = {
  agent: 'Kiro CLI (default model selection, no tools)', repository: target.repository, commit: target.commit,
  recordedAt: new Date().toISOString(), seed: 20261129, protocol: 'batched: one Kiro CLI call per condition, one response per question',
  training: { questions: questions.training.length, meanF1: mean(trainingF1), wrongDefinitionFacts: wrongDefinitions.size },
  heldOut: { questions: questions.heldOut.length, meanF1WithoutSteering: mean(baseline), meanF1WithSteering: mean(steered),
    perQuestion: questions.heldOut.map((q, i) => ({ id: q.id, without: baseline[i], with: steered[i] })) },
  steeringBytes: steering.length,
};
writeFileSync(resolve(values.output), JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
writeFileSync(resolve(values.output).replace(/\.json$/, '.steering.md'), steering, { flag: 'wx' });
console.log(JSON.stringify({ training: record.training, heldOut: { without: record.heldOut.meanF1WithoutSteering, with: record.heldOut.meanF1WithSteering } }));
