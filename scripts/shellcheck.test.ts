import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';

const script = join(import.meta.dirname, 'shellcheck.ts');

it('fails when Git cannot list files', (t) => {
  const env = { GIT_CONFIG_COUNT: '1' };

  const result = spawnSync(process.execPath, [script], { env, encoding: 'utf8' });

  t.assert.notEqual(result.status, 0);
  t.assert.match(result.stderr, /missing config key GIT_CONFIG_KEY_0/);
});

it(`checks untracked .sh files`, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'loaf-shellcheck-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const init = spawnSync('git', ['init', '-q'], { cwd, encoding: 'utf8' });
  t.assert.equal(init.status, 0, init.stderr);

  writeFileSync(join(cwd, `example.sh`), '#!/bin/sh\necho $value\n');

  const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' });

  t.assert.equal(result.status, 1, result.stderr);
  t.assert.match(result.stdout, /SC2086/);
});
