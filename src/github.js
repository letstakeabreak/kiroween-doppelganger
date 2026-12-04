/**
 * github.js — GitHub API and raw file fetching.
 *
 * Owns all network I/O for GitHub. Other modules receive data from it.
 * Limits: 150 JS/TS files, 1.5 MB cumulative content.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const FILE_LIMIT = 150;
const BYTE_LIMIT = 1_536_000; // 1.5 MB

const JS_TS_EXTENSIONS = new Set(['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs']);

// ---------------------------------------------------------------------------
// Error types
// ---------------------------------------------------------------------------

export class RepoUrlError extends Error {
  /** @param {string} url */
  constructor(url) {
    super(
      `Invalid GitHub repository URL: "${url}". Expected format: https://github.com/{owner}/{repo}`
    );
    this.name = 'RepoUrlError';
    this.url = url;
  }
}

export class RateLimitError extends Error {
  /** @param {number} status */
  constructor(status) {
    super(
      `GitHub rate limit hit (HTTP ${status}). Add a GITHUB_TOKEN environment variable to increase limits.`
    );
    this.name = 'RateLimitError';
    this.status = status;
  }
}

export class GitHubFetchError extends Error {
  /**
   * @param {number} status
   * @param {string} url
   */
  constructor(status, url) {
    super(`GitHub returned HTTP ${status} for ${url}`);
    this.name = 'GitHubFetchError';
    this.status = status;
    this.url = url;
  }
}

const FETCH_TIMEOUT_MS = 9000;

/** fetch with a hard timeout; a stalled GitHub request becomes a GitHubFetchError (status 0). */
async function timedFetch(url, options) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      const timeout = new GitHubFetchError(0, url);
      timeout.message = `GitHub did not answer within ${FETCH_TIMEOUT_MS / 1000} seconds for ${url}`;
      throw timeout;
    }
    throw error;
  }
}

// ---------------------------------------------------------------------------
// URL parsing
// ---------------------------------------------------------------------------

/**
 * Parses a GitHub repository URL into owner and repo.
 *
 * Accepts:
 *   https://github.com/{owner}/{repo}
 *   https://github.com/{owner}/{repo}/
 *   https://github.com/{owner}/{repo}.git
 *
 * @param {string} url
 * @returns {{ owner: string, repo: string }}
 * @throws {RepoUrlError} When the URL does not match the expected pattern.
 */
export function parseRepoUrl(url) {
  if (typeof url !== 'string') throw new RepoUrlError(String(url));

  const match = url
    .trim()
    .replace(/\/$/, '')   // strip trailing slash first
    .replace(/\.git$/, '') // then strip .git suffix
    .match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)$/);

  if (!match) throw new RepoUrlError(url);

  return { owner: match[1], repo: match[2] };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Returns the GitHub authorization header when GITHUB_TOKEN is set.
 * @returns {Record<string, string>}
 */
function authHeaders() {
  const token =
    typeof process !== 'undefined' && process.env && process.env.GITHUB_TOKEN
      ? process.env.GITHUB_TOKEN
      : null;
  return token ? { Authorization: `token ${token}` } : {};
}

/**
 * Returns the file extension (including the dot) for a path.
 * @param {string} path
 * @returns {string}
 */
function ext(path) {
  const dot = path.lastIndexOf('.');
  return dot >= 0 ? path.slice(dot).toLowerCase() : '';
}

/**
 * Throws the appropriate error for a non-2xx GitHub API response.
 * @param {Response} response
 * @param {string} url
 */
function throwForStatus(response, url) {
  if (response.ok) return;
  if (response.status === 403 || response.status === 429) {
    throw new RateLimitError(response.status);
  }
  throw new GitHubFetchError(response.status, url);
}

// ---------------------------------------------------------------------------
// fetchRepoTree
// ---------------------------------------------------------------------------

/**
 * Fetches the recursive file tree for a public GitHub repository.
 *
 * Filters the tree to blobs. JS/TS files are capped at FILE_LIMIT.
 *
 * @param {string} repoUrl  Public GitHub URL, e.g. https://github.com/owner/repo
 * @returns {Promise<{ owner: string, repo: string, tree: object[], truncated: boolean }>}
 * @throws {RepoUrlError} For invalid URLs (synchronous check before any fetch).
 * @throws {RateLimitError} On HTTP 403/429.
 * @throws {GitHubFetchError} On other non-2xx responses.
 */
export async function fetchRepoTree(repoUrl) {
  const { owner, repo } = parseRepoUrl(repoUrl); // throws synchronously if invalid

  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/HEAD?recursive=1`;
  const response = await timedFetch(apiUrl, {
    headers: {
      Accept: 'application/vnd.github+json',
      ...authHeaders(),
    },
  });
  throwForStatus(response, apiUrl);

  const data = await response.json();
  const allBlobs = (data.tree || []).filter((entry) => entry.type === 'blob');

  // Separate JS/TS files from the rest
  const jstsBlobs = allBlobs.filter((entry) => JS_TS_EXTENSIONS.has(ext(entry.path)));
  const otherBlobs = allBlobs.filter((entry) => !JS_TS_EXTENSIONS.has(ext(entry.path)));

  let truncated = Boolean(data.truncated); // GitHub can truncate very large trees itself
  let selectedJsts = jstsBlobs;

  if (jstsBlobs.length > FILE_LIMIT) {
    selectedJsts = jstsBlobs.slice(0, FILE_LIMIT);
    truncated = true;
  }

  return {
    owner,
    repo,
    tree: [...selectedJsts, ...otherBlobs],
    truncated,
  };
}

// ---------------------------------------------------------------------------
// fetchFileContents
// ---------------------------------------------------------------------------

/**
 * Fetches the raw text content of a list of files from raw.githubusercontent.com.
 *
 * Files are fetched sequentially. Fetching stops when cumulative byte count
 * would exceed BYTE_LIMIT; the remaining files are skipped and truncated is set.
 *
 * @param {string} owner
 * @param {string} repo
 * @param {string[]} paths  File paths relative to repo root
 * @returns {Promise<{ files: Map<string, string>, truncated: boolean }>}
 * @throws {RateLimitError} On HTTP 403/429.
 * @throws {GitHubFetchError} On other non-2xx responses.
 */
const FILE_FETCH_CONCURRENCY = 8;

/** One raw file, retried once when GitHub does not answer in time or the connection drops. */
async function fetchRawFile(owner, repo, path) {
  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${path}`;
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await timedFetch(rawUrl, { headers: { ...authHeaders() } });
      throwForStatus(response, rawUrl);
      return await response.text();
    } catch (error) {
      const transient = (error instanceof GitHubFetchError && error.status === 0) || error instanceof TypeError;
      if (!transient || attempt >= 1) throw error;
    }
  }
}

export async function fetchFileContents(owner, repo, paths) {
  const files = new Map();
  let cumulativeBytes = 0;
  let truncated = false;

  for (let start = 0; start < paths.length && !truncated; start += FILE_FETCH_CONCURRENCY) {
    const chunk = paths.slice(start, start + FILE_FETCH_CONCURRENCY);
    const texts = await Promise.all(chunk.map((path) => fetchRawFile(owner, repo, path)));
    for (const [index, text] of texts.entries()) {
      const byteCount = new TextEncoder().encode(text).length;
      if (cumulativeBytes + byteCount > BYTE_LIMIT) {
        truncated = true;
        break;
      }
      files.set(chunk[index], text);
      cumulativeBytes += byteCount;
    }
  }

  return { files, truncated };
}
