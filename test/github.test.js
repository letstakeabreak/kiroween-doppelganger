/**
 * test/github.test.js — Tests for src/github.js
 *
 * Uses node:test only. No external test dependencies.
 * fetch is stubbed via globalThis.fetch for each test that needs network.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseRepoUrl,
  fetchRepoTree,
  fetchFileContents,
  RepoUrlError,
  RateLimitError,
  GitHubFetchError,
} from '../src/github.js';

// ---------------------------------------------------------------------------
// parseRepoUrl — synchronous, no fetch needed
// ---------------------------------------------------------------------------

test('parseRepoUrl: valid URL returns owner and repo', () => {
  const result = parseRepoUrl('https://github.com/vitejs/vite');
  assert.equal(result.owner, 'vitejs');
  assert.equal(result.repo, 'vite');
});

test('parseRepoUrl: strips trailing slash', () => {
  const result = parseRepoUrl('https://github.com/owner/repo/');
  assert.equal(result.owner, 'owner');
  assert.equal(result.repo, 'repo');
});

test('parseRepoUrl: strips .git suffix', () => {
  const result = parseRepoUrl('https://github.com/owner/repo.git');
  assert.equal(result.owner, 'owner');
  assert.equal(result.repo, 'repo');
});

test('parseRepoUrl: strips trailing slash and .git together', () => {
  const result = parseRepoUrl('https://github.com/owner/repo.git/');
  // .git stripping happens before trailing-slash strip
  assert.equal(result.owner, 'owner');
  assert.equal(result.repo, 'repo');
});

test('parseRepoUrl: missing repo segment throws RepoUrlError', () => {
  assert.throws(() => parseRepoUrl('https://github.com/owner'), (err) => {
    assert.ok(err instanceof RepoUrlError, 'Expected RepoUrlError');
    return true;
  });
});

test('parseRepoUrl: non-GitHub URL throws RepoUrlError', () => {
  assert.throws(() => parseRepoUrl('https://gitlab.com/owner/repo'), (err) => {
    assert.ok(err instanceof RepoUrlError);
    return true;
  });
});

test('parseRepoUrl: empty string throws RepoUrlError', () => {
  assert.throws(() => parseRepoUrl(''), (err) => {
    assert.ok(err instanceof RepoUrlError);
    return true;
  });
});

test('parseRepoUrl: non-string throws RepoUrlError', () => {
  assert.throws(() => parseRepoUrl(null), (err) => {
    assert.ok(err instanceof RepoUrlError);
    return true;
  });
});

test('parseRepoUrl: URL with sub-path throws RepoUrlError', () => {
  assert.throws(() => parseRepoUrl('https://github.com/owner/repo/tree/main'), (err) => {
    assert.ok(err instanceof RepoUrlError);
    return true;
  });
});

// ---------------------------------------------------------------------------
// Fetch-stubbing helpers
// ---------------------------------------------------------------------------

let originalFetch;

function stubFetch(handler) {
  originalFetch = globalThis.fetch;
  globalThis.fetch = handler;
}

function restoreFetch() {
  if (originalFetch !== undefined) {
    globalThis.fetch = originalFetch;
    originalFetch = undefined;
  }
}

/**
 * Returns a mock Response-like object.
 * @param {number} status
 * @param {object|string} body
 */
function mockResponse(status, body) {
  const bodyText = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(bodyText),
    text: async () => bodyText,
  };
}

// ---------------------------------------------------------------------------
// fetchRepoTree — HTTP 403/429 → RateLimitError
// ---------------------------------------------------------------------------

test('fetchRepoTree: HTTP 403 throws RateLimitError', async () => {
  stubFetch(async () => mockResponse(403, { message: 'Forbidden' }));
  try {
    await assert.rejects(
      fetchRepoTree('https://github.com/owner/repo'),
      (err) => {
        assert.ok(err instanceof RateLimitError, `Expected RateLimitError, got ${err.constructor.name}`);
        assert.equal(err.status, 403);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: HTTP 429 throws RateLimitError', async () => {
  stubFetch(async () => mockResponse(429, { message: 'Too Many Requests' }));
  try {
    await assert.rejects(
      fetchRepoTree('https://github.com/owner/repo'),
      (err) => {
        assert.ok(err instanceof RateLimitError);
        assert.equal(err.status, 429);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: HTTP 404 throws GitHubFetchError', async () => {
  stubFetch(async () => mockResponse(404, { message: 'Not Found' }));
  try {
    await assert.rejects(
      fetchRepoTree('https://github.com/owner/repo'),
      (err) => {
        assert.ok(err instanceof GitHubFetchError, `Expected GitHubFetchError, got ${err.constructor.name}`);
        assert.equal(err.status, 404);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: HTTP 500 throws GitHubFetchError', async () => {
  stubFetch(async () => mockResponse(500, 'Internal Server Error'));
  try {
    await assert.rejects(
      fetchRepoTree('https://github.com/owner/repo'),
      (err) => {
        assert.ok(err instanceof GitHubFetchError);
        assert.equal(err.status, 500);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// fetchRepoTree — truncation at 150 JS/TS files
// ---------------------------------------------------------------------------

test('fetchRepoTree: caps JS/TS files at 150 and sets truncated', async () => {
  // Build a tree with 200 .js files
  const bigTree = Array.from({ length: 200 }, (_, i) => ({
    path: `src/file${i}.js`,
    type: 'blob',
    size: 100,
  }));

  stubFetch(async () =>
    mockResponse(200, { tree: bigTree, truncated: false })
  );
  try {
    const result = await fetchRepoTree('https://github.com/owner/repo');
    const jsPaths = result.tree.filter((e) => e.path.endsWith('.js'));
    assert.equal(jsPaths.length, 150);
    assert.equal(result.truncated, true);
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: does not set truncated when files <= 150', async () => {
  const tree = Array.from({ length: 50 }, (_, i) => ({
    path: `src/file${i}.ts`,
    type: 'blob',
    size: 100,
  }));

  stubFetch(async () =>
    mockResponse(200, { tree, truncated: false })
  );
  try {
    const result = await fetchRepoTree('https://github.com/owner/repo');
    assert.equal(result.truncated, false);
    assert.equal(result.tree.length, 50);
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: non-JS/TS files are kept in tree but not counted against JS/TS limit', async () => {
  const tree = [
    ...Array.from({ length: 160 }, (_, i) => ({ path: `src/f${i}.js`, type: 'blob', size: 10 })),
    { path: 'README.md', type: 'blob', size: 500 },
    { path: 'package.json', type: 'blob', size: 200 },
  ];

  stubFetch(async () => mockResponse(200, { tree, truncated: false }));
  try {
    const result = await fetchRepoTree('https://github.com/owner/repo');
    const jsFiles = result.tree.filter((e) => e.path.endsWith('.js'));
    const mdFiles = result.tree.filter((e) => e.path.endsWith('.md'));
    assert.equal(jsFiles.length, 150);
    assert.equal(mdFiles.length, 1); // README.md kept
    assert.equal(result.truncated, true);
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: returns owner and repo from parsed URL', async () => {
  stubFetch(async () => mockResponse(200, { tree: [], truncated: false }));
  try {
    const result = await fetchRepoTree('https://github.com/myorg/myrepo');
    assert.equal(result.owner, 'myorg');
    assert.equal(result.repo, 'myrepo');
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// fetchRepoTree — invalid URL throws synchronously before fetch
// ---------------------------------------------------------------------------

test('fetchRepoTree: bad URL throws RepoUrlError synchronously (before fetch)', async () => {
  let fetchCalled = false;
  stubFetch(async () => { fetchCalled = true; return mockResponse(200, { tree: [] }); });
  try {
    await assert.rejects(
      fetchRepoTree('not-a-github-url'),
      (err) => {
        assert.ok(err instanceof RepoUrlError);
        return true;
      }
    );
    assert.equal(fetchCalled, false, 'fetch should not have been called');
  } finally {
    restoreFetch();
  }
});

// ---------------------------------------------------------------------------
// fetchFileContents — byte truncation
// ---------------------------------------------------------------------------

test('fetchFileContents: stops at 1.5 MB and sets truncated', async () => {
  // 1 MB per file text
  const oneMB = 'x'.repeat(1_048_576);

  let callCount = 0;
  stubFetch(async () => {
    callCount++;
    return {
      ok: true,
      status: 200,
      text: async () => oneMB,
      json: async () => ({}),
    };
  });

  try {
    const paths = ['a.js', 'b.js', 'c.js']; // 3 files × 1 MB = 3 MB, limit 1.5 MB
    const result = await fetchFileContents('owner', 'repo', paths);
    assert.equal(result.truncated, true);
    // Should have fetched 1 file (1 MB), second would exceed limit
    assert.equal(result.files.size, 1);
    assert.ok(callCount >= 2 && callCount <= 3); // files are fetched in parallel chunks; the second already exceeds the limit
  } finally {
    restoreFetch();
  }
});

test('fetchFileContents: returns all files when under limit', async () => {
  const tinyText = 'hello world';
  stubFetch(async () => ({
    ok: true,
    status: 200,
    text: async () => tinyText,
    json: async () => ({}),
  }));
  try {
    const paths = ['a.js', 'b.js', 'c.js'];
    const result = await fetchFileContents('owner', 'repo', paths);
    assert.equal(result.truncated, false);
    assert.equal(result.files.size, 3);
    assert.equal(result.files.get('a.js'), tinyText);
  } finally {
    restoreFetch();
  }
});

test('fetchFileContents: HTTP 403 throws RateLimitError', async () => {
  stubFetch(async () => mockResponse(403, 'Forbidden'));
  try {
    await assert.rejects(
      fetchFileContents('owner', 'repo', ['file.js']),
      (err) => {
        assert.ok(err instanceof RateLimitError);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('fetchFileContents: HTTP 404 throws GitHubFetchError', async () => {
  stubFetch(async () => mockResponse(404, 'Not Found'));
  try {
    await assert.rejects(
      fetchFileContents('owner', 'repo', ['file.js']),
      (err) => {
        assert.ok(err instanceof GitHubFetchError);
        return true;
      }
    );
  } finally {
    restoreFetch();
  }
});

test('fetchFileContents: empty paths list returns empty map', async () => {
  stubFetch(async () => mockResponse(200, 'unreachable'));
  try {
    const result = await fetchFileContents('owner', 'repo', []);
    assert.equal(result.files.size, 0);
    assert.equal(result.truncated, false);
  } finally {
    restoreFetch();
  }
});

test('fetchRepoTree: a stalled GitHub request fails with a timeout error instead of hanging', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(options.signal.reason));
  });
  const realTimeout = AbortSignal.timeout;
  AbortSignal.timeout = () => realTimeout.call(AbortSignal, 20);
  try {
    const { fetchRepoTree, GitHubFetchError } = await import('../src/github.js');
    await assert.rejects(() => fetchRepoTree('https://github.com/a/b'), (error) => error instanceof GitHubFetchError && /did not answer/.test(error.message));
  } finally {
    globalThis.fetch = original;
    AbortSignal.timeout = realTimeout;
  }
});

test('fetchFileContents: a file that times out once is retried and the analysis still completes', async () => {
  const original = globalThis.fetch;
  const seen = new Map();
  globalThis.fetch = async (url) => {
    const count = (seen.get(url) ?? 0) + 1;
    seen.set(url, count);
    if (url.endsWith('/flaky.js') && count === 1) {
      const error = new Error('stalled'); error.name = 'TimeoutError'; throw error;
    }
    return { ok: true, status: 200, text: async () => 'export const x = 1;' };
  };
  try {
    const result = await fetchFileContents('o', 'r', ['a.js', 'flaky.js', 'b.js']);
    assert.deepEqual([...result.files.keys()], ['a.js', 'flaky.js', 'b.js']);
    assert.equal(seen.get('https://raw.githubusercontent.com/o/r/HEAD/flaky.js'), 2);
  } finally {
    globalThis.fetch = original;
  }
});

test('fetchFileContents: never has more than 8 raw requests in flight', async () => {
  const original = globalThis.fetch;
  let inFlight = 0; let peak = 0;
  globalThis.fetch = async () => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    inFlight--;
    return { ok: true, status: 200, text: async () => 'x' };
  };
  try {
    await fetchFileContents('o', 'r', Array.from({ length: 30 }, (_, i) => `f${i}.js`));
    assert.ok(peak <= 8 && peak > 1, `peak ${peak}`);
  } finally {
    globalThis.fetch = original;
  }
});
