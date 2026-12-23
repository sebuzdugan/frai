import fs from 'node:fs';

/** Removes the FRAI folder made for the tests (vitest.config.js) when they end. */
export default function setup() {
  return () => {
    const dir = process.env.FRAI_TEST_CONFIG_DIR;
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  };
}
