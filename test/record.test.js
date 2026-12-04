import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAnthropicTransport, createOpenAITransport, evaluate, recordFromCheckout } from '../scripts/record.js';
import { extractFacts } from '../src/facts.js';
import { generateQuestions } from '../src/questions.js';

const model = 'claude-haiku-4-5-20251001';
const recordedAt = '2026-12-01T03:04:05.000Z';
const source = Array.from({ length: 42 }, (_, index) =>
  `export function f${index}() {}`
).join('\n');
const target = {
  repository: 'sindresorhus/ky',
  commit: '3541888878c4d303a8bc2ad61815f4e048f55a5d',
  treePaths: ['source.ts', 'README.md'],
  files: new Map([['source.ts', source], ['README.md', 'fixture context']]),
};

test('records a capped paired run with data-only outcome rows', async () => {
  const prompts = [];
  const { training, heldOut } = generateQuestions(extractFacts(source, 'source.ts'), 20261129);
  const missedQuestion = training[0];
  const unrelatedSymbol = training[1].text.match(/defines (.+)\?/)[1];
  const artifact = await evaluate(target, async (prompt) => {
    prompts.push(prompt);
    if (prompts.length === 1) return 'OK';
    if (prompts.length <= 61 && prompt.includes(missedQuestion.text)) return 'other.ts';
    if (prompts.length <= 81 && prompts.length > 61) return 'wrong.ts';
    return '1. SOURCE.TS\n- source.ts';
  }, () => new Date(recordedAt));

  assert.equal(prompts.length, 101);
  assert.deepEqual(
    prompts.slice(1, 61).map((prompt) => prompt.match(/Question: (.*)/)[1]),
    training.flatMap(({ text }) => [text, text, text])
  );
  const pairedQuestions = heldOut.map(({ text }) => text);
  assert.deepEqual(prompts.slice(61, 81).map((prompt) => prompt.match(/Question: (.*)/)[1]), pairedQuestions);
  assert.deepEqual(prompts.slice(81).map((prompt) => prompt.match(/Question: (.*)/)[1]), pairedQuestions);
  const steering = prompts[81].match(/# Steering document\n([\s\S]*?)\nQuestion:/)[1];
  assert.match(steering, /\(function\) is defined in `source\.ts`/);
  assert.ok(!steering.includes('`' + unrelatedSymbol + '`'));
  assert.ok(prompts.slice(1, 81).every((prompt) => !prompt.includes('# Steering document')));
  assert.deepEqual(artifact, {
    version: 1, provenance: 'fixture', repository: target.repository, commit: target.commit,
    model, recordedAt, seed: 20261129, trainingRepeats: 3, heldOutRepeats: 1,
    heldOut: heldOut.map(({ id }) => ({
      id,
      baseline: { matched: 0, expected: 1, answered: 1 },
      steered: { matched: 1, expected: 1, answered: 1 },
    })),
  });
});

test('insufficient source facts fail before the smoke request', async () => {
  let calls = 0;
  const tiny = { ...target, files: new Map([['source.ts', 'export function one() {}']]) };
  await assert.rejects(evaluate(tiny, async () => { calls++; }), /not enough|insufficient/i);
  assert.equal(calls, 0);
});

test('held-out questions without expected answers fail before transport', async () => {
  const imports = Array.from({ length: 20 }, (_, index) => `import {} from './fixture${index}';`).join('\n');
  const emptyFacts = {
    ...target,
    files: new Map([['source.ts', source + '\n' + imports]]),
  };
  await assert.rejects(
    evaluate(emptyFacts, async () => assert.fail('transport must not be called')),
    /expected answers/i
  );
});

test('large readme input is limited to a shared context excerpt', async () => {
  const files = new Map(target.files);
  files.set('README.md', 'README start\n' + 'é'.repeat(40_000) + '\nREADME end');
  let calls = 0;
  await assert.rejects(evaluate({ ...target, files }, async (prompt) => {
    if (++calls === 1) return 'OK';
    assert.match(prompt, /README start/);
    assert.doesNotMatch(prompt, /README end/);
    assert.ok(Buffer.byteLength(prompt) < 17_000);
    throw new Error('end fixture after context check');
  }), /end fixture after context check/);
  assert.equal(calls, 2);
});

test('no missed definition stops before the paired comparison', async () => {
  let calls = 0;
  await assert.rejects(evaluate(target, async () => ++calls === 1 ? 'OK' : 'source.ts'), /no supported steering/i);
  assert.equal(calls, 61);
});

test('a failed request ends the run with no retry', async () => {
  let calls = 0;
  await assert.rejects(evaluate(target, async () => {
    calls++;
    if (calls === 82) throw new Error('generic fake failure');
    return calls === 1 ? 'OK' : 'wrong.ts';
  }), /generic fake failure/);
  assert.equal(calls, 82);
});

test('only exact approval and a dedicated key authorize loading a checkout', async () => {
  const forbiddenTransport = async () => assert.fail('transport must not be called');
  for (const [env, expected] of [
    [{ DOPPEL_MODEL_RUN_APPROVED: 'yes', DOPPEL_ANTHROPIC_API_KEY: 'fixture' }, /approval/i],
    [{ DOPPEL_MODEL_RUN_APPROVED: '1', ANTHROPIC_API_KEY: 'fixture' }, /dedicated/i],
  ]) {
    await assert.rejects(recordFromCheckout({}, { env, fetchImpl: forbiddenTransport }), expected);
  }
});

test('approved invalid source and output parameters cannot reach transport', async () => {
  const env = { DOPPEL_MODEL_RUN_APPROVED: '1', DOPPEL_ANTHROPIC_API_KEY: 'fixture' };
  await assert.rejects(
    recordFromCheckout({ ...target, commit: '../bad', checkout: '.', output: 'result.json' }, {
      env, fetchImpl: async () => assert.fail('transport must not be called'),
    }),
    /commit/i
  );
});

test('a checkout without the pinned public commit cannot reach transport', async () => {
  const env = { DOPPEL_MODEL_RUN_APPROVED: '1', DOPPEL_ANTHROPIC_API_KEY: 'fixture' };
  await assert.rejects(
    recordFromCheckout({
      ...target, checkout: '.', output: 'record-test-output-must-not-exist.json',
    }, { env, fetchImpl: async () => assert.fail('transport must not be called') }),
    /pinned public Git checkout/i
  );
});

test('Node transport uses the fixed model endpoint and stops on nonterminal responses', async () => {
  const response = { model: 'claude-haiku-4-5-20251001', stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }] };
  const request = [];
  const transport = createAnthropicTransport('fixture', async (...args) => {
    request.push(args);
    return { ok: true, json: async () => response };
  });
  assert.equal(await transport('fixture prompt'), 'OK');
  const [[url, options]] = request;
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(options.headers['x-api-key'], 'fixture');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(options.body), {
    model, max_tokens: 256, messages: [{ role: 'user', content: 'fixture prompt' }],
  });

  response.stop_reason = 'max_tokens';
  await assert.rejects(transport('fixture prompt'), /response could not be used/);
  response.stop_reason = 'end_turn';
  response.model = 'another-model';
  await assert.rejects(transport('fixture prompt'), /response could not be used/);
  assert.equal(request.length, 3);
});

test('provider response bodies and exception text never appear in failures', async () => {
  for (const fetchImpl of [
    async () => ({ ok: false, status: 429, text: () => assert.fail('must not read body') }),
    async () => { throw new Error('private request data'); },
    async () => ({ ok: true, json: async () => { throw new Error('private JSON data'); } }),
  ]) {
    await assert.rejects(createAnthropicTransport('fixture', fetchImpl)('fixture'), {
      message: /^(Model request failed|Model response could not be used)\.$/,
    });
  }
});

test('OpenAI transport uses the Responses endpoint with a fixed model and stops on unusable responses', async () => {
  const response = { status: 'completed', model: 'gpt-6-luna-2026-11-01', output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }] };
  const request = [];
  const transport = createOpenAITransport('fixture-key', async (...args) => {
    request.push(args);
    return { ok: true, json: async () => response };
  });
  assert.equal(await transport('fixture prompt'), 'OK');
  const [[url, options]] = request;
  assert.equal(url, 'https://api.openai.com/v1/responses');
  assert.equal(options.headers.authorization, 'Bearer fixture-key');
  assert.equal(options.redirect, 'error');
  assert.ok(options.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(options.body), {
    model: 'gpt-6-luna', input: 'fixture prompt', max_output_tokens: 256, reasoning: { effort: 'none' }, store: false,
  });
  response.status = 'incomplete';
  await assert.rejects(transport('x'), /response could not be used/);
  response.status = 'completed';
  response.model = 'another-model';
  await assert.rejects(transport('x'), /response could not be used/);
});

test('OpenAI provider needs its own approval flag and key, and rejects unknown providers', async () => {
  for (const [env, provider, expected] of [
    [{ DOPPEL_MODEL_RUN_APPROVED: '1', DOPPEL_ANTHROPIC_API_KEY: 'fixture' }, 'openai', /OpenAI key/i],
    [{ DOPPEL_OPENAI_API_KEY: 'fixture' }, 'openai', /approval/i],
    [{ DOPPEL_MODEL_RUN_APPROVED: '1', DOPPEL_OPENAI_API_KEY: 'fixture' }, 'other', /provider/i],
  ]) {
    await assert.rejects(recordFromCheckout({ provider }, { env, fetchImpl: async () => assert.fail('no request') }), expected);
  }
});
