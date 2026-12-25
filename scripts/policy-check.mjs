#!/usr/bin/env node
// Local CLI wrapper around src/utils/policyCheck.ts.
// Requires Node.js 24+ (runs the TypeScript check via built-in type stripping).

import { readFile, stat, writeFile } from 'node:fs/promises';
import { runPolicyCli } from '../src/utils/policyCheck.ts';

const io = {
  async readText(path, maxBytes) {
    const info = await stat(path);
    if (!info.isFile()) {
      throw new Error(`Not a regular file: ${path}`);
    }
    if (info.size > maxBytes) {
      throw new Error(`File exceeds maximum size of ${maxBytes} bytes: ${path}`);
    }
    return readFile(path, 'utf8');
  },
  async writeText(path, content) {
    await writeFile(path, content, 'utf8');
  },
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

process.exitCode = await runPolicyCli(process.argv.slice(2), io);
