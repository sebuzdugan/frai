import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';

import {
  getGlobalApiKey,
  getLocalApiKey,
  hasGlobalApiKey,
  hasLocalApiKey,
  setGlobalApiKey,
  setLocalApiKey
} from './key-store.js';
import { resolveGlobalConfigPath, resolveLocalEnvPath } from './paths.js';

describe('config key store', () => {
  let tmpCwd;
  let tmpHome;

  beforeEach(() => {
    tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-cwd-'));
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-home-'));
  });

  afterEach(() => {
    fs.rmSync(tmpCwd, { recursive: true, force: true });
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });

  it('handles local env api key lifecycle', () => {
    expect(hasLocalApiKey(tmpCwd)).toBe(false);
    expect(getLocalApiKey(tmpCwd)).toBeNull();

    setLocalApiKey('test-key', tmpCwd);

    expect(hasLocalApiKey(tmpCwd)).toBe(true);
    expect(getLocalApiKey(tmpCwd)).toBe('test-key');

    const envPath = resolveLocalEnvPath(tmpCwd);
    const content = fs.readFileSync(envPath, 'utf8');
    expect(content).toContain('OPENAI_API_KEY=test-key');
  });

  it('handles global config api key lifecycle', () => {
    expect(hasGlobalApiKey(tmpHome)).toBe(false);
    expect(getGlobalApiKey(tmpHome)).toBeNull();

    setGlobalApiKey('global-key', tmpHome);

    expect(hasGlobalApiKey(tmpHome)).toBe(true);
    expect(getGlobalApiKey(tmpHome)).toBe('global-key');

    const configPath = resolveGlobalConfigPath(tmpHome);
    const content = fs.readFileSync(configPath, 'utf8');
    expect(JSON.parse(content).OPENAI_API_KEY).toBe('global-key');
  });

  describe('a .env that holds other settings', () => {
    const save = (before, key = 'new-key') => {
      const file = resolveLocalEnvPath(tmpCwd);
      fs.writeFileSync(file, before);
      setLocalApiKey(key, tmpCwd);
      expect(getLocalApiKey(tmpCwd)).toBe(key);
      expect(fs.readdirSync(tmpCwd)).toEqual(['.env']);
      return fs.readFileSync(file, 'utf8');
    };

    it.each([
      ['adds the line', 'DB_URL=x\n# note\n\nLAST=1\n', 'DB_URL=x\n# note\n\nLAST=1\nOPENAI_API_KEY=new-key\n'],
      ['adds it after a last line with no line end', 'DB_URL=x', 'DB_URL=x\nOPENAI_API_KEY=new-key\n'],
      ['adds it with the line ends of the file', 'A=1\r\nB=2\r\n', 'A=1\r\nB=2\r\nOPENAI_API_KEY=new-key\r\n'],
      ['adds it to an empty file', '', 'OPENAI_API_KEY=new-key\n'],
      ['replaces only the value', 'A=1\n  export OPENAI_API_KEY = old  # work key\nB="x y"\n', 'A=1\n  export OPENAI_API_KEY = new-key  # work key\nB="x y"\n'],
      ['keeps the quotes', "A=1\r\nOPENAI_API_KEY='old'\r\nB=2", "A=1\r\nOPENAI_API_KEY='new-key'\r\nB=2"],
      ['keeps backtick quotes, and reads the key back without them', 'OPENAI_API_KEY=`old`\n', 'OPENAI_API_KEY=`new-key`\n'],
      ['fills an empty value before a comment, so a shell reads it too', 'OPENAI_API_KEY= # your key\nOPENAI_API_KEY=# your key\n', 'OPENAI_API_KEY=new-key # your key\nOPENAI_API_KEY=new-key # your key\n'],
      ['fills an empty value, never the next line', 'OPENAI_API_KEY=\nB=2\n', 'OPENAI_API_KEY=new-key\nB=2\n'],
      ['replaces every line that sets it, as readers differ on which one counts', 'OPENAI_API_KEY=a\nB=2\nOPENAI_API_KEY=b\n', 'OPENAI_API_KEY=new-key\nB=2\nOPENAI_API_KEY=new-key\n'],
      ['leaves a commented key and other names alone', '# OPENAI_API_KEY=old\nMY_OPENAI_API_KEY=m\nOPENAI_API_KEY_2=n\n', '# OPENAI_API_KEY=old\nMY_OPENAI_API_KEY=m\nOPENAI_API_KEY_2=n\nOPENAI_API_KEY=new-key\n'],
      ['leaves text inside a value of several lines alone', 'NOTE="one\nOPENAI_API_KEY=not this\ntwo"\nOPENAI_API_KEY=old\n', 'NOTE="one\nOPENAI_API_KEY=not this\ntwo"\nOPENAI_API_KEY=new-key\n'],
      ['reads past a byte order mark', '\uFEFFOPENAI_API_KEY=old\nB=2\n', '\uFEFFOPENAI_API_KEY=new-key\nB=2\n'],
    ])('%s', (_, before, after) => expect(save(before)).toBe(after));

    it('writes a key with $ signs as it is, and keeps bytes that are not UTF-8', () => {
      expect(save('OPENAI_API_KEY=old\n', 'a$&b$1$$')).toBe('OPENAI_API_KEY=a$&b$1$$\n');
      const file = resolveLocalEnvPath(tmpCwd);
      const latin1 = Buffer.concat([Buffer.from('NAME=caf'), Buffer.from([0xe9]), Buffer.from('\nOPENAI_API_KEY=')]);
      fs.writeFileSync(file, Buffer.concat([latin1, Buffer.from('old\n')]));
      setLocalApiKey('new-key', tmpCwd);
      expect(fs.readFileSync(file).equals(Buffer.concat([latin1, Buffer.from('new-key\n')]))).toBe(true);
    });

    it('refuses what it cannot save safely, and changes nothing', () => {
      const file = resolveLocalEnvPath(tmpCwd);
      const utf16 = Buffer.from('A=1\n', 'utf16le');
      fs.writeFileSync(file, utf16);
      expect(() => setLocalApiKey('new-key', tmpCwd)).toThrow('.env is not plain text');
      expect(fs.readFileSync(file).equals(utf16)).toBe(true);
      fs.writeFileSync(file, 'A=1\n');
      for (const key of ['a\nB=2', 'a b', 'a#b']) expect(() => setLocalApiKey(key, tmpCwd)).toThrow('API key must be one word');
      expect(fs.readFileSync(file, 'utf8')).toBe('A=1\n');
    });

    it.skipIf(process.platform === 'win32')('keeps the permissions, and a new file is for its owner only', () => {
      const file = resolveLocalEnvPath(tmpCwd);
      const mode = () => (fs.statSync(file).mode & 0o777).toString(8);
      setLocalApiKey('k', tmpCwd);
      expect(mode()).toBe('600');
      for (const m of [0o600, 0o640, 0o644]) {
        fs.chmodSync(file, m);
        setLocalApiKey('new-key', tmpCwd);
        expect(mode()).toBe(m.toString(8));
      }
    });

    it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('leaves a read-only .env alone, and saves in a folder it cannot add files to', () => {
      const file = resolveLocalEnvPath(tmpCwd);
      fs.writeFileSync(file, 'A=1\n', { mode: 0o400 });
      expect(() => setLocalApiKey('new-key', tmpCwd)).toThrow('EACCES');
      expect(fs.readFileSync(file, 'utf8')).toBe('A=1\n');
      fs.chmodSync(file, 0o600);
      fs.chmodSync(tmpCwd, 0o500);
      try {
        setLocalApiKey('new-key', tmpCwd);
      } finally {
        fs.chmodSync(tmpCwd, 0o700);
      }
      expect(fs.readFileSync(file, 'utf8')).toBe('A=1\nOPENAI_API_KEY=new-key\n');
    });

    it.skipIf(process.platform === 'win32')('follows a symlink, also one whose file is not there yet', () => {
      const file = resolveLocalEnvPath(tmpCwd);
      const real = path.join(tmpHome, 'shared.env');
      fs.symlinkSync(real, file);
      setLocalApiKey('first', tmpCwd);
      expect(fs.readFileSync(real, 'utf8')).toBe('OPENAI_API_KEY=first\n');
      fs.writeFileSync(real, 'A=1\n');
      setLocalApiKey('new-key', tmpCwd);
      expect(fs.lstatSync(file).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(real, 'utf8')).toBe('A=1\nOPENAI_API_KEY=new-key\n');
      expect([fs.readdirSync(tmpCwd), fs.readdirSync(tmpHome)]).toEqual([['.env'], ['shared.env']]);
      // A link to a link whose file is not there yet: both links stay.
      fs.rmSync(real);
      fs.symlinkSync('later.env', real);
      setLocalApiKey('third', tmpCwd);
      expect([file, real].map((f) => fs.lstatSync(f).isSymbolicLink())).toEqual([true, true]);
      expect(fs.readFileSync(path.join(tmpHome, 'later.env'), 'utf8')).toBe('OPENAI_API_KEY=third\n');
      fs.rmSync(path.join(tmpHome, 'later.env'));
      fs.symlinkSync(real, path.join(tmpHome, 'later.env'));
      expect(() => setLocalApiKey('fourth', tmpCwd)).toThrow('leads back to itself');
    });
  });

  it('the global config takes the same keys as .env: trimmed, one word', () => {
    setGlobalApiKey(' global-key\n', tmpHome);
    expect(JSON.parse(fs.readFileSync(resolveGlobalConfigPath(tmpHome), 'utf8'))).toEqual({ OPENAI_API_KEY: 'global-key' });
    expect(() => setGlobalApiKey('a b', tmpHome)).toThrow('API key must be one word');
    expect(getGlobalApiKey(tmpHome)).toBe('global-key');
  });

  it('the global config keeps its other settings, and one that cannot be read is not replaced', () => {
    const file = setGlobalApiKey('first', tmpHome);
    fs.writeFileSync(file, JSON.stringify({ theme: 'dark', OPENAI_API_KEY: 'old', nested: { a: 1 } }));
    setGlobalApiKey('new-key', tmpHome);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ theme: 'dark', OPENAI_API_KEY: 'new-key', nested: { a: 1 } });
    for (const text of ['{ "theme": "dark", }', '["a"]']) {
      fs.writeFileSync(file, text);
      expect(() => setGlobalApiKey('new-key', tmpHome)).toThrow(`${file} is not a JSON object, so it was left as it is`);
      expect(fs.readFileSync(file, 'utf8')).toBe(text);
    }
    fs.writeFileSync(file, '');
    setGlobalApiKey('new-key', tmpHome);
    expect(getGlobalApiKey(tmpHome)).toBe('new-key');
    expect(fs.readdirSync(path.dirname(file))).toEqual([path.basename(file)]);
  });
});
