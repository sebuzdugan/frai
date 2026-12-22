import {
  DEFAULT_AI_BASE_URL_ENV,
  DEFAULT_AI_ENDPOINTS,
  DEFAULT_AI_FUNCTIONS,
  DEFAULT_AI_LIBRARIES,
  DEFAULT_MODEL_CALLS
} from './constants.js';

const uniqPush = (store, key, value) => {
  const list = store[key] || (store[key] = []);
  if (!list.includes(value)) {
    list.push(value);
  }
};

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const createLibraryDetector = (libraries = DEFAULT_AI_LIBRARIES) => ({
  id: 'libraries',
  analyze({ content, filePath, result }) {
    for (const library of libraries) {
      const lib = escape(library);
      // JS/TS: the module path is always quoted: import x from 'openai', require("openai"),
      // import('openai'). An unquoted name ("import Anthropic from …", "import groq from './groq.png'")
      // is a variable, not the package.
      const js = new RegExp(`(?:\\bfrom|\\bimport|\\brequire\\s*\\(|\\bimport\\s*\\()\\s*['"\`]${lib}(?=['"\`/])`, 'm');
      // Python: import openai / from openai import X / import google.generativeai as genai.
      // "import groq from './groq.png'" is JavaScript, so an import followed by "from" is not Python.
      const py = new RegExp(`^\\s*(?:import\\s+${lib}(?![\\w$-])(?!\\s+from\\b)|from\\s+${lib}(?=[\\s.]))`, 'm');
      if (js.test(content) || py.test(content)) {
        uniqPush(result.aiLibraryMatches, filePath, library);
        result.markAiFile(filePath);
      }
    }
  }
});

/** Calls only an AI SDK makes ("client.chat.completions.create(", "streamText("): these mark a file on their own. */
export const createModelCallDetector = (calls = DEFAULT_MODEL_CALLS) => ({
  id: 'model-calls',
  analyze({ content, filePath, result }) {
    for (const call of calls) {
      if (new RegExp(`(?:^|[^\\w])${escape(call)}\\s*\\(`, 'm').test(content)) {
        uniqPush(result.aiFunctionMatches, filePath, call);
        result.markAiFile(filePath);
      }
    }
  }
});

/**
 * Generic ML method names (fit, predict, encode, normalize, evaluate…) are everywhere in ordinary
 * code: path.normalize, TextEncoder.encode, page.evaluate. They are recorded only in files that
 * already import an AI library, and never make a file an AI file by themselves.
 */
export const createFunctionDetector = (functions = DEFAULT_AI_FUNCTIONS) => ({
  id: 'functions',
  analyze({ content, filePath, result }) {
    if (!result.aiLibraryMatches[filePath]) return;
    for (const func of functions) {
      const regex = new RegExp(`[\\s\\.\\(]${func}\\s*\\(`, 'g');
      if (regex.test(content)) {
        uniqPush(result.aiFunctionMatches, filePath, func);
      }
    }
  }
});

const HASH_COMMENTS = new Set(['.py', '.r']);
/** Notebook and R Markdown languages that write comments as // and not as #. */
const SLASH_LANGUAGE = /^(?:js|javascript|node|ts|typescript|java|scala|kotlin|go|rust|c|cpp|c\+\+|rcpp|csharp|c#)$/i;

/**
 * The code in a file, without its comments: what runs, not what someone wrote about it.
 * Strings are kept (that is where a URL lives); comments become spaces so line numbers hold.
 * Python docstrings are dropped too, and so is any triple-quoted text of several lines (help
 * texts, prompts); one line in triple quotes that the code uses is a string like any other.
 * A notebook keeps only its code cells, and R Markdown only its code chunks.
 */
export function codeWithoutComments(content, filePath = '') {
  const ext = (filePath.match(/\.[^./\\]+$/)?.[0] ?? '').toLowerCase();
  if (ext === '.ipynb') {
    try {
      const nb = JSON.parse(content);
      const language = nb.metadata?.kernelspec?.language ?? nb.metadata?.language_info?.name ?? 'python';
      return (nb.cells ?? [])
        .filter((c) => c.cell_type === 'code')
        .map((c) => (Array.isArray(c.source) ? c.source.join('') : String(c.source ?? '')))
        .map((source) => withoutComments(source, commentStyle(source.match(/^\s*%%(\w+)/)?.[1] ?? language, '.py')))
        .join('\n');
    } catch {
      return '';
    }
  }
  if (ext === '.rmd') {
    return [...content.matchAll(/^```\s*\{\s*([\w+#]*)[^}]*\}[^\n]*\n([\s\S]*?)^```/gm)]
      .map((m) => withoutComments(m[2], commentStyle(m[1], /^python$/i.test(m[1]) ? '.py' : '.r')))
      .join('\n');
  }
  return withoutComments(content, ext);
}

/** The file extension whose comments a cell or chunk in this language writes. */
const commentStyle = (language, otherwise) => (SLASH_LANGUAGE.test(language) ? '.js' : otherwise);

/** A triple-quoted string that stands alone as a statement: nothing in the code uses it. */
function isDocstring(codeBefore) {
  const before = codeBefore.replace(/(?<!\w)[rub]{1,2}$/i, '');
  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (line.trim()) return /^\s*(?:async\s+)?(?:def|class)\b.*:\s*$/.test(line);
  return !/[([{,=+%\\]$/.test(before.trimEnd());
}

function withoutComments(text, ext) {
  const hash = HASH_COMMENTS.has(ext);
  const python = ext === '.py';
  let out = '';
  let i = 0;
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  while (i < text.length) {
    const c = text[i];
    const next = text[i + 1];
    if (python && (text.startsWith('"""', i) || text.startsWith("'''", i))) {
      const quote = text.slice(i, i + 3);
      const end = text.indexOf(quote, i + 3);
      const stop = end === -1 ? text.length : end + 3;
      const string = text.slice(i, stop);
      out += string.includes('\n') || isDocstring(out) ? blank(string) : string;
      i = stop;
    } else if (hash && c === '#') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (!hash && c === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (!hash && c === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += blank(text.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || (c === '`' && !hash)) {
      // A string runs to its closing quote. Quotes and apostrophes end at the line (an
      // unclosed one is a regex or a typo, not a string); template literals may span lines.
      let j = i + 1;
      while (j < text.length && text[j] !== c && (c === '`' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

const ENV_READ = [
  // process.env.OPENAI_BASE_URL, process.env['OPENAI_BASE_URL'], import.meta.env.VITE_OPENAI_URL
  String.raw`(?:process\.env|import\.meta\.env|Bun\.env)\s*(?:\.\s*|\[\s*['"\`])(NAME)\b`,
  // os.environ["X"], os.environ.get("X"), os.getenv("X"), Deno.env.get("X"), Sys.getenv("X"), System.getenv("X")
  String.raw`(?:environ(?:\.get)?|getenv|env\.get)\s*[\[(]\s*['"](NAME)['"]`,
  // const { OPENAI_BASE_URL } = process.env
  String.raw`\{[^{}]*?\b(NAME)\b[^{}]*\}\s*=\s*(?:process\.env|import\.meta\.env|Bun\.env)\b`
];

/** True when the code at `at` is plain text in a string on its line, not in a `${…}` or an f-string's {…}. */
function isStringText(code, at) {
  const start = code.lastIndexOf('\n', at - 1) + 1;
  const end = code.indexOf('\n', at);
  const line = code.slice(start, end === -1 ? code.length : end);
  for (const m of line.matchAll(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g)) {
    if (start + m.index >= at) return false;
    if (at >= start + m.index + m[0].length) continue;
    const before = line.slice(m.index, at - start);
    return before.lastIndexOf('{') <= before.lastIndexOf('}');
  }
  return false;
}

/** Cheap first look for the default endpoints and env vars: most files mention no provider at all. */
const MENTIONS_A_PROVIDER = /(?:openai|anthropic|azure|googleapis|mistral|cohere|groq|together|deepseek|openrouter|huggingface|bedrock|perplexity|x\.ai|replicate|fireworks|_(?:BASE|ENDPOINT|URL|HOST)\b)/i;

/**
 * Raw HTTP calls to an AI provider: fetch("https://api.openai.com/v1/…"), axios.post to
 * api.anthropic.com, requests.post to a Bedrock runtime host, or a base URL read from an env var
 * such as OPENAI_BASE_URL. These mark a file on their own; comments and docstrings do not count.
 */
export const createEndpointDetector = (endpoints = DEFAULT_AI_ENDPOINTS, envPattern = DEFAULT_AI_BASE_URL_ENV) => {
  const hosts = endpoints.map((e) => ({ name: e.name, re: new RegExp(e.pattern, 'i') }));
  const isDefault = endpoints === DEFAULT_AI_ENDPOINTS && envPattern === DEFAULT_AI_BASE_URL_ENV;
  const env = envPattern ? ENV_READ.map((src) => new RegExp(src.replace('NAME', envPattern), 'g')) : [];
  return {
    id: 'endpoints',
    analyze({ content, filePath, result }) {
      if (isDefault && !MENTIONS_A_PROVIDER.test(content)) return;
      const code = codeWithoutComments(content, filePath);
      const store = result.aiEndpointMatches || (result.aiEndpointMatches = {});
      let found = false;
      for (const host of hosts) {
        if (host.re.test(code)) {
          uniqPush(store, filePath, host.name);
          found = true;
        }
      }
      for (const re of env) {
        re.lastIndex = 0;
        for (const m of code.matchAll(re)) {
          if (isStringText(code, m.index)) continue;
          uniqPush(store, filePath, m[1]);
          found = true;
        }
      }
      if (found) result.markAiFile(filePath);
    }
  };
};

// Order matters: the function detector only looks at files the library detector marked.
export const DEFAULT_DETECTORS = [
  createLibraryDetector(),
  createModelCallDetector(),
  createEndpointDetector(),
  createFunctionDetector()
];
