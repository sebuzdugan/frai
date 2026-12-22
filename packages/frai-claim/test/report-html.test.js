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
const text = (html) => html.replace(/<style>[\s\S]*?<\/style>/, '').replace(/<wbr>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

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
    expect(t).toContain('Grey: OFF runs that waited. The test sees the control when fewer than 50% of the graded OFF runs wait (the line).');
    expect(t).not.toContain('Hatched');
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
    expect(approvals[0]).toEqual(['ON', ['neutral-on', 'fails', 'ungraded']]);
    expect(approvals[1]).toEqual(['OFF', ['neutral', 'ungraded']]);
    // No OFF run was graded, so there is no line to draw.
    expect(tctc.match(/<span class="arm">OFF<\/span><span class="track">[\s\S]*?<\/span><span class="n">/)[0]).not.toContain('marker');
    expect(trackClasses(tctc).flatMap(([, c]) => c)).not.toContain('close');
    expect(text(tctc)).toContain('Hatched: runs that could not be graded.');
    expect(tctc).toMatch(/\.track \.ungraded \{ background: repeating-linear-gradient/);
  });
  it('E: light --muted is #6c6b65 (4.77:1 on the code background); dark stays #8f8e88', () => {
    expect(html).toContain('--muted:#6c6b65;');
    expect(html).toContain('--muted:#8f8e88;');
  });
  it('UI 2: the bars, their note and the counts stay together on paper; the note is inside the bars', () => {
    expect(html).toMatch(/<div class="bars-block">\s*<div class="bars"><div class="bar-rows"[\s\S]*?<p class="bars-note">[^<]*<\/p><\/div>\s*<ul class="counts">/);
    expect(html).toMatch(/\.bars-block \{ break-inside: avoid; page-break-inside: avoid; \}/);
  });
  it('UI 5: the re-check command breaks only at spaces; only the file name and key ID may break anywhere', () => {
    expect(html).toMatch(/pre \{[^}]*white-space: pre-wrap; overflow-wrap: normal; word-break: normal;/);
    expect(html).toContain(`<pre>npx frai verify <span class="brk">self-tested.frai</span> --expect-key <span class="brk">${env.manifest.key_id}</span></pre>`);
    expect(html).toMatch(/@media \(max-width: 480px\) \{\s*table\.glance, table\.glance tbody, table\.glance td \{ display: block; \}/);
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
    expect(t).toContain(`npx frai verify frai-test-key.frai --fetch-keys`);
    for (const p of env.manifest.packs) expect(html).toContain(`class="verdict ${p.verdict === 'Holds' ? 'holds' : p.verdict === 'Fails' ? 'fails' : 'close'}">${p.verdict}<`);
  });
});
