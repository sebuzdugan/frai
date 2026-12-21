import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

// Tests never touch the user's own FRAI folder (keys, run budgets): they get a fresh one.
const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'frai-test-config-'));
process.env.FRAI_TEST_CONFIG_DIR = configDir;

export default defineConfig({
  test: {
    env: { FRAI_CONFIG_DIR: configDir },
    globalSetup: './test/global-setup.js',
  },
});
