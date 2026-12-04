import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordFromCheckout } from './record.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

function sendJson(response, status, data) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}

/** Loopback review server. One fixed evaluation per launch, including a failed attempt. */
export function createReviewServer({ publicDir = dist, run = null } = {}) {
  let state = run ? 'ready' : 'unavailable';
  let recording = null;

  const server = createServer(async (request, response) => {
    const host = '127.0.0.1:' + server.address().port;
    if (request.headers.host !== host) return sendJson(response, 403, { status: 'forbidden' });

    const path = request.url.split('?')[0];
    if (path === '/api/evaluation') {
      if (request.method === 'GET') return sendJson(response, 200, { status: state });
      if (request.method !== 'POST') return sendJson(response, 405, { status: 'unavailable' });
      if (request.headers.origin !== 'http://' + host) return sendJson(response, 403, { status: 'forbidden' });
      if (state !== 'ready') return sendJson(response, 409, { status: state });
      state = 'running';
      try {
        recording = await run();
        state = 'complete';
        return sendJson(response, 200, recording);
      } catch {
        state = 'failed';
        return sendJson(response, 502, { status: state });
      }
    }

    if (request.method !== 'GET') return sendJson(response, 405, { status: 'unavailable' });
    if (path === '/evaluation.json') {
      return sendJson(response, recording ? 200 : 404, recording ?? { status: state });
    }

    const asset = path === '/' ? 'index.html' : path.match(/^\/(assets\/[a-z\d_.-]+\.(?:js|css))$/i)?.[1];
    if (!asset) return sendJson(response, 404, { status: 'unavailable' });
    try {
      const body = await readFile(resolve(publicDir, asset));
      const type = { html: 'text/html', js: 'text/javascript', css: 'text/css' }[asset.split('.').at(-1)];
      response.writeHead(200, { 'content-type': type + '; charset=utf-8', 'x-content-type-options': 'nosniff' });
      response.end(body);
    } catch {
      sendJson(response, 404, { status: 'unavailable' });
    }
  });
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [, , checkout, repository, commit, output] = process.argv;
  const provider = process.env.DOPPEL_PROVIDER === 'openai' ? 'openai' : 'anthropic';
  const keyName = provider === 'openai' ? 'DOPPEL_OPENAI_API_KEY' : 'DOPPEL_ANTHROPIC_API_KEY';
  const allowed = process.env.DOPPEL_MODEL_RUN_APPROVED === '1' && Boolean(process.env[keyName]);
  const run = allowed ? () => recordFromCheckout({ checkout, repository, commit, output, provider }) : null;
  createReviewServer({ run }).listen(4178, '127.0.0.1', () => {
    console.log('Local review: http://127.0.0.1:4178/?review=1');
  });
}
