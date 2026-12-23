import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectUiText, findNoticeInCode, locateQuote, looksLikeUiText, specDisclosure, specNoticeElsewhere, unmentionedInSpec } from './code-checks.js';

function project(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'frai-cc-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

describe('findNoticeInCode', () => {
  it('finds the notice in the chat component', () => {
    const root = project({ 'src/components/Chat.tsx': `<p>You're chatting with an AI assistant.</p>` });
    expect(findNoticeInCode(root)[0]).toMatchObject({ file: 'src/components/Chat.tsx', line: 1 });
  });

  it('ignores tests, docs and the spec, which describe a notice but show none', () => {
    const root = project({
      '__tests__/chat.test.ts': `expect(text).toBe("You are chatting with an AI assistant")`,
      'docs/notice.md': 'Write: You are chatting with an AI assistant.',
      'FRAI-SPEC.md': 'Users see: You are chatting with an AI assistant.',
      'src/app.tsx': '<div>Hello</div>',
    });
    expect(findNoticeInCode(root)).toEqual([]);
  });

  it('prefers the screen people see over an example sentence in server code', () => {
    const root = project({
      'app/api/draft/route.ts': 'const example = "You are chatting with an AI assistant."',
      'components/chat/chat-client.tsx': '<p>You are chatting with an AI assistant.</p>',
    });
    expect(findNoticeInCode(root)[0].file).toBe('components/chat/chat-client.tsx');
  });

  it('skips node_modules and hidden folders', () => {
    const root = project({ 'node_modules/x/index.js': '"You are chatting with an AI"', '.cache/a.html': 'You are chatting with an AI' });
    expect(findNoticeInCode(root)).toEqual([]);
  });
});

describe('unmentionedInSpec', () => {
  it('names a provider the code uses and the spec never mentions', () => {
    expect(unmentionedInSpec(['openai', '@anthropic-ai/sdk'], 'We use OpenAI gpt-4o-mini for replies.')).toEqual(['Anthropic']);
  });
  it('counts a model name as mentioning its provider', () => {
    expect(unmentionedInSpec(['openai'], 'Replies come from GPT-4o.')).toEqual([]);
    expect(unmentionedInSpec(['anthropic'], 'Summaries by Claude Sonnet.')).toEqual([]);
  });
  it('says nothing about libraries it does not know', () => {
    expect(unmentionedInSpec(['numpy'], 'Nothing here.')).toEqual([]);
  });
});

describe('comments are not notices', () => {
  it('skips TODO and comment lines', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'frai-cmt-'));
    mkdirSync(path.join(dir, 'components'));
    writeFileSync(path.join(dir, 'components', 'Chat.tsx'), "// TODO(legal): add \"You're chatting with an AI assistant\"\nexport const Chat = () => null\n");
    expect(findNoticeInCode(dir)).toEqual([]);
    writeFileSync(path.join(dir, 'components', 'Chat.tsx'), "export const Chat = () => <p>You're chatting with an AI assistant.</p>\n");
    expect(findNoticeInCode(dir)[0]?.line).toBe(1);
  });
});

describe('notices in the main EU languages, as on the site check', () => {
  it.each([
    ['German', 'Sie chatten mit einem KI-Assistenten.'],
    ['German', 'Ich bin Lena, Ihre KI-Assistentin.'],
    ['French', 'Vous discutez avec une intelligence artificielle.'],
    ['French', 'Je suis votre assistant virtuel.'],
    ['Spanish', 'Estás hablando con un asistente virtual.'],
    ['Italian', 'Stai parlando con un assistente virtuale.'],
    ['Dutch', 'Je chat nu met een AI-assistent.'],
    ['Polish', 'Rozmawiasz z asystentem AI.'],
    ['Portuguese', 'Você está conversando com um assistente virtual.'],
    ['English', "I'm Fin, your AI assistant."],
  ])('finds a %s notice in a component: %s', (_lang, sentence) => {
    const root = project({ 'src/components/Chat.tsx': `<p>${sentence}</p>` });
    expect(findNoticeInCode(root)[0]).toMatchObject({ file: 'src/components/Chat.tsx', line: 1 });
  });

  it('does not take a person introducing themselves for a notice', () => {
    const root = project({ 'src/components/Chat.tsx': '<p>Hallo! Ich bin Anna vom Support-Team.</p>' });
    expect(findNoticeInCode(root)).toEqual([]);
  });
});

describe('findNoticeInCode: Python', () => {
  const NOTICE = 'You are chatting with an AI assistant.';
  it.each([
    ['one line', `"""${NOTICE}"""\nx = 1\n`],
    ['several lines', `"""Chat module.\n\n${NOTICE}\n"""\nx = 1\n`],
    ['in a function', `def reply(q):\n    '''\n    ${NOTICE}\n    '''\n    return q\n`],
    ['a raw docstring', `def reply(q):\n    r"""${NOTICE}"""\n    return q\n`],
  ])('a docstring is not a notice: %s', (_name, source) => {
    expect(findNoticeInCode(project({ 'app/chat.py': source }))).toEqual([]);
  });

  it.each([
    ['a string', `st.title("${NOTICE}")\n`, 1],
    ['triple quotes in a call', `st.markdown(\n    """\n    ${NOTICE}\n    """\n)\n`, 3],
    ['triple quotes in an assignment', `WELCOME = """\n${NOTICE}\n"""\n`, 2],
    ['after a string of several lines', `QUERY = """\nselect 1\n"""\nst.title("Shop")\nst.caption("${NOTICE}")\n`, 5],
    ['after triple quotes in a call', `st.markdown("""\nHello\n""".strip())\n\nst.caption("${NOTICE}")\n`, 5],
    ['after a string that closes on a line of its own', `A = {"css": '''\nbody {}\n''',\n}\nst.caption("${NOTICE}")\n`, 5],
    ['after quoted quotes', `Q = '"""'\ndef f():\n    """\n    Help.\n    """\nst.caption("${NOTICE}")\n`, 6],
    ['after triple quotes in a comment', `# """ is a quote\nst.caption("${NOTICE}")\n`, 2],
    ['after a docstring', `def page():\n    """The chat page."""\n    st.title("${NOTICE}")\n`, 3],
  ])('text the code shows is a notice: %s', (_name, source, line) => {
    expect(findNoticeInCode(project({ 'app/chat.py': source }))[0]).toMatchObject({ file: 'app/chat.py', line });
  });
});

describe('collectUiText (for --any-language)', () => {
  it('collects sentences people see, in any language, and leaves code out', () => {
    const root = project({
      'src/components/Chat.tsx': [
        "import { useState } from 'react';",
        '<div className="flex items-center gap-2 rounded-xl">',
        '  <p>Salut! Eu sunt Ana, asistentul virtual bazat pe inteligență artificială.</p>',
        "  <button aria-label=\"Trimite mesajul\">{t('send')}</button>",
        '</div>',
        "const url = 'https://api.example.com/v1/chat';",
      ].join('\n'),
      'src/locales/sv.json': '{ "greeting": "Hej! Du chattar med Lisa, vår AI-assistent." }',
    });
    const texts = collectUiText(root).map((t) => t.text);
    expect(texts).toContain('Salut! Eu sunt Ana, asistentul virtual bazat pe inteligență artificială.');
    expect(texts).toContain('Hej! Du chattar med Lisa, vår AI-assistent.');
    expect(texts).toContain('Trimite mesajul');
    expect(texts.join(' ')).not.toMatch(/react|items-center|https:/);
  });

  it('never collects system prompts, comments or tests', () => {
    const root = project({
      'src/lib/ai.ts': 'const SYSTEM_PROMPT = "Du bist ein hilfreicher Assistent. Antworte kurz.";',
      'src/components/Chat.tsx': '// Ziua bună! Sunt un asistent AI, notă pentru mai târziu.',
      'src/__tests__/chat.test.tsx': 'expect(screen.getByText("Hej! Du chattar med en AI-assistent.")).toBeTruthy()',
    });
    expect(collectUiText(root)).toEqual([]);
  });

  it('stays under the size limit, chat files first', () => {
    const many = Array.from({ length: 80 }, (_, i) => `"Produktbeskrivning nummer ${i}, med fri frakt."`).join('\n');
    const root = project({ 'src/pages/shop.tsx': many, 'src/components/ChatWidget.tsx': '<p>Hej! Du chattar med en AI-assistent.</p>' });
    const texts = collectUiText(root, 500);
    expect(texts[0].file).toBe('src/components/ChatWidget.tsx');
    expect(texts.reduce((n, t) => n + t.text.length + 1, 0)).toBeLessThanOrEqual(500);
  });

  it.each([
    ['flex items-center gap-2', false],
    ['../components/chat-widget', false],
    ['user_message_received', false],
    ['こんにちは！私はAIアシスタントです。', true],
    ['Bună! Sunt Andreea de la echipa de suport.', true],
  ])('looksLikeUiText(%s) is %s', (s, expected) => {
    expect(looksLikeUiText(s)).toBe(expected);
  });

  it('maps the quoted notice back to its file and line', () => {
    const texts = [
      { file: 'a.tsx', line: 3, text: 'Livrare gratuită peste 200 lei' },
      { file: 'chat.tsx', line: 12, text: 'Salut! Eu sunt Ana, asistentul virtual bazat pe inteligență artificială.' },
    ];
    expect(locateQuote(texts, 'Eu sunt Ana, asistentul virtual bazat pe inteligență artificială.')).toMatchObject({ file: 'chat.tsx', line: 12 });
    expect(locateQuote(texts, 'Sunt un asistent AI.')).toBeNull();
  });
});

describe('unmentionedInSpec: providers called over plain HTTP', () => {
  it('names the provider behind an endpoint or a base-URL env var', () => {
    expect(unmentionedInSpec(['Anthropic API'], 'We use OpenAI.')).toEqual(['Anthropic']);
    expect(unmentionedInSpec(['Azure OpenAI', 'AZURE_OPENAI_ENDPOINT'], 'GPT-4o on Azure.')).toEqual([]);
    expect(unmentionedInSpec(['Google Gemini API', 'Google Vertex AI'], 'Nothing.')).toEqual(['Google Gemini']);
    expect(unmentionedInSpec(['xAI API', 'Amazon Bedrock', 'DeepSeek API'], 'Grok answers; Claude on AWS.')).toEqual(['DeepSeek']);
    expect(unmentionedInSpec(['@ai-sdk/xai'], 'Built with the Vercel AI SDK.')).toEqual([]);
    expect(unmentionedInSpec(['HF_INFERENCE_URL'], 'Answers come from HF Inference.')).toEqual([]);
    expect(unmentionedInSpec(['HF_INFERENCE_URL'], 'Answers come from our own model.')).toEqual(['Hugging Face']);
  });
});

describe('specDisclosure: what the spec says users are told', () => {
  it('reads the gate field the drafter writes, and the template field', () => {
    const drafted = '### 7. Transparency\n\n- **User disclosure**: "AI assistant" label in the chat header\n- **Incident owner**: Dana';
    expect(specDisclosure(drafted)).toMatchObject({ label: 'User disclosure', line: 3, claimed: true, value: '"AI assistant" label in the chat header' });
    const template = '- **How users know AI is involved**: a banner above the chat says it is an AI assistant';
    expect(specDisclosure(template)).toMatchObject({ label: 'How users know AI is involved', claimed: true });
  });

  it('is not a claim when the answer is empty, a placeholder or says there is none', () => {
    for (const value of ['', 'TBD', 'NEEDS HUMAN INPUT: where is the notice?', 'none', 'None yet', 'n/a', 'not yet shown', 'no notice today']) {
      expect(specDisclosure(`- **User disclosure**: ${value}`)?.claimed, value).toBe(false);
    }
    expect(specDisclosure('- **User disclosure:** **none exists.** This repo is a bare API.')?.claimed).toBe(false);
  });

  it('ignores the example answers in HTML comments, and specs with no such field', () => {
    expect(specDisclosure('<!-- - **User disclosure**: "AI assistant" label -->\n- **User disclosure**:')?.claimed).toBe(false);
    expect(specDisclosure('# Spec\n\nNo transparency answers yet.')).toBeNull();
  });

  it('reads the answer about users, not another notice or disclosure that comes first', () => {
    const before = '- **Incident notice**: to the regulator within 72 hours\n- **Vulnerability disclosure**: security@example.com\n';
    expect(specDisclosure(`${before}- **User disclosure**: none yet`)).toMatchObject({ label: 'User disclosure', line: 3, claimed: false });
    expect(specDisclosure(`${before}- **How users know AI is involved**: a label in the header`)).toMatchObject({ line: 3, claimed: true });
    expect(specDisclosure(`${before}- **AI label**: shown on every answer`)).toMatchObject({ label: 'AI label', claimed: true });
    expect(specDisclosure('- **Chat notice**: shown above the box')).toMatchObject({ label: 'Chat notice', claimed: true });
  });
});

describe('specNoticeElsewhere: a notice outside this repo, declared in the spec', () => {
  it('reads the field and its line', () => {
    const spec = '- **User disclosure**: greeting in the chat widget\n- **Notice outside this repo**: Intercom > Messenger > greeting';
    expect(specNoticeElsewhere(spec)).toMatchObject({ value: 'Intercom > Messenger > greeting', line: 2 });
    // The disclosure answer is still read from its own field, not this one.
    expect(specDisclosure(spec)?.label).toBe('User disclosure');
  });

  it('is absent when the field is empty, a placeholder or "none"', () => {
    for (const value of ['', 'TBD', 'none']) expect(specNoticeElsewhere(`- **Notice outside this repo**: ${value}`), value).toBeNull();
  });
});
