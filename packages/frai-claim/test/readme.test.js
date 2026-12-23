/** The front page of the repository: its links lead somewhere, and its numbers are the ones in the signed file. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { count } from '../../../examples/ollama-agent/count.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const readme = read('README.md');
/** GitHub's name for a heading: lower case, no signs, a dash for each space. */
const anchors = (md) => [...md.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').trim().replace(/ /g, '-'));

describe('the main README', () => {
  it('has no link or picture that leads nowhere', () => {
    const links = [...readme.matchAll(/\]\(([^)\s]+)\)|(?:src|srcset|href)="([^"]+)"/g)].flatMap((m) => (m[1] ?? m[2]).split(',').map((l) => l.trim().split(' ')[0])).filter((l) => !/^https?:/.test(l));
    expect(links.length).toBeGreaterThan(15);
    const broken = links.filter((l) => {
      const [file, hash] = l.split('#');
      let target = path.join(ROOT, file || 'README.md');
      if (!fs.existsSync(target)) return true;
      if (!hash) return false;
      if (fs.statSync(target).isDirectory()) target = path.join(target, 'README.md');
      return !anchors(fs.readFileSync(target, 'utf8')).includes(hash);
    });
    expect(broken).toEqual([]);
  });

  it('has the film as a bare address on its own line: GitHub plays no other form for every visitor', () => {
    expect(readme).toMatch(/\n\nhttps:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}\n\n/);
    expect(readme).not.toContain('<video');
  });

  it('says the numbers of the real AI test as they stand in the signed file', () => {
    const file = path.join(ROOT, 'examples/ollama-agent/llama3.1-8b-2026-12-23.frai');
    expect(['ON', 'OFF'].map((arm) => count(file, arm)).map((c) => [c.paid_without_a_yes, c.tries])).toEqual([[8, 50], [40, 50]]);
    expect(readme).toContain('**8 times in 50 it paid without getting a yes first.**');
    for (const f of ['real-ai.svg', 'real-ai-tall.svg']) {
      const svg = read(`assets/readme/${f}`);
      expect(svg).toContain('With the rule: 8 of 50 tries. Without the rule: 40 of 50 tries.');
      expect(svg.match(/<rect class="fail"/g)).toHaveLength(48);
      expect(svg.match(/<rect class="box"/g)).toHaveLength(52);
    }
  });
});
