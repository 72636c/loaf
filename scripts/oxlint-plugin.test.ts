import { spawnSync } from 'node:child_process';
import {
  globSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';
import { describe, expect, it } from 'vitest';

import plugin from './oxlint-plugin.ts';

RuleTester.describe = describe;
RuleTester.it = it;

new RuleTester().run(
  'no-unnecessary-template',
  plugin.rules['no-unnecessary-template'],
  {
    valid: [
      'export const interpolation = `hello ${name}`;',
      'export const tagged = tag`hello`;',
      'export const multiline = `hello\nworld`;',
      "export const apostrophe = `it's fine`;",
      "export const escapedApostrophe = `it\\'s fine`;",
    ],
    invalid: [
      {
        code: 'export const plain = `hello`;',
        output: "export const plain = 'hello';",
        errors: 1,
      },
      {
        code: 'export const escaped = `a\\`b \\${c} \\\\path`;',
        output: "export const escaped = 'a`b ${c} \\\\path';",
        errors: 1,
      },
      {
        code: 'export const escapedDollarAfterBackslash = `a\\\\$b`;',
        output: "export const escapedDollarAfterBackslash = 'a\\\\$b';",
        errors: 1,
      },
      {
        code: 'export const doubleQuote = `"hello"`;',
        output: 'export const doubleQuote = \'"hello"\';',
        errors: 1,
      },
      {
        code: 'export const slashQuote = `\\\\"`;',
        output: "export const slashQuote = '\\\\\"';",
        errors: 1,
      },
      {
        code: 'export const controls = `\\0\\v`;',
        output: "export const controls = '\\u0000\\u000b';",
        errors: 1,
      },
      {
        code: 'export function directive() { `use strict`; return this; }',
        output: "export function directive() { ('use strict'); return this; }",
        errors: 1,
      },
      {
        filename: 'example.ts',
        code: 'export type Greeting = `hello`;',
        output: "export type Greeting = 'hello';",
        errors: 1,
      },
    ],
  },
);

const root = resolve(import.meta.dirname, '..');
const oxlint = new URL(
  './bin/oxlint',
  import.meta.resolve('oxlint/package.json'),
).href;

it('loads the rule across Oxlint configurations', ({ onTestFinished }) => {
  const cwd = mkdtempSync(join(tmpdir(), 'loaf-oxlint-'));
  onTestFinished(() => rmSync(cwd, { recursive: true }));

  const configs = globSync('**/oxlint.config.ts', {
    cwd: root,
    exclude: ['**/node_modules/**'],
  });
  expect(configs.length, 'No Oxlint configurations found').not.toBe(0);

  for (const config of configs) {
    const files = [
      { path: join(cwd, 'first.js'), input: '`hello`', output: "'hello'" },
      { path: join(cwd, 'second.js'), input: '`goodbye`', output: "'goodbye'" },
    ];
    for (const file of files) {
      writeFileSync(file.path, `export const message = ${file.input};\n`);
    }
    const args = [
      '--entry-url',
      oxlint,
      '--config',
      join(root, config),
      '--threads=1',
      '--fix',
      ...files.map((file) => file.path),
    ];
    const fix = spawnSync(process.execPath, args, {
      cwd: root,
      encoding: 'utf8',
    });
    expect(fix.status, fix.stderr || fix.stdout).toBe(0);
    for (const file of files) {
      expect(readFileSync(file.path, 'utf8')).toBe(
        `export const message = ${file.output};\n`,
      );
    }
  }
});
