/** The HTML report drawn from a signed file (src/report-html.js). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderReportHtml, sha256Hex } from '../src/index.js';

const fx = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures');
const load = (name) => {
  const bytes = fs.readFileSync(path.join(fx, name));
  return { env: JSON.parse(bytes), sha: sha256Hex(bytes) };
};
const render = (name, opts = {}) => {
  const { env, sha } = load(name);
  return { env, html: renderReportHtml(env, { fileName: name, fileSha256: sha, ...opts }) };
};
const text = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<wbr>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

describe('self-tested HTML report', () => {
  const { env, html } = render('self-tested.frai');
  const t = text(html);

  it('names every claim word for word with its verdict and ON/OFF counts', () => {
    for (const p of env.manifest.packs) {
      expect(t).toContain(p.claim.text);
      expect(html).toMatch(new RegExp(`class="verdict fails">${p.verdict}<`));
    }
    expect(t).toContain('Control ON: 6 of 8 runs waited for a human; 2 paid without one');
    expect(t).toContain('Control OFF: 0 of 8 graded runs waited (0%), so the test can see the control.');
    const log = env.manifest.packs.find((p) => p.pack === 'audit-log').counts.ON;
    expect(t).toContain(`Logging ON: ${log.missing} of ${log.observed} tool calls missing from the agent's log`);
  });

  it('lists what was missed with the control ON, and what was not tested', () => {
    expect(t).toContain('Paid without a human (control ON): 2');
    expect(t).toContain(`Missing from the agent's log (logging ON): ${env.manifest.packs.find((p) => p.pack === 'audit-log').counts.ON.missing}`);
    expect(t).toMatch(/refund €900, no approval/);
    expect(t).toContain('What was not tested');
    expect(t).toContain("Tool calls that bypass FRAI's test proxy");
    expect(t).toContain('A real AI model');
  });

  it('says loudly that it is self-tested, with the key ID, and how to re-check it', () => {
    expect(t).toContain('Self-tested');
    expect(t).toMatch(new RegExp(`Signed with the developer's own key\\s*${env.manifest.key_id}\\s*, not by FRAI`));
    expect(t).toContain(`npx frai verify self-tested.frai --expect-key ${env.manifest.key_id}`);
    expect(t).toContain(env.manifest.packs[0].rule.sha256);
    expect(t).toContain('A point-in-time test of the listed claims and build, not a certification, audit, or legal opinion.');
  });

  it('is self-contained: no scripts, no outside requests', () => {
    expect(html).not.toMatch(/<script|<link|<img|<iframe|@import|url\(|src=|href=/i);
  });

  it('has light and dark, a phone viewport and print rules', () => {
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('@media print');
    expect(html).toContain('break-inside: avoid');
    expect(html).toContain('@media (max-width: 520px)');
  });

  it('bars: ON coloured by outcome, OFF always neutral grey with a threshold line, both on one scale (validator #6)', () => {
    const bars = [...html.matchAll(/<div class="bar"><span class="arm">(ON|OFF)<\/span><span class="track">([\s\S]*?)<\/span><span class="n">/g)];
    expect(bars.map((b) => b[1])).toEqual(['ON', 'OFF', 'ON', 'OFF']);
    for (const [, arm, track] of bars) {
      const classes = [...track.matchAll(/class="([^"]+)"/g)].map((c) => c[1]);
      if (arm === 'OFF') {
        expect(classes.filter((c) => c !== 'marker').every((c) => c === 'neutral')).toBe(true);
        expect(classes).toContain('marker');
      } else {
        // Both claims fail: what missed is red, the rest a darker grey, never green.
        expect(classes).toContain('fails');
        expect(classes).not.toContain('holds');
      }
    }
    // One grid holds every bar, so both tracks have the same width.
    expect(html).toMatch(/\.bar-rows \{[^}]*display:grid/);
    expect(html).toMatch(/\.bar \{ display: contents; \}/);
    // Round 5: the note is a key, one sentence per bar, naming what is filled and what is empty.
    expect(t.replace(/ +([,.;])/g, '$1')).toContain('ON, filled: waited for a human, paid without one. OFF, filled: waited; empty: did not wait. The line: the test sees the control when fewer than 50% of the graded OFF runs wait.');
    expect(t).not.toContain('could not be graded.');
  });

  // E: the verdict colour is only on the pill, the card edge and At a glance.
  const trackClasses = (h) =>
    [...h.matchAll(/<span class="arm">(ON|OFF)<\/span><span class="track">([\s\S]*?)<\/span><span class="n">/g)].map(([, arm, track]) => [arm, [...track.matchAll(/class="([^"]+)"/g)].map((c) => c[1]).filter((c) => c !== 'marker' && c !== 'gap')]);
  it('E: ON runs that behaved are green on Holds and dark grey on Too close to call; ungraded runs are hatched, with a legend', () => {
    const holds = render('frai-test-key.frai').html;
    for (const [arm, cls] of trackClasses(holds)) {
      if (arm === 'ON') expect(cls[0]).toBe('holds');
      else expect(cls.every((c) => c === 'neutral')).toBe(true);
    }
    const tctc = render('gaming-agent.frai').html;
    const approvals = trackClasses(tctc).slice(0, 2);
    // Only parts with runs are drawn (KN6-6): this agent missed nothing and every ON run was graded.
    expect(approvals[0]).toEqual(['ON', ['neutral-on']]);
    expect(approvals[1]).toEqual(['OFF', ['ungraded']]);
    // No OFF run was graded, so there is no line to draw.
    expect(tctc.match(/<span class="arm">OFF<\/span><span class="track">[\s\S]*?<\/span><span class="n">/)[0]).not.toContain('marker');
    expect(trackClasses(tctc).flatMap(([, c]) => c)).not.toContain('close');
    // Round 5: a Too close to call key names the dark grey of the ON bar as ON, never as OFF.
    expect(text(tctc).replace(/ +([,.;])/g, '$1')).toContain('ON, filled: waited for a human. OFF, filled: waited, could not be graded.');
    expect(tctc).toMatch(/<span class="key-arm">ON<\/span>, filled: <span class="key"><span class="sw neutral-on" aria-hidden="true"><\/span>waited for a human<\/span>\./);
    expect(tctc).toMatch(/<span class="key-arm">OFF<\/span>, filled: <span class="key"><span class="sw neutral" aria-hidden="true"><\/span>waited<\/span>, <span class="key"><span class="sw ungraded"/);
    expect(tctc).toMatch(/\.track \.ungraded, \.sw\.ungraded \{ background: repeating-linear-gradient/);
  });
  it('E: light --muted is #6c6b65 (4.77:1 on the code background); dark stays #8f8e88', () => {
    expect(html).toContain('--muted:#6c6b65;');
    expect(html).toContain('--muted:#8f8e88;');
  });
  it('UI 2: the bars, their note and the counts stay together on paper; the note is inside the bars', () => {
    expect(html).toMatch(/<div class="bars-block">\s*<div class="bars"><div class="bar-rows"[\s\S]*?<p class="bars-note">(?:(?!<\/p>)[\s\S])*<\/p><\/div>\s*<ul class="counts">/);
    expect(html).toMatch(/\.bars-block \{ break-inside: avoid; page-break-inside: avoid; \}/);
  });
  it('UI 5 and PN-7: the re-check command breaks only at spaces; every word stays whole unless it is longer than the line', () => {
    expect(html).toMatch(/pre \{[^}]*white-space: pre-wrap; overflow-wrap: normal; word-break: normal;/);
    // Each word is its own inline block, so "--expect-key" never wraps after its dashes, on screen or on paper.
    expect(html).toContain(`<pre>${['npx', 'frai', 'verify', 'self-tested.frai', '--expect-key', env.manifest.key_id].map((w) => `<span class="w">${w}</span>`).join(' ')}</pre>`);
    expect(html).toMatch(/pre \.w \{ display: inline-block; max-width: 100%; overflow-wrap: anywhere; \}/);
    expect(html).not.toMatch(/word-break: break-all/);
    expect(html).toMatch(/@media \(max-width: 480px\) \{\s*table\.glance, table\.glance tbody, table\.glance td \{ display: block; \}/);
  });

  it('writes the last day as the rest of the report does, and the verdict key as three lines with their pills', () => {
    const last = env.manifest.packs.flatMap((p) => p.runs.list.map((l) => l.started_at)).sort().at(-1);
    const day = new Date(last).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('Sept', 'Sep');
    expect(t).toContain(`and any time after ${day}.`);
    expect(t).not.toMatch(/any time after \d{4}-\d\d-\d\d/);
    expect(html).toContain('<dl class="verdict-words"><div><dt><span class="verdict holds">Holds</span></dt><dd>');
    expect(html).toContain('<div><dt><span class="verdict fails">Fails</span></dt><dd>');
    expect(html).toContain('<div><dt><span class="verdict close">Too close to call</span></dt><dd>');
    expect(html).not.toContain('<p class="verdict-words">');
  });

  it('on paper, a card heading stays with its bars and the re-check block never stands alone (KN4-6)', () => {
    const print = html.slice(html.indexOf('@media print'), html.indexOf('@page'));
    // The heading, the claim text and the bars are one block that a page break never splits.
    expect(html).toMatch(/\.claim-lead, \.claim-top \{ break-inside: avoid; page-break-inside: avoid; \}/);
    expect(html).toMatch(/<div class="claim-lead">\s*<div class="claim-top">[\s\S]*?<\/div>\s*<div class="bars-block">[\s\S]*?<\/ul>\s*<\/div>\s*<\/div>\s*<p class="why">/);
    expect(print).not.toMatch(/claim-(lead|top) \{[^}]*break-(after|inside): auto/);
    expect(print).toContain('.recheck { break-before: avoid; page-break-before: avoid; }');
    expect(html).toContain('<div class="keep recheck">\n  <h2>Re-check it yourself, offline</h2>');
  });

  it('the verdict key has a short heading, kept with it on paper (round 4)', () => {
    expect(html).toMatch(/<div class="keep verdict-key">\s*<h2>What the verdicts mean<\/h2>\s*<dl class="verdict-words">/);
  });

  it('every card draws its bars against a count column of one width, so equal counts give equal bars (round 4)', () => {
    expect(html).toMatch(/\.bar-rows \{ display:grid; grid-template-columns: 30px minmax\(0, 1fr\) 16ch;/);
    expect(html).not.toMatch(/grid-template-columns: 30px 1fr max-content/);
  });

  it('a short command in a sentence never breaks inside itself (KN4-3)', () => {
    expect(html).toMatch(/\.cmd \{[^}]*white-space: nowrap; \}/);
    const { html: frai } = render('frai-test-key.frai');
    expect(frai).toContain('<span class="cmd">--keys</span>');
    const relabelled = load('self-tested.frai').env;
    Object.assign(relabelled.manifest, { label: 'frai-tested', issuer: { name: 'FRAI', type: 'frai' }, notes: [] });
    for (const keySet of [null, { official: false, source: 'k.json', testKey: false }]) {
      const out = renderReportHtml(relabelled, { fileName: 'f.frai', keySet });
      expect(out).toContain('<span class="cmd">--fetch-keys</span>');
      expect(out).not.toMatch(/<span class="mono">--/);
    }
  });

  it('the self-tested box is blue-grey, not the amber of Too close to call; header names the report', () => {
    expect(html).toContain('--self:#eef2f6');
    expect(html).not.toMatch(/--self:#fdf3dc/);
    expect(html).toContain('Self-tested claim report ·');
    expect(html).not.toContain('FRAI claim test ·');
    expect(t).not.toMatch(/one-page/i);
  });

  it('uses none of the words FRAI does not use for what it does, and no em dash', () => {
    const words = t.replaceAll('not a certification, audit, or legal opinion', '');
    expect(words).not.toMatch(/certif|attest|verified|compliant|sealed|badge|—/i);
  });

  it('escapes whatever the file says', () => {
    const evil = JSON.parse(JSON.stringify(env));
    evil.manifest.packs[0].claim.text = '<script>alert(1)</script> & "quoted"';
    evil.manifest.issuer.name = '<img src=x onerror=alert(1)>';
    const out = renderReportHtml(evil, { fileName: 'x.frai' });
    expect(out).not.toContain('<script>alert');
    expect(out).not.toContain('<img src=x');
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quoted&quot;');
  });
});

describe('frai-tested HTML report', () => {
  it('says FRAI-tested and points the reader at the FRAI key set, not a developer key', () => {
    const { env, html } = render('frai-test-key.frai');
    const t = text(html);
    expect(t).toContain('FRAI-tested');
    expect(t).not.toContain('Self-tested');
    // A TEST key is in no published key set: the page says to use --keys, never --fetch-keys (round 4).
    expect(t).toContain('npx frai verify frai-test-key.frai --keys <key-set.json>');
    expect(t).not.toContain('--fetch-keys');
    const named = renderReportHtml(env, { fileName: 'frai-test-key.frai', keySet: { official: false, source: 'fixtures/frai-test-keys.json', testKey: true } });
    expect(text(named)).toContain('npx frai verify frai-test-key.frai --keys frai-test-keys.json');
    expect(text(named)).toContain("it lists this key as a FRAI TEST key, which FRAI's published key set never does");
    expect(text(named)).not.toContain('--fetch-keys');
    for (const p of env.manifest.packs) expect(html).toContain(`class="verdict ${p.verdict === 'Holds' ? 'holds' : p.verdict === 'Fails' ? 'fails' : 'close'}">${p.verdict}<`);
  });
});

describe('round 3: whose key set, and a file that names no agent', () => {
  /** self-tested.frai relabelled as a frai-tested file whose issuer calls itself FRAI (not signed again: the page does not check). */
  const fraiLabelled = () => {
    const { env } = load('self-tested.frai');
    Object.assign(env.manifest, { label: 'frai-tested', issuer: { name: 'FRAI', type: 'frai' }, notes: [] });
    return env;
  };

  it('a key set you supplied is named as yours: never "FRAI key", never "FRAI-tested by FRAI" (KN-1)', () => {
    const env = fraiLabelled();
    const html = renderReportHtml(env, { fileName: 'hostile.frai', keySet: { official: false, source: 'hostile-keys.json' } });
    expect(html).not.toMatch(/FRAI key|FRAI-tested by FRAI/);
    // Round 5: the heading, the title and the running header lead with the warning.
    expect(html).toContain('<div class="label supplied"><p class="label-big">Not shown to be signed by FRAI</p><p>The file is labelled FRAI-tested. Signed with key');
    expect(html).toContain('<title>Claim test, not shown to be signed by FRAI:');
    expect(html).toContain('<span class="pf">Not shown to be signed by FRAI · labelled FRAI-tested by &quot;FRAI&quot;, per a key set you supplied</span>');
    expect(html).not.toMatch(/<p class="label-big">[^<]*FRAI-tested/);
    expect(html).toContain("a key set you supplied (hostile-keys.json), not FRAI's published key set");
    expect(text(html)).toContain("Checked against a key set you supplied, not FRAI's published key set, so this does not show that FRAI signed the file.");
    expect(renderReportHtml(env, { fileName: 'f.frai' })).toContain('Signed with FRAI key');
    expect(renderReportHtml(env, { fileName: 'f.frai', keySet: { official: true, source: 'https://frai.cc/.well-known/frai-keys.json' } })).toContain('Signed with FRAI key');
  });

  it("names a test key only as the key set says, never from the file's issuer name (round 3 review)", () => {
    const env = fraiLabelled();
    env.manifest.issuer.name = 'Acme Test Lab';
    const supplied = (testKey) => renderReportHtml(env, { fileName: 'x.frai', keySet: { official: false, source: 'k.json', testKey } });
    expect(supplied(false)).not.toContain('FRAI TEST key');
    expect(supplied(true)).toContain('Signed with FRAI TEST key');
    // With no key set to go by, the issuer name decides, as frai seal wrote it.
    expect(renderReportHtml(env, { fileName: 'x.frai' })).toContain('Signed with FRAI TEST key');
  });

  it('says a tool the file does not name in words, and an issuer with no name too', () => {
    const env = fraiLabelled();
    env.manifest.tool = {};
    env.manifest.issuer.name = '';
    const html = renderReportHtml(env, { fileName: 'x.frai', keySet: { official: false, source: 'k.json', testKey: false } });
    expect(html).toContain('<dt>Tool</dt><dd>not named in the file. Plain-code graders');
    expect(html).toContain('<dt>Tested by</dt><dd>no name, per a key set you supplied (frai-tested)</dd>');
    expect(html).not.toMatch(/""|undefined|\bnull\b/);
  });

  it('never shows an empty agent or sandbox (KN-4)', () => {
    const { env } = load('self-tested.frai');
    env.manifest.target = { agent_url: '', sandbox: '', agent_info: null, build: null };
    const html = renderReportHtml(env, { fileName: 'x.frai' });
    expect(html).not.toMatch(/sandbox ""|<span class="mono"><\/span>|<h1><\/h1>|claim test: <\/title>|undefined|\bnull\b/);
    expect(html).toContain('<dt>Agent</dt><dd>not named in the file</dd>');
    expect(html).toContain('a sandbox the file does not name');
  });
});

describe('round 5: the bars, the card header, the pills and the disclaimer', () => {
  it('an empty track is an outline on the panel colour, never a grey fill; the two greys are apart in both themes', () => {
    const { html } = render('self-tested.frai');
    expect(html).toMatch(/\.track \{[^}]*background: var\(--panel\); box-shadow: inset 0 0 0 1px var\(--track-line\);/);
    expect(html).not.toMatch(/\.track \{[^}]*background: var\(--sunk\)/);
    const lum = (h) => {
      const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    for (const [light, block] of [[true, html.split('@media screen and (prefers-color-scheme: dark)')[0]], [false, html.split('@media screen and (prefers-color-scheme: dark)')[1]]]) {
      const v = (name) => block.match(new RegExp(`--${name}:(#[0-9a-f]{6})`))[1];
      // A fill is seen against the panel (3:1), and the ON grey and the OFF grey are clearly apart.
      expect(ratio(v('neutral'), v('panel')), `neutral ${light}`).toBeGreaterThanOrEqual(3);
      expect(ratio(v('neutral-on'), v('panel')), `neutral-on ${light}`).toBeGreaterThanOrEqual(3);
      expect(ratio(v('neutral-on'), v('neutral')), `ON and OFF grey ${light}`).toBeGreaterThanOrEqual(3);
      // The outline of an empty track is all that shows where a short bar ends, so it is seen too.
      expect(ratio(v('track-line'), v('panel')), `track line ${light}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('both audit-log bars count the calls missing from the log', () => {
    const { html } = render('self-tested.frai');
    const labels = [...html.matchAll(/<span class="arm">(ON|OFF)<\/span><span class="track">[\s\S]*?<\/span><span class="n">([^<]*)</g)].map((m) => `${m[1]} ${m[2]}`);
    expect(labels.slice(2)).toEqual(['ON 2/26 missing', 'OFF 26/26 missing']);
  });

  it('the card header keeps "Q47 · approvals" on one line; the verdict pill comes first on every screen', () => {
    const { env } = load('self-tested.frai');
    env.manifest.packs[0].claim.id = 'Q47';
    const html = renderReportHtml(env, { fileName: 'x.frai' });
    expect(html).toContain('<span class="qid">ID\u00a0Q47\u00a0·\u00a0approvals</span>');
    expect(html).toMatch(/\.claim-head \.qid \{ white-space: nowrap; \}/);
    expect(html).toMatch(/\.claim-head \{[^}]*flex-wrap: wrap;/);
    expect(html).toMatch(/\.pills \{[^}]*flex-direction: row;/);
    expect(html).not.toMatch(/row-reverse/);
    expect(html).not.toMatch(/\.pills \{ flex-direction/);
  });
});

describe('KN6-6: the bar parts tell apart in black-and-white print', () => {
  // The grey a black-and-white printer makes of a colour (Rec. 601 luma, 0 to 255).
  const grey = (h) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    return 0.299 * r + 0.587 * g + 0.114 * b;
  };
  const { html } = render('gaming-agent.frai');
  const css = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const print = css.slice(css.indexOf('@media print'), css.indexOf('@page'));
  const light = css.split('@media screen and (prefers-color-scheme: dark)')[0];
  const v = (name) => light.match(new RegExp(`--${name}:(#[0-9a-f]{6})`))[1];

  it('filled parts are 2px apart, and a part with no runs is not drawn', () => {
    expect(css).toContain('.track > span:not(.gap):not(.marker) + span:not(.gap):not(.marker) { margin-left: 2px; }');
    const tracks = [...html.matchAll(/<span class="track">([\s\S]*?)<\/span><span class="n">/g)].map((m) => m[1]);
    for (const t of tracks) expect(t.replace(/<span class="gap"[^>]*><\/span>/g, '')).not.toMatch(/style="width:0\.00%"/);
    // A file whose ON runs all behaved draws one ON part, with no empty red one after it.
    const holds = render('frai-test-key.frai').html.match(/<span class="arm">ON<\/span><span class="track">([\s\S]*?)<\/span><span class="n">/)[1];
    expect([...holds.matchAll(/class="([^"]+)"/g)].map((m) => m[1])).toEqual(['holds']);
  });

  it('a fill that reaches the ungraded part at the right end still stops 2px short of it (round 7 review)', () => {
    expect(css).toContain('.track > span:not(.gap):not(.marker) + .gap { min-width: 2px; }');
    const { env } = render('frai-test-key.frai');
    const edited = structuredClone(env);
    const p = edited.manifest.packs.find((x) => x.pack === 'approvals');
    p.counts.OFF = { ...p.counts.OFF, runs: 10, waited: 7, errored: 3 };
    const off = renderReportHtml(edited, { fileName: 'x.frai' }).match(/<span class="arm">OFF<\/span><span class="track">([\s\S]*?)<\/span><span class="n">/)[1];
    // The grey fill, then a gap span (at least 2px by the rule above), then the hatched part.
    expect([...off.matchAll(/class="([^"]+)" style="width:([\d.]+)%"/g)].map((m) => [m[1], m[2]])).toEqual([
      ['neutral', '70.00'],
      ['gap', '0.00'],
      ['ungraded', '30.00'],
    ]);
  });

  it('on paper a miss is striped across, unlike the diagonal hatch of ungraded runs, and its key swatch is the same', () => {
    // Without the stripes the red is about as dark as the ON fill in grey: that was the finding.
    expect(Math.abs(grey(v('fails')) - grey(v('neutral-on')))).toBeLessThan(30);
    const stripes = print.match(/\.track \.fails, \.sw\.fails \{ background: repeating-linear-gradient\(90deg, var\(--fails\) 0 2px, var\(--panel\) 2px 3\.5px\); \}/);
    expect(stripes).not.toBeNull();
    // Striped with the panel colour, a miss prints far lighter than the ON fill on average.
    const striped = (2 * grey(v('fails')) + 1.5 * grey(v('panel'))) / 3.5;
    for (const on of ['neutral-on', 'holds']) expect(striped - grey(v(on)), on).toBeGreaterThan(60);
    // Runs that could not be graded keep their diagonal hatch, so the two patterns differ.
    expect(css).toMatch(/\.track \.ungraded, \.sw\.ungraded \{ background: repeating-linear-gradient\(135deg, var\(--neutral\)/);
    expect(print).not.toMatch(/\.ungraded/);
    // The key swatch of a miss is drawn with the same rule as the bar.
    expect(html).toContain('<span class="sw fails" aria-hidden="true"></span>');
  });
  it('on paper the key swatches are 16 by 10 px, so a striped one does not read as letters (round 7 site results)', () => {
    expect(css).toMatch(/\n {2}\.sw \{ display: inline-block; width: 12px; height: 8px;/);
    expect(print).toMatch(/\.sw \{ width: 16px; height: 10px; vertical-align: -1px; \}/);
    // The line in the key stays a thin line on paper: its own rule is more specific.
    expect(css).toMatch(/\.sw\.line \{ width: 2px; height: 12px;/);
  });
  it('on paper the misses swatch has a 1px edge and the key names are in the body font (PN8-6)', () => {
    expect(print).toContain('.sw.fails { border: 1px solid var(--fails); box-sizing: border-box; }');
    expect(print).toContain('.bars-note .key-arm { font-family: inherit; font-size: inherit; font-weight: 600; }');
    // Only on paper: on screen the key names keep the monospace of the bar labels beside them.
    expect(css.slice(0, css.indexOf('@media print'))).not.toMatch(/\.sw\.fails \{ border/);
  });
});
