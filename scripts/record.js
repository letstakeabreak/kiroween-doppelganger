import { execFileSync } from 'node:child_process';
import { accessSync, constants, lstatSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { assemblePrompt, buildContext, parseAnswer } from '../src/agent.js';
import { extractEntryPoints, extractFacts } from '../src/facts.js';
import { generateQuestions } from '../src/questions.js';
import { scoreRepetitions } from '../src/score.js';
import { generateSteering } from '../src/steer.js';

const MODEL = 'claude-haiku-4-5-20251001';
// OpenAI model chosen from https://developers.openai.com/api/docs/models/gpt-6-luna (accessed 2026-12-04 KST):
// "our most efficient model for focused, high-volume tasks", $0.10 input and $0.50 output per 1M tokens.
const OPENAI_MODEL = 'gpt-6-luna';
const PROVIDERS = {
  anthropic: { model: MODEL, keyEnv: 'DOPPEL_ANTHROPIC_API_KEY', keyError: 'A dedicated Anthropic key is required.' },
  openai: { model: OPENAI_MODEL, keyEnv: 'DOPPEL_OPENAI_API_KEY', keyError: 'A dedicated OpenAI key is required.' },
};
const SEED = 20261129;
const TRAINING_REPEATS = 3;
const MAX_REQUESTS = 101;
const MAX_REPLY_TOKENS = 256;
const MAX_PROMPT_BYTES = 65_536;
const README_EXCERPT_BYTES = 16_384;
const MAX_SOURCE_BYTES = 1_536_000;
const MAX_FILES = 150;
const SOURCE_PATH = /\.(?:js|ts|jsx|tsx|mjs|cjs)$/i;
const ENTRY_FILES = new Set(['README.md', 'readme.md', 'package.json']);
const COMMIT = /^[a-f0-9]{40}$/;
const REPOSITORY = /^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/;
const PUBLIC_TARGET = {
  repository: 'sindresorhus/ky',
  commit: '3541888878c4d303a8bc2ad61815f4e048f55a5d',
};

/** Keeps provider headers, bodies and network errors out of diagnostics. */
export function createAnthropicTransport(apiKey, fetchImpl = fetch) {
  return async (prompt) => {
    const signal = AbortSignal.timeout(20_000);
    let response;
    try {
      response = await fetchImpl('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: MAX_REPLY_TOKENS,
          messages: [{ role: 'user', content: prompt }],
        }),
        redirect: 'error',
        signal,
      });
    } catch {
      throw new Error('Model request failed.');
    }
    if (!response?.ok) throw new Error('Model request failed.');
    let message;
    try {
      message = await response.json();
    } catch {
      throw new Error('Model response could not be used.');
    }
    if (message?.model !== MODEL || message.stop_reason !== 'end_turn' ||
      !Array.isArray(message.content) || !message.content.length ||
      !message.content.every((block) => block?.type === 'text' && typeof block.text === 'string')) {
      throw new Error('Model response could not be used.');
    }
    return message.content.map(({ text }) => text).join('\n');
  };
}

function checkTarget({ repository, commit }) {
  if (!REPOSITORY.test(repository ?? '')) throw new Error('A GitHub owner/repository is required.');
  if (!COMMIT.test(commit ?? '')) throw new Error('A full lowercase Git commit SHA is required.');
}

/** Same contract as the Anthropic transport: provider text, headers and network errors stay out of diagnostics. */
export function createOpenAITransport(apiKey, fetchImpl = fetch) {
  return async (prompt) => {
    const signal = AbortSignal.timeout(20_000);
    let response;
    try {
      response = await fetchImpl('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: OPENAI_MODEL,
          input: prompt,
          max_output_tokens: MAX_REPLY_TOKENS,
          reasoning: { effort: 'none' },
          store: false,
        }),
        redirect: 'error',
        signal,
      });
    } catch {
      throw new Error('Model request failed.');
    }
    if (!response?.ok) throw new Error('Model request failed.');
    let message;
    try {
      message = await response.json();
    } catch {
      throw new Error('Model response could not be used.');
    }
    const parts = Array.isArray(message?.output)
      ? message.output.filter((item) => item?.type === 'message').flatMap((item) => item.content ?? [])
      : [];
    if (message?.status !== 'completed' || typeof message.model !== 'string' ||
      !message.model.startsWith(OPENAI_MODEL) || !parts.length ||
      !parts.every((part) => part?.type === 'output_text' && typeof part.text === 'string')) {
      throw new Error('Model response could not be used.');
    }
    return parts.map(({ text }) => text).join('\n');
  };
}

export function readCheckout({ checkout, repository, commit }) {
  const git = (...args) => execFileSync('git', ['-C', checkout, ...args], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_NO_LAZY_FETCH: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_ALLOW_PROTOCOL: '',
    },
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const origin = git('config', '--local', '--get', 'remote.origin.url').trim().replace(/\.git$/, '');
    if (![`https://github.com/${repository}`, `git@github.com:${repository}`].includes(origin) ||
      git('cat-file', '-t', commit).trim() !== 'commit') {
      throw new Error('Checkout does not match the pinned public target.');
    }
    const entries = git('ls-tree', '-lrz', '--full-tree', commit).split('\0').filter(Boolean)
      .map((entry) => {
        const tab = entry.indexOf('\t');
        const [mode, type, object, size] = entry.slice(0, tab).split(/\s+/);
        return { mode, type, object, size: Number(size), path: entry.slice(tab + 1) };
      })
      .filter(({ mode, type }) => type === 'blob' && ['100644', '100755'].includes(mode));
    const selected = entries.filter(({ path }) => SOURCE_PATH.test(path) || ENTRY_FILES.has(path));
    if (selected.filter(({ path }) => SOURCE_PATH.test(path)).length > MAX_FILES ||
      selected.reduce((total, { size }) => total + size, 0) > MAX_SOURCE_BYTES) {
      throw new Error('Pinned source exceeds the recording scope.');
    }
    return {
      repository, commit,
      treePaths: entries.map(({ path }) => path),
      files: new Map(selected.map(({ path, object }) => [path, git('cat-file', 'blob', object)])),
    };
  } catch {
    throw new Error('Could not read the pinned public Git checkout within the recording limits.');
  }
}

export function prepare(target) {
  const { files, treePaths } = target;
  const source = [...files].filter(([path]) => SOURCE_PATH.test(path));
  const packageText = files.get('package.json') ?? '';
  let staticFacts;
  let entryPoints;
  try {
    staticFacts = source.map(([path, text]) => extractFacts(text, path));
    entryPoints = packageText ? extractEntryPoints(JSON.parse(packageText)) : [];
  } catch {
    throw new Error('Pinned source or package could not be analyzed.');
  }
  const facts = {
    definitions: staticFacts.flatMap(({ definitions }) => definitions),
    imports: staticFacts.flatMap(({ imports }) => imports),
    callSites: staticFacts.flatMap(({ callSites }) => callSites),
    entryPoints,
  };
  let questions;
  try {
    questions = generateQuestions(facts, SEED);
  } catch {
    throw new Error('Pinned source has insufficient distinct facts.');
  }
  if (!questions.training.some(({ id }) => id.startsWith('q-def-'))) {
    throw new Error('Pinned source has no supported training questions.');
  }
  if (questions.heldOut.some(({ answerSet }) => !answerSet.size)) {
    throw new Error('Pinned source yielded held-out questions without expected answers.');
  }
  const readme = Buffer.from(files.get('README.md') || files.get('readme.md') || '', 'utf8');
  const excerpt = readme.subarray(0, README_EXCERPT_BYTES).toString('utf8');
  const context = buildContext(treePaths, excerpt, packageText);
  const basePrompts = [...questions.training, ...questions.heldOut]
    .map((question) => assemblePrompt(context, question));
  if (basePrompts.some((prompt) => Buffer.byteLength(prompt) > MAX_PROMPT_BYTES)) {
    throw new Error('Pinned source exceeds the prompt limit.');
  }
  return { questions, facts, context };
}

export function answerCounts(question, answer) {
  const expected = new Set([...question.answerSet].map((value) => value.trim().toLowerCase()));
  const answered = new Set(answer.map((value) => value.trim().toLowerCase()));
  const matched = [...answered].filter((value) => expected.has(value)).length;
  return { matched, expected: expected.size, answered: answered.size };
}

/** The injected transport is for offline tests and produces fixture evidence only. */
export async function evaluate(target, transport, now = () => new Date(), model = MODEL) {
  checkTarget(target);
  const { questions, facts, context } = prepare(target);
  let requests = 0;
  const ask = async (prompt) => {
    if (requests >= MAX_REQUESTS) throw new Error('Recording request limit reached.');
    if (Buffer.byteLength(prompt) > MAX_PROMPT_BYTES) throw new Error('Steered prompt exceeds the prompt limit.');
    requests++;
    const reply = await transport(prompt);
    if (typeof reply !== 'string') throw new Error('Model response could not be used.');
    return parseAnswer(reply);
  };

  const smoke = await ask('Reply with the single word OK.');
  if (smoke.length !== 1 || smoke[0].toLowerCase() !== 'ok') {
    throw new Error('Model smoke check failed.');
  }
  const wrongDefinitions = new Set();
  for (const question of questions.training) {
    const prompt = assemblePrompt(context, question);
    const answers = [];
    for (let repeat = 0; repeat < TRAINING_REPEATS; repeat++) answers.push(await ask(prompt));
    if (!question.id.startsWith('q-def-') || scoreRepetitions(question.answerSet, answers).mean === 1) continue;
    for (const fact of facts.definitions) {
      if (question.text === `Which file defines ${fact.name}?` &&
        question.sourceLocations.some(({ filePath, line }) => filePath === fact.filePath && line === fact.line)) {
        wrongDefinitions.add(fact);
      }
    }
  }
  const steering = generateSteering([...wrongDefinitions]);
  if (!steering) throw new Error('Training produced no supported steering.');
  const steeredContext = context + '\n# Steering document\n' + steering + '\n';
  const steeredPrompts = questions.heldOut.map((question) => assemblePrompt(steeredContext, question));
  if (steeredPrompts.some((prompt) => Buffer.byteLength(prompt) > MAX_PROMPT_BYTES)) {
    throw new Error('Steered prompt exceeds the prompt limit.');
  }
  const heldOut = [];
  for (const question of questions.heldOut) {
    heldOut.push({
      id: question.id,
      baseline: answerCounts(question, await ask(assemblePrompt(context, question))),
    });
  }
  for (const [index, question] of questions.heldOut.entries()) {
    heldOut[index].steered = answerCounts(question, await ask(steeredPrompts[index]));
  }
  return {
    version: 1, provenance: 'fixture', repository: target.repository, commit: target.commit,
    model, recordedAt: now().toISOString(), seed: SEED,
    trainingRepeats: TRAINING_REPEATS, heldOutRepeats: 1, heldOut,
  };
}

export async function recordFromCheckout(options, { env = process.env, fetchImpl } = {}) {
  if (env.DOPPEL_MODEL_RUN_APPROVED !== '1') throw new Error('Direct model run approval is required.');
  const provider = PROVIDERS[options.provider ?? 'anthropic'];
  if (!provider) throw new Error('Use provider anthropic or openai.');
  const key = env[provider.keyEnv];
  if (!key?.trim()) throw new Error(provider.keyError);
  checkTarget(options);
  if (options.repository !== PUBLIC_TARGET.repository || options.commit !== PUBLIC_TARGET.commit) {
    throw new Error('Select the supported pinned public repository and commit.');
  }
  if (!options.checkout || !options.output?.endsWith('.json')) {
    throw new Error('A checkout directory and a new .json output path are required.');
  }
  const output = resolve(options.output);
  try {
    if (lstatSync(output, { throwIfNoEntry: false })) throw new Error('Output already exists.');
    accessSync(dirname(output), constants.W_OK);
  } catch {
    throw new Error('The output must be a new file in a writable directory.');
  }
  const transport = (options.provider ?? 'anthropic') === 'openai'
    ? createOpenAITransport(key, fetchImpl)
    : createAnthropicTransport(key, fetchImpl);
  const artifact = await evaluate(readCheckout(options), transport, undefined, provider.model);
  if (!fetchImpl) artifact.provenance = options.provider ?? 'anthropic';
  try {
    writeFileSync(output, JSON.stringify(artifact, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  } catch {
    throw new Error('The complete record could not be saved.');
  }
  return artifact;
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        checkout: { type: 'string' }, repository: { type: 'string' },
        commit: { type: 'string' }, output: { type: 'string' }, provider: { type: 'string' },
      },
    }));
  } catch {
    throw new Error('Use --checkout, --repository, --commit, --output, and optionally --provider anthropic|openai.');
  }
  await recordFromCheckout(values);
  console.log('Complete comparison record saved.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
