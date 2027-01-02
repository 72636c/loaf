import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

const script = join(import.meta.dirname, 'shellcheck.ts');

it('fails when Git cannot list files', () => {
  const env = { GIT_CONFIG_COUNT: '1' };

  const result = spawnSync(process.execPath, [script], {
    env,
    encoding: 'utf8',
  });

  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('missing config key GIT_CONFIG_KEY_0');
});

it('checks untracked .sh files', ({ onTestFinished }) => {
  const cwd = mkdtempSync(join(tmpdir(), 'loaf-shellcheck-'));
  onTestFinished(() => rmSync(cwd, { recursive: true }));

  const init = spawnSync('git', ['init', '-q'], { cwd, encoding: 'utf8' });
  expect(init.status, init.stderr).toBe(0);

  writeFileSync(join(cwd, 'example.sh'), '#!/bin/sh\necho $value\n');

  const result = spawnSync(process.execPath, [script], {
    cwd,
    encoding: 'utf8',
  });

  expect(result.status, result.stderr).toBe(1);
  expect(result.stdout).toContain('SC2086');
});
