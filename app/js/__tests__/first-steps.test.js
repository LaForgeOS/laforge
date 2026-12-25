// @vitest-environment node
/**
 * What someone who just cloned the repository meets first: what README.md
 * and SECURITY.md say, the commands they name, and the documents and
 * licenses the code speaks of. Nothing else in the suite reads these.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

// These start programs (node, git), which a busy computer keeps waiting.
vi.setConfig({ testTimeout: 30000 });

const ROOT = path.resolve(__dirname, '..', '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const json = (p) => JSON.parse(read(p));

describe('what the repository says about itself', () => {
  it('does not promise the backend\'s code, which stays private', () => {
    expect(fs.existsSync(path.join(ROOT, 'supabase', 'functions'))).toBe(false);
    expect(read('README.md')).toMatch(/hosted backend[^\n]*stays private/);
    expect(read('README.md')).not.toMatch(/not in this repository yet/);
    expect(read('SECURITY.md')).not.toMatch(/functions in this repository/);
  });

  it('says what a copy you run yourself can do without an account', () => {
    expect(read('README.md')).toMatch(/web app signs in to La Forge's live service/);
    expect(read('README.md')).toMatch(/With no account, use the desktop app/);
  });

  it('names what the commands need besides: the test browsers, and Xcode\'s tools', () => {
    expect(read('README.md')).toContain('npx playwright install');
    expect(read('README.md')).toContain('xcode-select --install');
  });
});
