/**
 * test/agent.test.js — Tests for src/agent.js
 *
 * Uses node:test only. fetch is stubbed via globalThis.fetch.
 * Key invariant: when no API key is supplied, askLLM must return
 * { status: 'awaiting_key' } WITHOUT making any network call and
 * WITHOUT throwing.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as agentModule from '../src/agent.js';
import {
  askLLM,
  parseAnswer,
  buildContext,
  assemblePrompt,
  runQuestions,
  RateLimitError,
  DEFAULT_MODEL,
} from '../src/agent.js';

// ---------------------------------------------------------------------------
// Fetch-stubbing helpers
// ---------------------------------------------------------------------------

let _savedFetch;

function stubFetch(handler) {
  _savedFetch = globalThis.fetch;
  globalThis.fetch = handler;
}

function restoreFetch() {
  if (_savedFetch !== undefined) {
    globalThis.fetch = _savedFetch;
    _savedFetch = undefined;
  }
}

function mockAnthropicResponse(text, status = 200) {
  const body = JSON.stringify({ content: [{ text }] });
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(body),
    text: async () => body,
  };
}

// ---------------------------------------------------------------------------
// askLLM — awaiting_key path (THE CRITICAL INVARIANT)
// ---------------------------------------------------------------------------

test('askLLM: null key → { status: awaiting_key }, no fetch call', async () => {
  let fetchCalled = false;
  stubFetch(async () => { fetchCalled = true; return mockAnthropicResponse('x'); });
  try {
    const result = await askLLM('some prompt', null);
    assert.deepEqual(result, { status: 'awaiting_key' });
    assert.equal(fetchCalled, false, 'fetch must NOT be called when key is null');
  } finally {
    restoreFetch();
  }
});

test('askLLM: empty string key → { status: awaiting_key }, no fetch call', async () => {
  let fetchCalled = false;
  stubFetch(async () => { fetchCalled = true; return mockAnthropicResponse('x'); });
  try {
    const result = await askLLM('some prompt', '');
    assert.deepEqual(result, { status: 'awaiting_key' });
    assert.equal(fetchCalled, false, 'fetch must NOT be called when key is empty');
  } finally {
    restoreFetch();
  }
});

test('askLLM: undefined key → { status: awaiting_key }, no fetch call', async () => {
  let fetchCalled = false;
  stubFetch(async () => { fetchCalled = true; return mockAnthropicResponse('x'); });
  try {
    const result = await askLLM('some prompt', undefined);
    assert.deepEqual(result, { status: 'awaiting_key' });
    assert.equal(fetchCalled, false, 'fetch must NOT be called when key is undefined');
  } finally {
    restoreFetch();
  }
});

test('askLLM: no key path does not throw', async () => {
  stubFetch(async () => { throw new Error('should not be called'); });
  try {
    // Must resolve, not reject
    const result = await askLLM('prompt', null);
    assert.equal(typeof result, 'object');
    assert.equal(result.status, 'awaiting_key');
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// askLLM — with a valid key
// ---------------------------------------------------------------------------

test('askLLM: valid key → returns model reply text', async () => {
  stubFetch(async () => mockAnthropicResponse('- foo\n- bar'));
  try {
    const result = await askLLM('prompt', 'test-key-not-real');
    assert.equal(result, '- foo\n- bar');
  } finally {
    restoreFetch();
  }
});

test('askLLM: sends correct headers', async () => {
  let capturedHeaders;
  stubFetch(async (url, opts) => {
    capturedHeaders = opts.headers;
    return mockAnthropicResponse('reply');
  });
  try {
    await askLLM('prompt', 'my-api-key');
    assert.equal(capturedHeaders['x-api-key'], 'my-api-key');
    assert.ok(capturedHeaders['anthropic-version'], 'anthropic-version header required');
    assert.equal(capturedHeaders['content-type'], 'application/json');
  } finally {
    restoreFetch();
  }
});

test('askLLM: sends POST to Anthropic messages endpoint', async () => {
  let capturedUrl;
  stubFetch(async (url, opts) => {
    capturedUrl = url;
    return mockAnthropicResponse('reply');
  });
  try {
    await askLLM('prompt', 'key');
    assert.ok(capturedUrl.includes('anthropic.com'), `URL should include anthropic.com, got ${capturedUrl}`);
    assert.ok(capturedUrl.includes('messages'), `URL should include messages, got ${capturedUrl}`);
  } finally {
    restoreFetch();
  }
});

test('askLLM: HTTP 429 throws RateLimitError', async () => {
  stubFetch(async () => mockAnthropicResponse('', 429));
  try {
    await assert.rejects(
      askLLM('prompt', 'key'),
      (err) => {
        assert.ok(err instanceof RateLimitError, `Expected RateLimitError, got ${err.constructor.name}`);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('askLLM: HTTP 401 throws generic Error', async () => {
  stubFetch(async () => mockAnthropicResponse('Unauthorized', 401));
  try {
    await assert.rejects(
      askLLM('prompt', 'key'),
      (err) => {
        assert.ok(err instanceof Error);
        assert.ok(err.message.includes('401'), `Error message should contain status, got: ${err.message}`);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('askLLM: request body contains model and prompt', async () => {
  let capturedBody;
  stubFetch(async (url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return mockAnthropicResponse('reply');
  });
  try {
    await askLLM('my question', 'key');
    assert.equal(capturedBody.model, DEFAULT_MODEL);
    assert.ok(Array.isArray(capturedBody.messages));
    assert.equal(capturedBody.messages[0].role, 'user');
    assert.equal(capturedBody.messages[0].content, 'my question');
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// parseAnswer
// ---------------------------------------------------------------------------

test('parseAnswer: strips dash bullets', () => {
  assert.deepEqual(parseAnswer('- foo\n- bar\n- baz'), ['foo', 'bar', 'baz']);
});

test('parseAnswer: strips asterisk bullets', () => {
  assert.deepEqual(parseAnswer('* alpha\n* beta'), ['alpha', 'beta']);
});

test('parseAnswer: strips numbered list with dot', () => {
  assert.deepEqual(parseAnswer('1. alpha\n2. beta\n3. gamma'), ['alpha', 'beta', 'gamma']);
});

test('parseAnswer: strips numbered list with parenthesis', () => {
  assert.deepEqual(parseAnswer('1) one\n2) two'), ['one', 'two']);
});

test('parseAnswer: drops empty lines', () => {
  assert.deepEqual(parseAnswer('\n\nfoo\n\nbar\n\n'), ['foo', 'bar']);
});

test('parseAnswer: all-empty input returns empty array', () => {
  assert.deepEqual(parseAnswer('\n\n'), []);
  assert.deepEqual(parseAnswer(''), []);
});

test('parseAnswer: trims surrounding whitespace from each line', () => {
  assert.deepEqual(parseAnswer('  foo  \n  bar  '), ['foo', 'bar']);
});

test('parseAnswer: plain lines without bullets pass through', () => {
  assert.deepEqual(parseAnswer('src/index.js\nsrc/utils.js'), ['src/index.js', 'src/utils.js']);
});

test('parseAnswer: mixed bullets and plain lines', () => {
  assert.deepEqual(parseAnswer('- foo\nbar\n* baz'), ['foo', 'bar', 'baz']);
});

test('parseAnswer: non-string input returns empty array', () => {
  assert.deepEqual(parseAnswer(null), []);
  assert.deepEqual(parseAnswer(undefined), []);
  assert.deepEqual(parseAnswer(42), []);
});

// ---------------------------------------------------------------------------
// buildContext
// ---------------------------------------------------------------------------

test('buildContext: includes file tree section', () => {
  const ctx = buildContext(['src/a.js', 'src/b.ts'], '', '', null);
  assert.ok(ctx.includes('File tree'), `Expected "File tree" in context`);
  assert.ok(ctx.includes('src/a.js'));
  assert.ok(ctx.includes('src/b.ts'));
});

test('buildContext: includes README section', () => {
  const ctx = buildContext([], '# My Readme', '', null);
  assert.ok(ctx.includes('README'));
  assert.ok(ctx.includes('My Readme'));
});

test('buildContext: includes package.json section', () => {
  const ctx = buildContext([], '', '{"name":"foo"}', null);
  assert.ok(ctx.includes('package.json'));
  assert.ok(ctx.includes('"name":"foo"'));
});

test('buildContext: omits steering section when steeringMarkdown is null', () => {
  const ctx = buildContext([], '', '', null);
  assert.ok(!ctx.includes('Steering'), 'Steering section must be absent when null');
});

test('buildContext: omits steering section when steeringMarkdown is empty string', () => {
  const ctx = buildContext([], '', '', '');
  assert.ok(!ctx.includes('Steering'), 'Steering section must be absent when empty');
});

test('buildContext: includes steering section when steeringMarkdown is provided', () => {
  const ctx = buildContext([], '', '', '# Fact sheet\n- foo is in bar.js');
  assert.ok(ctx.includes('Steering document'), 'Steering section must be present when provided');
  assert.ok(ctx.includes('foo is in bar.js'));
});

test('buildContext: handles empty tree array', () => {
  const ctx = buildContext([], 'readme', 'pkg', null);
  assert.ok(typeof ctx === 'string');
  assert.ok(ctx.length > 0);
});

// ---------------------------------------------------------------------------
// assemblePrompt
// ---------------------------------------------------------------------------

test('assemblePrompt: contains context and question text', () => {
  const ctx = 'context here';
  const q = { id: 'q1', text: 'Which file defines foo?' };
  const prompt = assemblePrompt(ctx, q);
  assert.ok(prompt.includes('context here'));
  assert.ok(prompt.includes('Which file defines foo?'));
});

test('assemblePrompt: contains instruction to list one item per line', () => {
  const prompt = assemblePrompt('ctx', { id: 'q1', text: 'question' });
  assert.ok(
    prompt.toLowerCase().includes('list') || prompt.includes('one item per line'),
    'Prompt should instruct plain list format'
  );
});

// ---------------------------------------------------------------------------
// runQuestions — awaiting_key propagation
// ---------------------------------------------------------------------------

test('runQuestions: no key → returns { status: awaiting_key } immediately', async () => {
  let fetchCallCount = 0;
  stubFetch(async () => { fetchCallCount++; return mockAnthropicResponse('answer'); });
  try {
    const questions = [
      { id: 'q1', text: 'Q1?', answerSet: new Set(['a']) },
      { id: 'q2', text: 'Q2?', answerSet: new Set(['b']) },
    ];
    const result = await runQuestions(questions, null, 'some context', 3);
    assert.deepEqual(result, { status: 'awaiting_key' });
    assert.equal(fetchCallCount, 0, 'fetch must not be called when key is absent');
  } finally {
    restoreFetch();
  }
});

test('runQuestions: empty string key → returns { status: awaiting_key }', async () => {
  stubFetch(async () => { throw new Error('must not call fetch'); });
  try {
    const result = await runQuestions([{ id: 'q1', text: 'Q?' }], '', 'ctx', 1);
    assert.deepEqual(result, { status: 'awaiting_key' });
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// runQuestions — normal path with stubbed fetch
// ---------------------------------------------------------------------------

test('runQuestions: returns array with one entry per question', async () => {
  stubFetch(async () => mockAnthropicResponse('- answer_a\n- answer_b'));
  try {
    const questions = [
      { id: 'q1', text: 'Q1?' },
      { id: 'q2', text: 'Q2?' },
      { id: 'q3', text: 'Q3?' },
    ];
    const result = await runQuestions(questions, 'valid-key', 'ctx', 1);
    assert.ok(Array.isArray(result), 'result should be an array');
    assert.equal(result.length, 3);
  } finally {
    restoreFetch();
  }
});

test('runQuestions: each entry has questionId and answerSets', async () => {
  stubFetch(async () => mockAnthropicResponse('- foo'));
  try {
    const questions = [{ id: 'q-def-foo', text: 'Which file defines foo?' }];
    const result = await runQuestions(questions, 'key', 'ctx', 2);
    assert.ok(Array.isArray(result));
    const entry = result[0];
    assert.equal(entry.questionId, 'q-def-foo');
    assert.ok(Array.isArray(entry.answerSets));
    assert.equal(entry.answerSets.length, 2, 'answerSets should have one entry per repetition');
  } finally {
    restoreFetch();
  }
});

test('runQuestions: calls LLM repetitions times per question', async () => {
  let callCount = 0;
  stubFetch(async () => { callCount++; return mockAnthropicResponse('- x'); });
  try {
    const questions = [
      { id: 'q1', text: 'Q1?' },
      { id: 'q2', text: 'Q2?' },
    ];
    await runQuestions(questions, 'key', 'ctx', 3);
    assert.equal(callCount, 6, '2 questions × 3 repetitions = 6 fetch calls');
  } finally {
    restoreFetch();
  }
});

test('runQuestions: each answerSet is a parsed string array', async () => {
  stubFetch(async () => mockAnthropicResponse('- src/foo.js\n- src/bar.js'));
  try {
    const questions = [{ id: 'q1', text: 'Q?' }];
    const result = await runQuestions(questions, 'key', 'ctx', 1);
    const { answerSets } = result[0];
    assert.equal(answerSets.length, 1);
    assert.deepEqual(answerSets[0], ['src/foo.js', 'src/bar.js']);
  } finally {
    restoreFetch();
  }
});

test('runQuestions: default repetitions is 3', async () => {
  let callCount = 0;
  stubFetch(async () => { callCount++; return mockAnthropicResponse('- x'); });
  try {
    const questions = [{ id: 'q1', text: 'Q?' }];
    await runQuestions(questions, 'key', 'ctx'); // no repetitions arg
    assert.equal(callCount, 3, 'Default should be 3 repetitions');
  } finally {
    restoreFetch();
  }
});

test('runQuestions: stops immediately on first awaiting_key result mid-run', async () => {
  // First question works; second question hits no-key (simulate by returning awaiting_key
  // from the stubbed fetch on the second call).  We achieve this by using a real
  // keyless call — but we want to test the propagation path: so we stub askLLM indirectly
  // by passing key=null to runQuestions which triggers awaiting_key on the very first call.
  let callCount = 0;
  stubFetch(async () => { callCount++; return mockAnthropicResponse('- x'); });
  try {
    const questions = Array.from({ length: 5 }, (_, i) => ({ id: `q${i}`, text: `Q${i}?` }));
    const result = await runQuestions(questions, null, 'ctx', 3);
    assert.deepEqual(result, { status: 'awaiting_key' });
    assert.equal(callCount, 0, 'No fetch calls should have been made');
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// DEFAULT_MODEL export
// ---------------------------------------------------------------------------

test('DEFAULT_MODEL is a non-empty string', () => {
  assert.equal(typeof DEFAULT_MODEL, 'string');
  assert.ok(DEFAULT_MODEL.length > 0);
});

test('held-out comparison sends each question once per arm with identical model settings', async () => {
  assert.equal(typeof agentModule.runHeldOutPair, 'function');
  const questions = [{ id: 'held-1', text: 'Question One' }, { id: 'held-2', text: 'Question Two' }];
  const requests = [];
  stubFetch(async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return mockAnthropicResponse('- src/example.js');
  });
  try {
    const results = await agentModule.runHeldOutPair(questions, 'placeholder', 'Base\n', 'Facts\n');
    assert.deepEqual(results.baseline.map((a) => a.questionId), ['held-1', 'held-2']);
    assert.deepEqual(results.steered.map((a) => a.questionId), ['held-1', 'held-2']);
    assert.equal(requests.length, 4);
    for (const [index, question] of questions.entries()) {
      const { messages: baseline, ...before } = requests[index];
      const { messages: steered, ...after } = requests[index + questions.length];
      assert.deepEqual(before, after);
      assert.equal(baseline[0].content, assemblePrompt('Base\n', question));
      assert.match(steered[0].content, /# Steering document\nFacts/);
      assert.match(steered[0].content, new RegExp(question.text));
    }
  } finally {
    restoreFetch();
  }
});

test('held-out comparison rejects provider failure instead of returning a partial result', async () => {
  let calls = 0;
  stubFetch(async () => {
    calls++;
    return calls === 1 ? mockAnthropicResponse('- src/example.js') : new Response('', { status: 503 });
  });
  try {
    await assert.rejects(
      () => agentModule.runHeldOutPair([{ id: 'held', text: 'Question' }], 'placeholder', 'Base', 'Facts'),
      /HTTP 503/
    );
    assert.equal(calls, 2);
  } finally {
    restoreFetch();
  }
});
