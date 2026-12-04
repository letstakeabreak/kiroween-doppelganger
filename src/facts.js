/**
 * facts.js — Static analysis of JS/TS source files.
 *
 * Uses a hand-written line-by-line regex tokenizer (no external parser).
 * Pure module: no side effects, no I/O.
 */

// ---------------------------------------------------------------------------
// Error type
// ---------------------------------------------------------------------------

export class FactsParseError extends Error {
  /**
   * @param {string} message
   * @param {string} filePath
   */
  constructor(message, filePath) {
    super(message);
    this.name = 'FactsParseError';
    this.filePath = filePath;
  }
}

// ---------------------------------------------------------------------------
// Helpers — strip comments and string literals to avoid false matches
// ---------------------------------------------------------------------------

/**
 * Strips block comments, line comments, template literals, string literals,
 * and regex literals from source text, replacing them with whitespace of the
 * same character count to preserve original line numbers.
 *
 * Regex literals are detected by context: a `/` that follows one of the
 * tokens that can only precede a regex (not a division operator) is treated
 * as the start of a regex literal.  This handles the common case reliably
 * for JS and TS, including regexes containing `"`, `'`, `` ` ``, or `{`/`}`
 * that would otherwise confuse the string/template strippers.
 *
 * @param {string} src
 * @returns {string}
 */
function stripNoise(src) {
  const out = [];
  let i = 0;
  const len = src.length;

  // Track the last non-whitespace, non-comment token emitted so we can decide
  // whether `/` is a regex start or a division operator.
  // A `/` after any of these characters/keywords begins a regex.
  // After `)`, `]`, identifier, or number it is division.
  let lastToken = ';'; // treat start-of-file as "after statement end"

  /**
   * Returns true when the character `c` at position `j` can follow a regex.
   * We use the last emitted meaningful character stored in `lastToken`.
   */
  function isRegexStart() {
    // After these single characters a / must be a regex
    if ('=([{,;!&|?:~^%<>'.includes(lastToken)) return true;
    // After + or - only if doubled (+=, ++ etc.) — treat conservatively as regex-eligible
    if (lastToken === '+' || lastToken === '-') return true;
    // After a word character: could be a keyword like return/typeof/instanceof/in/of/new
    // We track if the last "token" was one of these keywords via a small state string
    if (lastToken === 'keyword') return true;
    return false;
  }

  // Keywords after which / starts a regex
  const REGEX_KEYWORDS = new Set([
    'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete',
    'throw', 'void', 'case', 'yield', 'await',
  ]);

  while (i < len) {
    const ch = src[i];

    // Block comment: /* ... */
    if (ch === '/' && src[i + 1] === '*') {
      out.push(' ');
      out.push(' ');
      i += 2;
      while (i < len) {
        if (src[i] === '*' && src[i + 1] === '/') {
          out.push(' ');
          out.push(' ');
          i += 2;
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      // comments don't update lastToken
      continue;
    }

    // Line comment: // ...
    if (ch === '/' && src[i + 1] === '/') {
      out.push(' ');
      out.push(' ');
      i += 2;
      while (i < len && src[i] !== '\n') {
        out.push(' ');
        i++;
      }
      continue;
    }

    // Regex literal: /.../ — only when preceded by a regex-eligible context
    if (ch === '/' && isRegexStart()) {
      out.push(' ');
      i++;
      let inCharClass = false;
      while (i < len) {
        const rc = src[i];
        if (rc === '\\') {
          // escape sequence inside regex
          out.push(' ');
          out.push(' ');
          i += 2;
          continue;
        }
        if (rc === '[') { inCharClass = true; out.push(' '); i++; continue; }
        if (rc === ']') { inCharClass = false; out.push(' '); i++; continue; }
        if (rc === '/' && !inCharClass) {
          // End of regex; also consume flags (g, i, m, s, u, y, d)
          out.push(' ');
          i++;
          while (i < len && /[gimsuyд]/.test(src[i])) {
            out.push(' ');
            i++;
          }
          break;
        }
        if (rc === '\n') {
          // Unterminated regex literal (rare/invalid) — stop, emit newline
          out.push('\n');
          i++;
          break;
        }
        out.push(' ');
        i++;
      }
      lastToken = ')'; // regex behaves like a value (can be followed by . or /)
      continue;
    }

    // Template literal: ` ... ` (no nested ${} tracking — we blank the whole thing)
    if (ch === '`') {
      out.push(' ');
      i++;
      while (i < len) {
        if (src[i] === '\\') {
          out.push(' ');
          out.push(' ');
          i += 2;
          continue;
        }
        if (src[i] === '`') {
          out.push(' ');
          i++;
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      lastToken = ')';
      continue;
    }

    // Double-quoted string: " ... "
    if (ch === '"') {
      out.push(' ');
      i++;
      while (i < len) {
        if (src[i] === '\\') {
          out.push(' ');
          out.push(' ');
          i += 2;
          continue;
        }
        if (src[i] === '"') {
          out.push(' ');
          i++;
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      lastToken = ')';
      continue;
    }

    // Single-quoted string: ' ... '
    if (ch === "'") {
      out.push(' ');
      i++;
      while (i < len) {
        if (src[i] === '\\') {
          out.push(' ');
          out.push(' ');
          i += 2;
          continue;
        }
        if (src[i] === "'") {
          out.push(' ');
          i++;
          break;
        }
        out.push(src[i] === '\n' ? '\n' : ' ');
        i++;
      }
      lastToken = ')';
      continue;
    }

    // Track last meaningful token for regex-context detection.
    // For alphabetic runs, check if they form a regex-eligible keyword.
    if (/[A-Za-z_$]/.test(ch)) {
      // Collect the whole identifier/keyword
      let word = '';
      const wordStart = i;
      while (i < len && /[\w$]/.test(src[i])) {
        word += src[i];
        out.push(src[i]);
        i++;
      }
      lastToken = REGEX_KEYWORDS.has(word) ? 'keyword' : 'ident';
      continue;
    }

    // Emit the character and update lastToken for punctuation
    out.push(ch);
    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      lastToken = ch;
    }
    i++;
  }
  return out.join('');
}

// ---------------------------------------------------------------------------
// Validation — rough sanity check that input is at least syntactically JS-ish
// ---------------------------------------------------------------------------

function validateSource(src, filePath) {
  // Reject binary content (null bytes)
  if (src.includes('\0')) {
    throw new FactsParseError('Source contains null bytes; not valid JS/TS', filePath);
  }

  const stripped = stripNoise(src);

  // Count braces and parens in the stripped source.
  // We do NOT throw on intermediate negative values because TypeScript
  // constructs like `catch {}`, type aliases `type T = { ... }`, and
  // generic expressions can appear in any order.
  // We only throw when the FINAL count is unbalanced, which reliably
  // indicates that string/comment stripping consumed a real delimiter —
  // i.e. the input is not valid JS/TS at all.
  let braces = 0;
  let parens = 0;
  for (const ch of stripped) {
    if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '(') parens++;
    else if (ch === ')') parens--;
  }
  if (braces !== 0 || parens !== 0) {
    throw new FactsParseError('Unbalanced braces/parentheses; not valid JS/TS', filePath);
  }
}

// ---------------------------------------------------------------------------
// Multi-line import joining
// ---------------------------------------------------------------------------

/**
 * Joins raw source lines so that multi-line import statements become single
 * logical lines, returning an array of `{ text, lineNo }` where `lineNo` is
 * the 1-based line number of the first physical line of the logical line.
 *
 * We only join when the logical line starts with `import` and has not yet
 * seen a `from '...'` / `from "..."` clause.
 *
 * All other lines are emitted unchanged (1-to-1 with physical lines).
 *
 * @param {string[]} rawLines
 * @returns {{ text: string, lineNo: number }[]}
 */
function joinImportLines(rawLines) {
  const result = [];
  let i = 0;
  // Matches a completed import statement: has 'from' followed by a quoted string
  const RE_IMPORT_COMPLETE = /\bfrom\s+['"][^'"]*['"]/;

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    // Start of an import statement?
    if (/^import\b/.test(trimmed)) {
      const startLine = i + 1; // 1-based
      let accumulated = trimmed;
      // Keep joining until we see the 'from "..."' part
      while (!RE_IMPORT_COMPLETE.test(accumulated) && i + 1 < rawLines.length) {
        i++;
        accumulated += ' ' + rawLines[i].trim();
      }
      result.push({ text: accumulated, lineNo: startLine });
      i++;
      continue;
    }

    result.push({ text: line, lineNo: i + 1 });
    i++;
  }
  return result;
}

// ---------------------------------------------------------------------------
// Regex patterns
// ---------------------------------------------------------------------------

// Applied to stripped lines (string contents blanked out)
const RE_FUNCTION_DECL = /^(?:(export)\s+)?(?:(default)\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/;
const RE_CLASS_DECL    = /^(?:(export)\s+)?(?:(default)\s+)?class\s+([A-Za-z_$][\w$]*)[\s{(]/;
const RE_CONST_EXPORT  = /^(export)\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/;
const RE_CONST_DECL    = /^(const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/;

// Applied to raw lines (preserves string contents for import paths)
const RE_IMPORT        = /^import\s+(.+?)\s+from\s+['"]([^'"]+)['"]/;
const RE_REQUIRE       = /(?:const|let|var)\s*\{([^}]+)\}\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/;
const RE_REQUIRE_DEFAULT = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*['"]([^'"]+)['"]\s*\)/;

// Dynamic call detection (applied to stripped lines)
const RE_DYNAMIC_EVAL     = /\beval\s*\(/;
const RE_DYNAMIC_FUNCTION = /\bnew\s+Function\s*\(/;
const RE_DYNAMIC_COMPUTED = /[A-Za-z_$][\w$]*\[.+?\]\s*\(/;

// Initializer patterns that qualify a module-level const/let/var as a "definition"
// (function expression, arrow function, or class expression)
const RE_FUNC_INIT   = /=\s*(?:async\s+)?function\b/;
const RE_ARROW_INIT  = /=\s*(?:async\s*)?\(/;
const RE_ARROW_INIT2 = /=\s*(?:async\s+)?[A-Za-z_$][\w$]*\s*=>/; // single-param arrow
const RE_CLASS_INIT  = /=\s*class\b/;

// JS/TS keywords to skip in call-site scanning
const KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue',
  'return', 'throw', 'try', 'catch', 'finally', 'new', 'delete', 'typeof',
  'instanceof', 'void', 'in', 'of', 'import', 'export', 'default', 'class',
  'extends', 'super', 'this', 'let', 'const', 'var', 'function', 'async',
  'await', 'yield', 'from', 'as', 'static', 'get', 'set', 'with', 'debugger',
  'require', 'module', 'exports', 'undefined', 'null', 'true', 'false',
]);

// ---------------------------------------------------------------------------
// extractFacts — main public API
// ---------------------------------------------------------------------------

/**
 * Extracts static facts from a JS or TS source string.
 *
 * Only module-level declarations are recorded in `definitions`:
 *   - function declarations at the top level
 *   - class declarations at the top level
 *   - const/let/var whose initializer is a function expression, arrow function,
 *     or class expression (at the top level)
 *   - exported versions of any of the above
 *
 * Variables inside function bodies are NOT included in `definitions`.
 *
 * Multi-line import statements (where the named bindings and/or the `from`
 * clause span multiple physical lines) are joined before parsing.
 *
 * @param {string} sourceText  Raw source code
 * @param {string} filePath    Path used for fact attribution and error reporting
 * @returns {{ definitions: object[], imports: object[], callSites: object[], dynamicCallSites: object[], entryPoints: string[] }}
 * @throws {FactsParseError} When the source is not valid JS/TS
 */
export function extractFacts(sourceText, filePath) {
  validateSource(sourceText, filePath);

  const definitions = [];
  const imports = [];
  const callSites = [];
  const dynamicCallSites = [];

  const rawLines = sourceText.split('\n');

  // Pre-pass: join multi-line import statements into logical lines.
  // Each entry carries the original starting lineNo for accurate reporting.
  const logicalLines = joinImportLines(rawLines);

  // Build stripped version of the full source for brace-depth tracking and
  // call-site scanning.
  const stripped = stripNoise(sourceText);
  const strippedLines = stripped.split('\n');

  // Brace depth — tracked via the stripped source so strings/comments don't confuse it.
  // We update it LINE-BY-LINE (physical lines) so it stays in sync with strippedLines.
  let braceDepth = 0;

  // Function-context stack for callerFunction attribution.
  // Each entry: { name: string, depth: number } where depth is braceDepth at
  // the opening { of the function body.
  const funcDepthStack = [];

  // We iterate logical lines for import/definition/callsite extraction,
  // but brace-depth must still follow physical lines.
  // Strategy: build a map from physical line index → braceDepth BEFORE that line.
  const depthBefore = new Int32Array(rawLines.length + 1); // depthBefore[i] = depth before line i
  {
    let d = 0;
    for (let i = 0; i < strippedLines.length; i++) {
      depthBefore[i] = d;
      for (const ch of strippedLines[i]) {
        if (ch === '{') d++;
        else if (ch === '}') d--;
      }
    }
    depthBefore[strippedLines.length] = d;
  }

  // Rebuild funcDepthStack incrementally as we process physical lines.
  // For definition/callsite work we use logical lines but reference depthBefore.

  // For callsite callerFunction attribution we need to know the enclosing
  // function at each physical line.  Build that array in one pass.
  //
  // Key insight: when a function is declared and its body opens on the SAME
  // physical line (e.g. `function outer() { inner(); }`), calls on that line
  // inside the body should be attributed to `outer`.  We handle this by
  // pushing the function onto the stack before recording callerFuncAt[i].
  const callerFuncAt = new Array(rawLines.length).fill(null);
  {
    const stack = []; // { name, depth }
    let d = 0;
    for (let i = 0; i < strippedLines.length; i++) {
      // Pop functions that have been fully closed before this line starts
      while (stack.length > 0 && d <= stack[stack.length - 1].depth) {
        stack.pop();
      }

      // Check if this line declares a function
      const sline = strippedLines[i].trim();
      const mF = RE_FUNCTION_DECL.exec(sline);
      if (mF) {
        // Push immediately so same-line body calls are attributed to this function.
        // depth d is the depth *before* this line's braces; the body opens at d+something,
        // but we just track d (the pre-line depth) as the marker for when to pop.
        stack.push({ name: mF[3], depth: d });
      }

      // Record the enclosing function for call sites on this line
      callerFuncAt[i] = stack.length > 0 ? stack[stack.length - 1].name : null;

      // Advance d through this line's braces
      for (const ch of strippedLines[i]) {
        if (ch === '{') d++;
        else if (ch === '}') d--;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Process logical lines for imports, definitions, and call sites.
  // -------------------------------------------------------------------------
  for (const { text: rawText, lineNo } of logicalLines) {
    const physLineIdx = lineNo - 1; // 0-based index into rawLines / strippedLines

    // depth at the START of this logical line (before any braces on it)
    const depth = depthBefore[physLineIdx] ?? 0;

    // Stripped version of this line's first physical line for call-site scanning
    // (we use physical stripped lines; logical join is only needed for imports)
    const strippedLine = physLineIdx < strippedLines.length
      ? strippedLines[physLineIdx].trim()
      : '';

    // -------------------------------------------------------------------------
    // Imports — applied to the JOINED raw logical line so multi-line imports work
    // -------------------------------------------------------------------------
    const rawTrimmed = rawText.trim();

    const mImport = RE_IMPORT.exec(rawTrimmed);
    if (mImport) {
      const importClause = mImport[1];
      const fromModule = mImport[2];
      const importedNames = parseImportClause(importClause);
      imports.push({ filePath, fromModule, importedNames });
    }

    const mReq = RE_REQUIRE.exec(rawTrimmed);
    if (mReq) {
      const names = mReq[1]
        .split(',')
        .map((n) => n.trim().split(/\s+as\s+/)[0].trim())
        .filter(Boolean);
      imports.push({ filePath, fromModule: mReq[2], importedNames: names });
    } else {
      const mReqDef = RE_REQUIRE_DEFAULT.exec(rawTrimmed);
      if (mReqDef) {
        imports.push({ filePath, fromModule: mReqDef[2], importedNames: [mReqDef[1]] });
      }
    }

    // -------------------------------------------------------------------------
    // Definitions — only at module level (depth === 0)
    // -------------------------------------------------------------------------
    if (depth === 0) {
      // function declaration (export function foo / function foo / async function foo)
      const mFunc = RE_FUNCTION_DECL.exec(strippedLine);
      if (mFunc) {
        const exported = mFunc[1] === 'export';
        const name = mFunc[3];
        definitions.push({ name, kind: 'function', filePath, line: lineNo, exported });
      }

      // class declaration (export class Foo / class Foo)
      const mClass = RE_CLASS_DECL.exec(strippedLine);
      if (mClass && !mFunc) {
        const exported = mClass[1] === 'export';
        const name = mClass[3];
        definitions.push({ name, kind: 'class', filePath, line: lineNo, exported });
      }

      // exported const/let/var — always record when exported
      const mConstExport = RE_CONST_EXPORT.exec(strippedLine);
      if (mConstExport && !mFunc && !mClass) {
        const kind = mConstExport[2];
        const name = mConstExport[3];
        definitions.push({ name, kind, filePath, line: lineNo, exported: true });
      } else if (!mFunc && !mClass) {
        // Non-exported const/let/var — only record when initializer is a
        // function expression, arrow function, or class expression (R33).
        const mConst = RE_CONST_DECL.exec(strippedLine);
        if (mConst) {
          const kind = mConst[1];
          const name = mConst[2];
          // Check initializer type using the raw line (not stripped) to get RHS
          const rawRhs = rawTrimmed.slice(rawTrimmed.indexOf('='));
          const isFuncInit =
            RE_FUNC_INIT.test(rawRhs) ||
            RE_ARROW_INIT.test(rawRhs) ||
            RE_ARROW_INIT2.test(rawRhs) ||
            RE_CLASS_INIT.test(rawRhs);
          if (isFuncInit) {
            definitions.push({ name, kind, filePath, line: lineNo, exported: false });
          }
        }
      }
    }

    // -------------------------------------------------------------------------
    // Dynamic call sites
    // -------------------------------------------------------------------------
    if (
      RE_DYNAMIC_EVAL.test(strippedLine) ||
      RE_DYNAMIC_FUNCTION.test(strippedLine) ||
      RE_DYNAMIC_COMPUTED.test(strippedLine)
    ) {
      dynamicCallSites.push({ filePath, line: lineNo });
    } else {
      // Static call sites — scan on the stripped physical line
      const callRe = /\b([A-Za-z_$][\w$]*)\s*\(/g;
      let m;
      while ((m = callRe.exec(strippedLine)) !== null) {
        const callee = m[1];
        if (KEYWORDS.has(callee)) continue;
        // Skip the function name being declared on this line
        const mFuncHere = RE_FUNCTION_DECL.exec(strippedLine);
        if (mFuncHere && mFuncHere[3] === callee) continue;
        callSites.push({
          callerFile: filePath,
          callerFunction: callerFuncAt[physLineIdx] ?? null,
          callee,
          line: lineNo,
        });
      }
    }
  }

  return {
    definitions,
    imports,
    callSites,
    dynamicCallSites,
    entryPoints: [],
  };
}

// ---------------------------------------------------------------------------
// parseImportClause
// ---------------------------------------------------------------------------

/**
 * Parse an import clause like `{ a, b as c }` or `DefaultName` or `* as ns`
 * into an array of imported names.
 *
 * TypeScript `type` and `typeof` modifiers on individual bindings are stripped:
 *   `{ type Foo, typeof Bar }` → `['Foo', 'Bar']`
 *   `import type { Foo }` (whole-clause type import) → `['Foo']`
 *
 * @param {string} clause
 * @returns {string[]}
 */
function parseImportClause(clause) {
  clause = clause.trim();

  // Strip a leading 'type' keyword that applies to the whole clause
  // e.g. "type { Foo, Bar }" or "type DefaultName"
  clause = clause.replace(/^type\s+/, '');

  // Named imports: { a, b as c, type Foo, typeof Bar }
  const namedMatch = /\{([^}]+)\}/.exec(clause);
  if (namedMatch) {
    return namedMatch[1]
      .split(',')
      .map((s) => {
        // Strip leading 'type' or 'typeof' modifier on individual bindings
        s = s.trim().replace(/^(?:type|typeof)\s+/, '');
        // Take the left side of "as" aliases
        return s.split(/\s+as\s+/)[0].trim();
      })
      .filter(Boolean);
  }

  // Namespace import: * as ns
  const nsMatch = /\*\s+as\s+(\w+)/.exec(clause);
  if (nsMatch) return [nsMatch[1]];

  // Default import (plain identifier), possibly with type stripped already
  const defaultMatch = /^([A-Za-z_$][\w$]*)$/.exec(clause);
  if (defaultMatch) return [defaultMatch[1]];

  return [];
}

// ---------------------------------------------------------------------------
// extractEntryPoints — reads package.json fields
// ---------------------------------------------------------------------------

/**
 * Extracts entry-point paths from a parsed package.json object.
 *
 * @param {object} packageJson  Parsed package.json (plain object)
 * @returns {string[]}
 */
export function extractEntryPoints(packageJson) {
  const paths = [];
  if (!packageJson || typeof packageJson !== 'object') return paths;

  if (typeof packageJson.main === 'string') paths.push(packageJson.main);
  if (typeof packageJson.module === 'string') paths.push(packageJson.module);

  const exp = packageJson.exports;
  if (exp) {
    if (typeof exp === 'string') {
      paths.push(exp);
    } else if (typeof exp === 'object') {
      collectExportPaths(exp, paths);
    }
  }

  const bin = packageJson.bin;
  if (bin) {
    if (typeof bin === 'string') {
      paths.push(bin);
    } else if (typeof bin === 'object') {
      for (const v of Object.values(bin)) {
        if (typeof v === 'string') paths.push(v);
      }
    }
  }

  return [...new Set(paths)];
}

function collectExportPaths(obj, acc) {
  for (const v of Object.values(obj)) {
    if (typeof v === 'string') acc.push(v);
    else if (v && typeof v === 'object') collectExportPaths(v, acc);
  }
}
