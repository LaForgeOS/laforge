import { defineConfig } from 'vitest/config';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// The Codespaces image gives /tmp a default ACL that overrides the process
// umask. Keep test fixtures private and exercise normal file creation modes.
if (process.env.CODESPACES === 'true' && process.platform === 'linux') {
  const tmp = join(homedir(), '.laforge-test-tmp');
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  process.env.TMPDIR = tmp;
}

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    include: [
      'app/js/__tests__/**/*.test.js',
      'desktop/**/*.test.js',
      'workers/**/*.test.js',
    ],
    setupFiles: ['app/js/__tests__/setup.js'],
    coverage: {
      provider: 'v8',
      include: ['app/js/lib/**/*.js'],
      reporter: ['text', 'html', 'json-summary'],
    },
  },
});
