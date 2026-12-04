/**
 * test/mcp.test.js — Integration tests for mcp/repo-facts/server.js
 *
 * Spawns the MCP server as a child process over stdio, communicates using
 * newline-delimited JSON-RPC (the protocol used by @modelcontextprotocol/sdk),
 * calls both tools on this repository's own src/ folder, and checks real results.
 *
 * Tests do NOT make network calls; they analyse local files only.
 * No new npm packages are needed beyond what is already installed.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SERVER_PATH = join(REPO_ROOT, 'mcp', 'repo-facts', 'server.js');
const SRC_PATH = join(REPO_ROOT, 'src');

// ---------------------------------------------------------------------------
// MCP client helper (newline-delimited JSON-RPC over stdio)
// ---------------------------------------------------------------------------

class McpClient {
  constructor(proc) {
    this._proc = proc;
    this._pending = new Map(); // id → { resolve, reject }
    this._nextId = 10;

    const rl = createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (!line.trim()) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.id != null && this._pending.has(msg.id)) {
        const { resolve, reject } = this._pending.get(msg.id);
        this._pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });

    proc.stderr.on('data', () => {}); // suppress server stderr in test output
  }

  _send(obj) {
    this._proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request(method, params = {}) {
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      this._pending.set(id, { resolve, reject });
      this._send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method, params = {}) {
    this._send({ jsonrpc: '2.0', method, params });
  }

  async initialize() {
    const result = await this.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'mcp-test', version: '0' },
    });
    this.notify('notifications/initialized', {});
    return result;
  }

  async listTools() {
    return this.request('tools/list', {});
  }

  async callTool(name, args) {
    return this.request('tools/call', { name, arguments: args });
  }

  close() {
    this._proc.stdin.end();
    return new Promise((resolve) => this._proc.on('close', resolve));
  }
}

// ---------------------------------------------------------------------------
// Module-level server instance shared across tests
// ---------------------------------------------------------------------------

let client;

before(async () => {
  // Fail fast with a clear message instead of waiting forever for a server that cannot start.
  assert.ok(
    existsSync(join(REPO_ROOT, 'mcp', 'repo-facts', 'node_modules')),
    'The MCP server dependencies are missing. Run: npm ci --prefix mcp/repo-facts'
  );
  const proc = spawn('node', [SERVER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    cwd: REPO_ROOT,
  });
  client = new McpClient(proc);
  await new Promise((r) => setTimeout(r, 300)); // give server time to start
  let timer;
  try {
    await Promise.race([
      client.initialize(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The MCP server did not answer within 10 seconds.')), 10_000); }),
    ]);
  } catch (error) {
    await client.close();
    client = undefined;
    throw error;
  } finally {
    clearTimeout(timer);
  }
});

after(async () => {
  if (client) await client.close();
});

// ---------------------------------------------------------------------------
// tools/list
// ---------------------------------------------------------------------------

test('MCP: tools/list returns get_facts and who_defines', async () => {
  const result = await client.listTools();
  const names = result.tools.map((t) => t.name);
  assert.ok(names.includes('get_facts'), `Expected get_facts, got: ${names}`);
  assert.ok(names.includes('who_defines'), `Expected who_defines, got: ${names}`);
  assert.equal(names.length, 2);
});

test('MCP: get_facts and who_defines have required inputSchema fields', async () => {
  const result = await client.listTools();
  for (const tool of result.tools) {
    assert.ok(tool.inputSchema, `Tool ${tool.name} must have inputSchema`);
    assert.equal(tool.inputSchema.type, 'object');
    assert.ok(Array.isArray(tool.inputSchema.required), `Tool ${tool.name} must have required array`);
    assert.ok(tool.inputSchema.required.includes('path'), `Tool ${tool.name} must require 'path'`);
  }
});

// ---------------------------------------------------------------------------
// get_facts — called on this repository's src/ directory
// ---------------------------------------------------------------------------

test('MCP get_facts: returns summary with positive file and definition counts', async () => {
  const result = await client.callTool('get_facts', { path: SRC_PATH });
  const text = result.content[0].text;
  const json = JSON.parse(text);

  assert.ok(json.summary, 'Response should have a summary object');
  assert.ok(json.summary.fileCount >= 1, `fileCount should be ≥ 1, got ${json.summary.fileCount}`);
  assert.ok(json.summary.definitionCount >= 1, `definitionCount should be ≥ 1, got ${json.summary.definitionCount}`);
  assert.equal(json.summary.errorCount, 0, `errorCount should be 0, got ${json.summary.errorCount}`);
});

test('MCP get_facts: facts object has expected keys', async () => {
  const result = await client.callTool('get_facts', { path: SRC_PATH });
  const json = JSON.parse(result.content[0].text);

  assert.ok(Array.isArray(json.facts.definitions), 'facts.definitions should be an array');
  assert.ok(Array.isArray(json.facts.imports), 'facts.imports should be an array');
  assert.ok(Array.isArray(json.facts.callSites), 'facts.callSites should be an array');
  assert.ok(Array.isArray(json.facts.dynamicCallSites), 'facts.dynamicCallSites should be an array');
  assert.ok(Array.isArray(json.facts.entryPoints), 'facts.entryPoints should be an array');
});

test('MCP get_facts: extractFacts is in definitions', async () => {
  const result = await client.callTool('get_facts', { path: SRC_PATH });
  const json = JSON.parse(result.content[0].text);
  const names = json.facts.definitions.map((d) => d.name);
  assert.ok(names.includes('extractFacts'), `extractFacts should be in definitions; got: ${names.join(', ')}`);
});

test('MCP get_facts: scoreAnswer is in definitions', async () => {
  const result = await client.callTool('get_facts', { path: SRC_PATH });
  const json = JSON.parse(result.content[0].text);
  const names = json.facts.definitions.map((d) => d.name);
  assert.ok(names.includes('scoreAnswer'), `scoreAnswer should be in definitions`);
});

test('MCP get_facts: each definition has name, kind, filePath, line, exported', async () => {
  const result = await client.callTool('get_facts', { path: SRC_PATH });
  const json = JSON.parse(result.content[0].text);
  for (const def of json.facts.definitions.slice(0, 5)) {
    assert.ok(typeof def.name === 'string', `def.name should be string`);
    assert.ok(typeof def.kind === 'string', `def.kind should be string`);
    assert.ok(typeof def.filePath === 'string', `def.filePath should be string`);
    assert.ok(typeof def.line === 'number', `def.line should be number`);
    assert.ok(typeof def.exported === 'boolean', `def.exported should be boolean`);
  }
});

test('MCP get_facts: callSiteCount matches callSites array length', async () => {
  const result = await client.callTool('get_facts', { path: SRC_PATH });
  const json = JSON.parse(result.content[0].text);
  assert.equal(
    json.summary.callSiteCount,
    json.facts.callSites.length,
    'summary.callSiteCount should equal facts.callSites.length'
  );
});

test('MCP get_facts: missing path argument returns isError', async () => {
  const result = await client.callTool('get_facts', {});
  assert.equal(result.isError, true, 'Should return isError:true when path is missing');
  assert.ok(result.content[0].text.startsWith('Error:'));
});

test('MCP get_facts: non-existent path returns isError', async () => {
  const result = await client.callTool('get_facts', { path: '/nonexistent/path/xyz' });
  assert.equal(result.isError, true, 'Non-existent path should return isError:true');
});

// ---------------------------------------------------------------------------
// who_defines — called on this repository's src/ directory
// ---------------------------------------------------------------------------

test('MCP who_defines: finds extractFacts in src/facts.js', async () => {
  const result = await client.callTool('who_defines', { path: SRC_PATH, symbol: 'extractFacts' });
  const json = JSON.parse(result.content[0].text);

  assert.equal(json.symbol, 'extractFacts');
  assert.ok(Array.isArray(json.matches), 'matches should be an array');
  assert.ok(json.matches.length >= 1, 'Should find at least one definition of extractFacts');
  const filePaths = json.matches.map((m) => m.filePath);
  assert.ok(
    filePaths.some((p) => p.includes('facts.js')),
    `extractFacts should be defined in facts.js, got: ${filePaths.join(', ')}`
  );
});

test('MCP who_defines: finds scoreAnswer in src/score.js', async () => {
  const result = await client.callTool('who_defines', { path: SRC_PATH, symbol: 'scoreAnswer' });
  const json = JSON.parse(result.content[0].text);
  const filePaths = json.matches.map((m) => m.filePath);
  assert.ok(
    filePaths.some((p) => p.includes('score.js')),
    `scoreAnswer should be in score.js, got: ${filePaths.join(', ')}`
  );
});

test('MCP who_defines: returns empty matches for unknown symbol', async () => {
  const result = await client.callTool('who_defines', { path: SRC_PATH, symbol: '__nonexistent_xyz__' });
  const json = JSON.parse(result.content[0].text);
  assert.equal(json.matches.length, 0, 'Unknown symbol should return empty matches');
});

test('MCP who_defines: each match has filePath, kind, line, exported', async () => {
  const result = await client.callTool('who_defines', { path: SRC_PATH, symbol: 'generateQuestions' });
  const json = JSON.parse(result.content[0].text);
  assert.ok(json.matches.length >= 1, 'Should find generateQuestions');
  const m = json.matches[0];
  assert.ok(typeof m.filePath === 'string');
  assert.ok(typeof m.kind === 'string');
  assert.ok(typeof m.line === 'number');
  assert.ok(typeof m.exported === 'boolean');
});

test('MCP who_defines: missing symbol argument returns isError', async () => {
  const result = await client.callTool('who_defines', { path: SRC_PATH });
  assert.equal(result.isError, true, 'Should return isError:true when symbol is missing');
});
