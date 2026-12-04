/**
 * mcp/repo-facts/server.js
 *
 * Doppelgänger repo-facts MCP server.
 *
 * Exposes two tools over stdio:
 *   get_facts(path)           — analyses all JS/TS files under a local directory
 *                               and returns merged facts as JSON.
 *   who_defines(path, symbol) — returns the files that define a given symbol.
 *
 * Run:  node mcp/repo-facts/server.js
 *
 * This file must NOT import anything from the browser bundle entry point (src/main.js,
 * src/ui.js, etc.).  It only imports the pure analysis modules.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

// Resolve the src/ directory relative to THIS file (mcp/repo-facts/server.js)
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const SRC_DIR = resolve(__dirname, '..', '..', 'src');

// Dynamic import of extractFacts so this server can be tested without the browser bundle
const { extractFacts } = await import(join(SRC_DIR, 'facts.js'));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const JS_TS_EXTS = new Set(['.js', '.ts', '.jsx', '.tsx', '.mjs', '.cjs']);

/**
 * Recursively collect all JS/TS file paths under a directory.
 * @param {string} dir  Absolute path
 * @returns {Promise<string[]>}
 */
async function collectJsTs(dir) {
  const files = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return; // inaccessible directory — skip
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        // Skip common non-source directories
        if (['node_modules', '.git', 'dist', 'build', '.cache'].includes(entry.name)) continue;
        await walk(full);
      } else if (JS_TS_EXTS.has(extname(entry.name).toLowerCase())) {
        files.push(full);
      }
    }
  }
  await walk(dir);
  return files.sort();
}

/**
 * Merge an array of per-file facts objects into one combined object.
 * @param {object[]} allFacts
 * @returns {object}
 */
function mergeFacts(allFacts) {
  const merged = {
    definitions: [],
    imports: [],
    callSites: [],
    dynamicCallSites: [],
    entryPoints: [],
    errors: [],
  };
  for (const f of allFacts) {
    merged.definitions.push(...(f.definitions ?? []));
    merged.imports.push(...(f.imports ?? []));
    merged.callSites.push(...(f.callSites ?? []));
    merged.dynamicCallSites.push(...(f.dynamicCallSites ?? []));
    merged.entryPoints.push(...(f.entryPoints ?? []));
  }
  merged.entryPoints = [...new Set(merged.entryPoints)];
  return merged;
}

/**
 * Run extractFacts on all JS/TS files under a path and return merged facts.
 * @param {string} targetPath  Absolute or relative path to analyse
 * @returns {Promise<{ facts: object, fileCount: number, errorCount: number }>}
 */
async function analyseDirectory(targetPath) {
  const absPath = resolve(targetPath);

  // Decide if path is a file or directory
  let isFile = false;
  try {
    const s = await stat(absPath);
    isFile = s.isFile();
  } catch (err) {
    throw new Error(`Cannot access path: ${absPath} — ${err.message}`);
  }

  const files = isFile ? [absPath] : await collectJsTs(absPath);
  const allFacts = [];
  const errors = [];

  for (const filePath of files) {
    try {
      const text = await readFile(filePath, 'utf8');
      const facts = extractFacts(text, filePath);
      allFacts.push(facts);
    } catch (err) {
      errors.push({ filePath, error: err.message });
    }
  }

  const merged = mergeFacts(allFacts);
  merged.errors = errors;
  return { facts: merged, fileCount: files.length, errorCount: errors.length };
}

// ---------------------------------------------------------------------------
// MCP Server
// ---------------------------------------------------------------------------

const server = new Server(
  { name: 'repo-facts', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

// List tools
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'get_facts',
      description:
        'Analyse all JS and TS files under a local directory (or a single file) using ' +
        'the Doppelgänger static analyser and return the merged facts object as JSON. ' +
        'Facts include definitions, imports, call sites, dynamic call sites, and entry points.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Absolute or relative path to the directory or file to analyse.',
          },
        },
        required: ['path'],
      },
    },
    {
      name: 'who_defines',
      description:
        'Return the list of files (within a local directory) that define a given symbol name.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Absolute or relative path to the directory to search.',
          },
          symbol: {
            type: 'string',
            description: 'The symbol name (function, class, or const) to look up.',
          },
        },
        required: ['path', 'symbol'],
      },
    },
  ],
}));

// Handle tool calls
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'get_facts') {
    const { path: targetPath } = args;
    if (!targetPath || typeof targetPath !== 'string') {
      return {
        content: [{ type: 'text', text: 'Error: path argument is required.' }],
        isError: true,
      };
    }
    try {
      const { facts, fileCount, errorCount } = await analyseDirectory(targetPath);
      const summary = {
        fileCount,
        errorCount,
        definitionCount: facts.definitions.length,
        importCount: facts.imports.length,
        callSiteCount: facts.callSites.length,
      };
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ summary, facts }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${err.message}` }],
        isError: true,
      };
    }
  }

  if (name === 'who_defines') {
    const { path: targetPath, symbol } = args;
    if (!targetPath || !symbol) {
      return {
        content: [{ type: 'text', text: 'Error: path and symbol arguments are required.' }],
        isError: true,
      };
    }
    try {
      const { facts } = await analyseDirectory(targetPath);
      const matches = facts.definitions
        .filter((d) => d.name === symbol)
        .map((d) => ({ filePath: d.filePath, kind: d.kind, line: d.line, exported: d.exported }));
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({ symbol, matches }, null, 2),
          },
        ],
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `Error: ${err.message}` }],
        isError: true,
      };
    }
  }

  return {
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    isError: true,
  };
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

const transport = new StdioServerTransport();
await server.connect(transport);
// Server is now listening on stdin/stdout — do not write to stdout directly
