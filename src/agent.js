/**
 * agent.js — LLM context assembly and questioning.
 *
 * The only module that calls `fetch` to an LLM endpoint.
 * Never invents or simulates answers.
 * API key comes from ANTHROPIC_API_KEY env (Node) or caller parameter (browser).
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default Anthropic model identifier. Can be replaced by callers for testing. */
export let DEFAULT_MODEL = 'claude-haiku-4-5';

const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class RateLimitError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(
      `Anthropic API rate limit hit (HTTP ${status}). Please wait before retrying.`
    );
    this.name = 'RateLimitError';
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// askLLM
// ---------------------------------------------------------------------------

/**
 * Sends a prompt to the Anthropic Messages API and returns the reply text.
 *
 * When `apiKey` is falsy, returns `{ status: 'awaiting_key' }` immediately
 * without making any network request and without throwing.
 *
 * @param {string} prompt
 * @param {string|null|undefined} apiKey
 * @returns {Promise<string | { status: 'awaiting_key' }>}
 * @throws {RateLimitError} On HTTP 429.
 * @throws {Error} On other non-2xx responses.
 */
export async function askLLM(prompt, apiKey) {
  if (!apiKey) {
    return { status: 'awaiting_key' };
  }

  const body = JSON.stringify({
    model: DEFAULT_MODEL,
    max_tokens: 1024,
    messages: [{ role: 'user', content: prompt }],
  });

  const response = await fetch(ANTHROPIC_API_URL, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': ANTHROPIC_VERSION,
      'content-type': 'application/json',
    },
    body,
  });

  if (!response.ok) {
    if (response.status === 429) {
      throw new RateLimitError(response.status);
    }
    const text = await response.text().catch(() => '');
    throw new Error(`Anthropic API returned HTTP ${response.status}: ${text}`);
  }

  const data = await response.json();
  return data.content[0].text;
}

// ---------------------------------------------------------------------------
// parseAnswer
// ---------------------------------------------------------------------------

/**
 * Parses the LLM's text reply into an array of answer strings.
 *
 * Algorithm:
 *  1. Split on newlines.
 *  2. Remove empty lines.
 *  3. Strip leading bullet markers (-, *, numbered prefixes like "1." or "1)").
 *  4. Trim whitespace.
 *  5. Drop empty strings.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function parseAnswer(text) {
  if (typeof text !== 'string') return [];

  return text
    .split('\n')
    .map((line) => line.replace(/^[\-\*]\s+/, '').replace(/^\d+[\.\)]\s*/, '').trim())
    .filter((line) => line.length > 0);
}

// ---------------------------------------------------------------------------
// buildContext
// ---------------------------------------------------------------------------

/**
 * Assembles the agent context string from repository data.
 *
 * The steering document section is included only when `steeringMarkdown` is truthy.
 *
 * @param {string[]} tree  Array of file paths (the tree listing)
 * @param {string} readme  README file content
 * @param {string} packageJson  package.json file content
 * @param {string|null|undefined} steeringMarkdown  Optional steering document
 * @returns {string}
 */
export function buildContext(tree, readme, packageJson, steeringMarkdown) {
  const parts = [];

  parts.push('# File tree');
  parts.push(Array.isArray(tree) ? tree.join('\n') : String(tree));
  parts.push('');

  parts.push('# README');
  parts.push(readme || '(no README)');
  parts.push('');

  parts.push('# package.json');
  parts.push(packageJson || '(no package.json)');
  parts.push('');

  if (steeringMarkdown) {
    parts.push('# Steering document');
    parts.push(steeringMarkdown);
    parts.push('');
  }

  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// assemblePrompt
// ---------------------------------------------------------------------------

/**
 * Builds a prompt string for a single question.
 *
 * @param {string} context  Built by buildContext
 * @param {{ text: string }} question  A question object with a `text` field
 * @returns {string}
 */
export function assemblePrompt(context, question) {
  return (
    context +
    `Question: ${question.text}\n\n` +
    `Answer with a plain list, one item per line, no extra explanation.\n`
  );
}

// ---------------------------------------------------------------------------
// runQuestions
// ---------------------------------------------------------------------------

/**
 * Runs each question `repetitions` times through the LLM.
 *
 * Returns `{ status: 'awaiting_key' }` immediately if any `askLLM` call does so.
 *
 * @param {Array<{ id: string, text: string }>} questions
 * @param {string|null|undefined} apiKey
 * @param {string} context
 * @param {number} [repetitions=3]
 * @returns {Promise<Array<{ questionId: string, answerSets: string[][] }> | { status: 'awaiting_key' }>}
 */
export async function runQuestions(questions, apiKey, context, repetitions = 3) {
  const results = [];

  for (const question of questions) {
    const answerSets = [];

    for (let rep = 0; rep < repetitions; rep++) {
      const prompt = assemblePrompt(context, question);
      const reply = await askLLM(prompt, apiKey);

      if (reply && typeof reply === 'object' && reply.status === 'awaiting_key') {
        return { status: 'awaiting_key' };
      }

      answerSets.push(parseAnswer(/** @type {string} */ (reply)));
    }

    results.push({ questionId: question.id, answerSets });
  }

  return results;
}

/** Runs the same held-out questions once per condition. */
export async function runHeldOutPair(questions, apiKey, context, steeringMarkdown) {
  const baseline = await runQuestions(questions, apiKey, context, 1);
  if (baseline.status === 'awaiting_key') return baseline;
  const steered = await runQuestions(
    questions, apiKey, context + '\n# Steering document\n' + steeringMarkdown + '\n', 1
  );
  return { baseline, steered };
}

// ---------------------------------------------------------------------------
// API key resolution helper
// ---------------------------------------------------------------------------

/**
 * Returns the API key from the Node.js environment if available, or null.
 * In a browser context this always returns null; callers supply the key via
 * the renderApiKeyInput callback.
 *
 * @returns {string|null}
 */
export function getEnvApiKey() {
  if (
    typeof process !== 'undefined' &&
    process.env &&
    process.env.ANTHROPIC_API_KEY
  ) {
    return process.env.ANTHROPIC_API_KEY;
  }
  return null;
}
