import { spawnSync } from 'node:child_process';

const files = spawnSync(
  'git',
  [
    '-c',
    'core.quotePath=false',
    'ls-files',
    '--cached',
    '--exclude-standard',
    '--others',
    '--',
    '*.sh',
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
);

if (files.error) throw files.error;
if (files.status !== 0) process.exit(files.status ?? 1);

const check = spawnSync('shellcheck', ['--files-from=-'], {
  input: files.stdout,
  stdio: ['pipe', 'inherit', 'inherit'],
});

if (check.error) throw check.error;
if (check.status !== 0) process.exit(check.status ?? 1);
