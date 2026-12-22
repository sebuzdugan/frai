import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';

import { codeWithoutComments, createEndpointDetector, DEFAULT_DETECTORS } from './detectors.js';
import { scanCodebase } from './index.js';

/** What the endpoint detector records for one file, and whether it marked the file as AI. */
const endpoints = (content, filePath = 'f.js') => {
  const result = { aiEndpointMatches: {}, aiFiles: [], markAiFile(f) { if (!this.aiFiles.includes(f)) this.aiFiles.push(f); } };
  createEndpointDetector().analyze({ content, filePath, result });
  return { found: result.aiEndpointMatches[filePath] || [], ai: result.aiFiles.length > 0 };
};

describe('provider endpoint detector: raw HTTP calls', () => {
  const cases = [
    ['OpenAI API', 'await fetch("https://api.openai.com/v1/chat/completions", { method: "POST" })'],
    ['Anthropic API', "await axios.post('https://api.anthropic.com/v1/messages', body, { headers })"],
    ['Azure OpenAI', 'fetch(`https://${resource}.openai.azure.com/openai/deployments/${d}/chat/completions?api-version=2024-10-21`)'],
    ['Azure OpenAI', 'const url = "https://" + name + ".openai.azure.com/openai/deployments/gpt-4o";'],
    ['Azure OpenAI', 'fetch("https://my-res.cognitiveservices.azure.com/openai/deployments/x/chat/completions")'],
    ['Google Gemini API', 'fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${k}`)'],
    ['Google Vertex AI', 'const u = `https://${location}-aiplatform.googleapis.com/v1/projects/${p}/locations/${location}/publishers/google/models/gemini:streamGenerateContent`'],
    ['Google Vertex AI', 'fetch("https://us-central1-aiplatform.googleapis.com/v1/projects/p/x")'],
    ['Mistral API', "got.post('https://api.mistral.ai/v1/chat/completions')"],
    ['Cohere API', "fetch('https://api.cohere.ai/v1/generate')"],
    ['Cohere API', "fetch('https://api.cohere.com/v2/chat')"],
    ['Groq API', "fetch('https://api.groq.com/openai/v1/chat/completions')"],
    ['Together AI', "fetch('https://api.together.xyz/v1/completions')"],
    ['DeepSeek API', "const BASE = 'https://api.deepseek.com';"],
    ['OpenRouter', "fetch('https://openrouter.ai/api/v1/chat/completions')"],
    ['Hugging Face Inference', "fetch('https://api-inference.huggingface.co/models/gpt2')"],
    ['Amazon Bedrock', "const host = `bedrock-runtime.${region}.amazonaws.com`;"],
    ['Amazon Bedrock', "https.request({ hostname: 'bedrock-runtime.us-east-1.amazonaws.com', path: '/model/x/invoke' })"],
    ['Perplexity API', "fetch('https://api.perplexity.ai/chat/completions')"],
    ['xAI API', "fetch('https://api.x.ai/v1/chat/completions')"],
    ['Replicate API', "fetch('https://api.replicate.com/v1/predictions')"],
    ['Fireworks AI', "fetch('https://api.fireworks.ai/inference/v1/chat/completions')"],
    ['OpenAI API', "const host = 'api.openai.com.'; // a full stop ends a full host name"],
    ['Amazon Bedrock', "const host = 'bedrock-runtime.cn-north-1.amazonaws.com.cn';"],
    ['Amazon Bedrock', "import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';"],
    ['Amazon Bedrock', 'const client = new BedrockRuntimeClient({ region });'],
    ['Amazon Bedrock', "const bedrock = require('@aws-sdk/client-bedrock-runtime');"],
  ];
  for (const [name, code] of cases) {
    it(`finds ${name} in: ${code.slice(0, 60)}`, () => {
      const r = endpoints(code);
      expect(r.found).toContain(name);
      expect(r.ai).toBe(true);
    });
  }

  it('finds raw calls in Python: requests, httpx and boto3', () => {
    expect(endpoints('r = requests.post("https://api.openai.com/v1/responses", json=body)', 'a.py').found).toContain('OpenAI API');
    expect(endpoints('async with httpx.AsyncClient() as c:\n    await c.post(f"https://{res}.openai.azure.com/openai/x")', 'a.py').found).toContain('Azure OpenAI');
    expect(endpoints('client = boto3.client("bedrock-runtime", region_name="eu-west-1")', 'a.py').found).toContain('Amazon Bedrock');
  });

  it('finds a call in a Java or Scala file', () => {
    expect(endpoints('HttpRequest.newBuilder(URI.create("https://api.anthropic.com/v1/messages"))', 'A.java').found).toContain('Anthropic API');
    expect(endpoints('BedrockRuntimeClient client = BedrockRuntimeClient.create();', 'A.java').found).toContain('Amazon Bedrock');
    expect(endpoints('BedrockRuntimeAsyncClient client = BedrockRuntimeAsyncClient.create();', 'A.java').found).toContain('Amazon Bedrock');
  });

  it('finds a URL in Python triple quotes when the code uses it', () => {
    expect(endpoints('requests.post("""https://api.openai.com/v1/responses""", json=body)', 'a.py').found).toContain('OpenAI API');
    expect(endpoints("URL = '''https://api.openai.com/v1'''", 'a.py').found).toContain('OpenAI API');
    expect(endpoints('requests.post(\n    """https://api.openai.com/v1/responses""",\n    json=body,\n)', 'a.py').found).toContain('OpenAI API');
  });

  it('uses the endpoints and the env var names it is given', () => {
    const own = createEndpointDetector([{ name: 'Our gateway', pattern: String.raw`llm\.corp\.example` }], 'CORP_LLM_ROOT');
    const found = (content) => {
      const result = { aiEndpointMatches: {}, markAiFile() {} };
      own.analyze({ content, filePath: 'f.js', result });
      return result.aiEndpointMatches['f.js'] ?? [];
    };
    expect(found("fetch('https://llm.corp.example/v1')")).toEqual(['Our gateway']);
    expect(found('fetch(process.env.CORP_LLM_ROOT)')).toEqual(['CORP_LLM_ROOT']);
  });
});

describe('provider endpoint detector: base URLs from the environment', () => {
  it('reads the usual env var forms in JavaScript', () => {
    expect(endpoints('fetch(`${process.env.OPENAI_BASE_URL}/chat/completions`)').found).toContain('OPENAI_BASE_URL');
    expect(endpoints("const base = process.env['AZURE_OPENAI_ENDPOINT'];").found).toContain('AZURE_OPENAI_ENDPOINT');
    expect(endpoints('const u = import.meta.env.VITE_ANTHROPIC_API_URL;').found).toContain('VITE_ANTHROPIC_API_URL');
    expect(endpoints('const { LLM_BASE_URL, PORT } = process.env;').found).toContain('LLM_BASE_URL');
    expect(endpoints('const host = process.env.OLLAMA_HOST ?? "http://localhost:11434";').found).toContain('OLLAMA_HOST');
  });

  it('reads the usual env var forms in Python, R and Java', () => {
    expect(endpoints('base = os.environ["OPENAI_API_BASE"]', 'a.py').found).toContain('OPENAI_API_BASE');
    expect(endpoints('base = os.getenv("GROQ_BASE_URL", "")', 'a.py').found).toContain('GROQ_BASE_URL');
    expect(endpoints('base <- Sys.getenv("MISTRAL_ENDPOINT")', 'a.r').found).toContain('MISTRAL_ENDPOINT');
    expect(endpoints('String base = System.getenv("DEEPSEEK_BASE_URL");', 'A.java').found).toContain('DEEPSEEK_BASE_URL');
  });

  it('ignores env vars that are not an AI base URL', () => {
    expect(endpoints('const k = process.env.OPENAI_API_KEY;').ai).toBe(false);
    expect(endpoints('const u = process.env.DATABASE_URL; const b = process.env.API_BASE_URL;').ai).toBe(false);
    expect(endpoints('const s = process.env.NEXT_PUBLIC_SITE_URL;').ai).toBe(false);
  });

  it('ignores the name when the code does not read the environment', () => {
    expect(endpoints('throw new Error("Set OPENAI_BASE_URL to use a proxy");').ai).toBe(false);
  });

  it('is not slowed down by a long run of backslashes', () => {
    const started = Date.now();
    expect(endpoints(`const a = process.env.OPENAI_BASE_URL + '${'\\'.repeat(5000)}`).ai).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it('ignores an env read that is only text in a string, and keeps one a string is built from', () => {
    expect(endpoints("console.log('Set process.env.OPENAI_BASE_URL to use a proxy');").ai).toBe(false);
    expect(endpoints('console.log("Read by os.getenv(\'OPENAI_BASE_URL\')")', 'a.py').ai).toBe(false);
    expect(endpoints('const help = `Set process.env.OPENAI_BASE_URL first`;').ai).toBe(false);
    expect(endpoints('const u = "x" + process.env.OPENAI_BASE_URL + "/v1";').found).toContain('OPENAI_BASE_URL');
    expect(endpoints("const u = `it's ${process.env.OPENAI_BASE_URL}/v1, isn't it`;").found).toContain('OPENAI_BASE_URL');
    expect(endpoints('url = f"{os.environ[\'OPENAI_BASE_URL\']}/v1"', 'a.py').found).toContain('OPENAI_BASE_URL');
  });
});

describe('provider endpoint detector: false positives', () => {
  it('ignores hosts in comments', () => {
    expect(endpoints('// fetch("https://api.openai.com/v1/chat/completions")\nexport const x = 1;').ai).toBe(false);
    expect(endpoints('/* see https://api.anthropic.com/v1/messages\n   for the shape */\nexport const x = 1;').ai).toBe(false);
    expect(endpoints('/**\n * Calls https://api.groq.com one day.\n */\nexport const x = 1;').ai).toBe(false);
    expect(endpoints('# requests.post("https://api.openai.com/v1/responses")\nx = 1', 'a.py').ai).toBe(false);
    expect(endpoints('x <- 1 # https://api.openai.com', 'a.r').ai).toBe(false);
  });

  it('ignores hosts in Python docstrings', () => {
    expect(endpoints('def f():\n    """Wraps https://api.openai.com/v1/responses."""\n    return 1\n', 'a.py').ai).toBe(false);
    expect(endpoints('def f(): """Wraps https://api.openai.com/v1/responses."""\n', 'a.py').ai).toBe(false);
    expect(endpoints('r"""Wraps https://api.openai.com/v1/responses."""\nx = 1\n', 'a.py').ai).toBe(false);
    expect(endpoints('HELP = """\nCalls https://api.openai.com/v1/responses.\n"""\n', 'a.py').ai).toBe(false);
  });

  it('ignores env reads in comments', () => {
    expect(endpoints('// const u = process.env.OPENAI_BASE_URL\nexport const x = 1;').ai).toBe(false);
  });

  it('keeps a URL with // inside a string, and a comment after code', () => {
    expect(endpoints('const u = "https://api.openai.com/v1"; // the default').found).toContain('OpenAI API');
    expect(endpoints('const site = "https://example.com"; // not https://api.openai.com').ai).toBe(false);
  });

  it('ignores lookalike hosts and dashboard pages', () => {
    expect(endpoints('const docs = "https://platform.openai.com/docs";').ai).toBe(false);
    expect(endpoints('const c = "https://console.anthropic.com/settings/keys";').ai).toBe(false);
    expect(endpoints('const u = "https://myapi.openai.com.example.org";').ai).toBe(false);
    expect(endpoints('const u = "https://api.openai.com.example.org/v1";').ai).toBe(false);
    expect(endpoints('const u = "https://x.openai.azure.com.example.org/";').ai).toBe(false);
    expect(endpoints('const u = "https://bedrock-runtime.eu-west-1.amazonaws.com.example.org/";').ai).toBe(false);
    expect(endpoints('const u = "https://openrouter.ai/models";').ai).toBe(false);
    expect(endpoints('const u = "https://huggingface.co/gpt2";').ai).toBe(false);
    expect(endpoints('const u = "https://xai.example.com"; const t = "api.x.aide";').ai).toBe(false);
  });

  it('ignores an escaped host inside a regular expression', () => {
    expect(endpoints('const NOT_SITE = /platform\\.openai\\.com|api\\.openai\\.com/;').ai).toBe(false);
  });

  it('reads only code cells in a notebook and only code chunks in R Markdown', () => {
    const nb = (cells) => JSON.stringify({ cells });
    expect(endpoints(nb([{ cell_type: 'markdown', source: ['Calls https://api.openai.com'] }, { cell_type: 'code', source: ['x = 1'] }]), 'n.ipynb').ai).toBe(false);
    expect(endpoints(nb([{ cell_type: 'code', source: ['import requests\n', 'requests.post("https://api.openai.com/v1/responses")'] }]), 'n.ipynb').found).toContain('OpenAI API');
    expect(endpoints('We call https://api.openai.com here.\n\n```{r}\nx <- 1\n```\n', 'a.rmd').ai).toBe(false);
    expect(endpoints('Text\n\n```{r}\nhttr::POST("https://api.openai.com/v1/responses")\n```\n', 'a.rmd').found).toContain('OpenAI API');
  });

  it('reads comments the way the language of the cell or chunk writes them', () => {
    const nb = (source, metadata = {}) => JSON.stringify({ metadata, cells: [{ cell_type: 'code', source }] });
    const comment = '// see https://api.openai.com/v1\nlet a = 1;';
    expect(endpoints(nb(comment, { kernelspec: { language: 'javascript' } }), 'n.ipynb').ai).toBe(false);
    expect(endpoints(nb(comment, { language_info: { name: 'typescript' } }), 'n.ipynb').ai).toBe(false);
    expect(endpoints(nb(`%%javascript\n${comment}`), 'n.ipynb').ai).toBe(false);
    expect(endpoints(nb('# https://api.openai.com/v1\nx = 7 // 2'), 'n.ipynb').ai).toBe(false);
    expect(endpoints(nb('fetch("https://api.openai.com/v1") // now', { kernelspec: { language: 'javascript' } }), 'n.ipynb').found).toContain('OpenAI API');
    expect(endpoints(`\`\`\`{js}\n${comment}\n\`\`\`\n`, 'a.Rmd').ai).toBe(false);
    expect(endpoints('```{python setup, echo=FALSE}\n# https://api.openai.com/v1\n```\n', 'a.Rmd').ai).toBe(false);
  });
});

describe('codeWithoutComments', () => {
  it('keeps line numbers', () => {
    const src = 'a\n/* b\nc */\nd // e\n';
    expect(codeWithoutComments(src, 'x.js').split('\n').length).toBe(src.split('\n').length);
  });
});

describe('endpoint findings in a scanned repo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-endpoints-'));
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
  };
  write('src/chat.ts', 'export const ask = (q: string) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", body: q });\n');
  write('src/util.ts', '// https://api.openai.com is not called here\nexport const x = 1;\n');
  write('README.md', 'We call https://api.openai.com/v1/chat/completions.\n');
  write('docs/setup.mdx', 'Set the base URL to https://api.groq.com/openai/v1\n');
  write('package-lock.json', '{"packages":{"node_modules/x":{"resolved":"https://api.openai.com/x.tgz"}}}\n');
  write('pnpm-lock.yaml', "resolution: {tarball: 'https://api.openai.com/x.tgz'}\n");
  write('.env.example', 'OPENAI_BASE_URL=https://api.openai.com/v1\n');

  it('marks the file that calls the API, and nothing in docs, markdown, lockfiles or comments', () => {
    const r = scanCodebase({ root: dir });
    expect(r.aiFiles.map((f) => path.relative(dir, f))).toEqual(['src/chat.ts']);
    expect(Object.values(r.aiEndpointMatches).flat()).toEqual(['Anthropic API']);
  });

  it('is one of the default detectors', () => {
    expect(DEFAULT_DETECTORS.map((d) => d.id)).toContain('endpoints');
  });
});
