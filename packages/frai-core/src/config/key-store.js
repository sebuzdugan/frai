import { randomBytes } from 'crypto';
import fs from 'fs';
import path from 'path';

import { resolveGlobalConfigDir, resolveGlobalConfigPath, resolveLocalEnvPath } from './paths.js';

const ensureDir = (dirPath) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  }
};

const sanitizeValue = (value) => {
  if (!value) return null;
  return value.trim().replace(/^['"]|['"]$/g, '');
};

// One setting of a .env file, read as dotenv reads it: an optional "export", the name, and a value that
// is quoted (over several lines too) or runs to a # or the end of the line. Groups: all before the
// value, the name, the value.
const ENV_SETTING = /^(\s*(?:export\s+)?([\w.-]+)(?:[ \t]*=[ \t]*|:[ \t]+))('(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`|[^#\r\n]+)?[ \t]*(?:#.*)?$/gm;

/** The text as it is with `key` as the value of OPENAI_API_KEY, on the lines that set it or on a new last line. */
const withApiKey = (text, key) => {
  let found = false;
  const changed = text.replace(ENV_SETTING, (line, before, name, value = '') => {
    if (name !== 'OPENAI_API_KEY') return line;
    found = true;
    const old = value.trimEnd();
    const quote = /^(['"`]).*\1$/s.test(old) ? old[0] : '';
    return `${before}${quote}${key}${quote}${line.slice(before.length + old.length)}`;
  });
  if (found) return changed;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return `${text}${text && !text.endsWith('\n') ? eol : ''}OPENAI_API_KEY=${key}${eol}`;
};

/** The file a path stands for: a symlink is followed, also when the file it names is not there yet. */
const realFile = (file) => {
  if (fs.existsSync(file)) return fs.realpathSync(file);
  const link = fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink();
  return link ? path.resolve(path.dirname(file), fs.readlinkSync(file)) : file;
};

/**
 * Writes the whole file or nothing: to a temp file beside it, then a rename. An existing file keeps
 * its owner and permissions; a new one can be read by its owner only.
 */
const replaceFile = (target, bytes) => {
  const old = fs.statSync(target, { throwIfNoEntry: false });
  // A read-only file stays as it is, though a rename could replace it.
  if (old) fs.accessSync(target, fs.constants.W_OK);
  const temp = `${target}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx' });
    if (old) {
      const made = fs.statSync(temp);
      if (made.uid !== old.uid || made.gid !== old.gid) fs.chownSync(temp, old.uid, old.gid);
      fs.chmodSync(temp, old.mode & 0o777);
    }
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    // No right to add a file here or to keep the owner, or a file mounted on its own: write in place.
    if (!old || !['EACCES', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
    fs.writeFileSync(target, bytes);
  }
};

export const hasLocalApiKey = (cwd = process.cwd()) => fs.existsSync(resolveLocalEnvPath(cwd));

export const getLocalApiKey = (cwd = process.cwd()) => {
  const envPath = resolveLocalEnvPath(cwd);
  if (!fs.existsSync(envPath)) return null;
  const content = fs.readFileSync(envPath, 'utf8');
  const setting = [...content.matchAll(ENV_SETTING)].find(([, , name]) => name === 'OPENAI_API_KEY');
  return setting ? sanitizeValue(setting[3]) : null;
};

export const setLocalApiKey = (key, cwd = process.cwd()) => {
  if (!key) throw new Error('API key is required');
  const value = sanitizeValue(key);
  // Anything else would be read back as another key, or as another setting.
  if (!value || /[\s#'"`]/.test(value)) throw new Error('API key must be one word, without spaces, quotes or #');
  const envPath = resolveLocalEnvPath(cwd);
  const target = realFile(envPath);
  const bytes = fs.existsSync(target) ? fs.readFileSync(target) : Buffer.alloc(0);
  if (bytes.includes(0)) throw new Error(`${envPath} is not plain text (it may be UTF-16), so it was left as it is`);
  // Bytes that are not UTF-8 are kept as they are.
  const encoding = Buffer.from(bytes.toString('utf8')).equals(bytes) ? 'utf8' : 'latin1';
  replaceFile(target, Buffer.from(withApiKey(bytes.toString(encoding), value), encoding));
  return envPath;
};

export const hasGlobalApiKey = (homeDir = process.env.HOME || process.env.USERPROFILE) =>
  fs.existsSync(resolveGlobalConfigPath(homeDir));

export const getGlobalApiKey = (homeDir = process.env.HOME || process.env.USERPROFILE) => {
  const configPath = resolveGlobalConfigPath(homeDir);
  if (!fs.existsSync(configPath)) return null;
  const content = fs.readFileSync(configPath, 'utf8');
  try {
    const parsed = JSON.parse(content);
    return sanitizeValue(parsed.OPENAI_API_KEY);
  } catch {
    return null;
  }
};

export const setGlobalApiKey = (key, homeDir = process.env.HOME || process.env.USERPROFILE) => {
  if (!key) throw new Error('API key is required');
  const configDir = resolveGlobalConfigDir(homeDir);
  ensureDir(configDir);
  const configPath = resolveGlobalConfigPath(homeDir);
  const target = realFile(configPath);
  const content = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  let settings = {};
  if (content.trim()) {
    try {
      settings = JSON.parse(content);
    } catch {
      settings = null;
    }
    if (settings === null || typeof settings !== 'object' || Array.isArray(settings)) {
      throw new Error(`${configPath} is not a JSON object, so it was left as it is. Fix or remove it, then try again`);
    }
  }
  replaceFile(target, JSON.stringify({ ...settings, OPENAI_API_KEY: key }, null, 2));
  return configPath;
};
