/// <reference types="node" />
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { generateDefaultPolicyFile, generatePolicyScript } from './githubActionsExport';
import { DEFAULT_POLICY, parsePolicyDocument } from './policyCheck';

const repoRoot = process.cwd();
const tempDirectories: string[] = [];

function makeTempDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'iac-webapps-policy-'));
  tempDirectories.push(directory);
  return directory;
}

function runNode(args: string[], cwd = repoRoot) {
  return spawnSync(process.execPath, args, { cwd, encoding: 'utf8' });
}

afterAll(() => {
  for (const directory of tempDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('Node policy CLI end to end', () => {
  it('runs the repository CLI against checked-in fixtures', () => {
    const failing = runNode([
      'scripts/policy-check.mjs',
      '--plan',
      'examples/plans/noncompliant-plan.json',
      '--policy',
      'iac-policy.json',
      '--format',
      'markdown',
    ]);
    expect(failing.status).toBe(1);
    expect(failing.stdout).toContain('**Result:** FAIL');
    expect(failing.stdout).toContain('TF-SEC-002');
    expect(failing.stdout).toContain('TF-SEC-001');

    const passing = runNode([
      'scripts/policy-check.mjs',
      '--plan',
      'examples/plans/compliant-plan.json',
      '--policy',
      'iac-policy.json',
      '--format',
      'json',
    ]);
    expect(passing.status).toBe(0);
    const report = JSON.parse(passing.stdout) as { passed: boolean; findings: unknown[] };
    expect(report.passed).toBe(true);
    expect(report.findings).toEqual([]);
  });

  it('prints usage for --help', () => {
    const help = runNode(['scripts/policy-check.mjs', '--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('Usage: node <policy-check-script> --plan <plan.json>');
  });

  it('keeps the checked-in default policy in sync with the generated default', () => {
    const checkedIn = readFileSync(join(repoRoot, 'iac-policy.json'), 'utf8');
    expect(JSON.parse(checkedIn)).toEqual(DEFAULT_POLICY);
    expect(generateDefaultPolicyFile()).toBe(checkedIn);
    expect(parsePolicyDocument(checkedIn).failOn).toEqual(['critical']);
  });

  it('runs the generated self-contained .mts script from a repository without a package.json', () => {
    const directory = makeTempDirectory();
    const scriptsDirectory = join(directory, 'scripts');
    // Create scripts/ inside the temp directory.
    const generatedScript = generatePolicyScript();
    const planPath = join(directory, 'plan.json');
    const policyPath = join(directory, 'iac-policy.json');
    writeFileSync(policyPath, generateDefaultPolicyFile(), 'utf8');
    writeFileSync(
      planPath,
      readFileSync(join(repoRoot, 'examples/plans/noncompliant-plan.json'), 'utf8'),
      'utf8',
    );
    // Write the script as scripts/iac-policy-check.mts.
    mkdirSync(scriptsDirectory, { recursive: true });
    writeFileSync(join(scriptsDirectory, 'iac-policy-check.mts'), generatedScript, 'utf8');

    const failing = runNode(
      [
        'scripts/iac-policy-check.mts',
        '--plan',
        'plan.json',
        '--policy',
        'iac-policy.json',
        '--format',
        'markdown',
        '--output',
        'policy-report.md',
      ],
      directory,
    );
    expect(failing.status).toBe(1);
    expect(failing.stdout).toContain('**Result:** FAIL');
    const written = readFileSync(join(directory, 'policy-report.md'), 'utf8');
    expect(written).toBe(failing.stdout);

    writeFileSync(
      planPath,
      readFileSync(join(repoRoot, 'examples/plans/compliant-plan.json'), 'utf8'),
      'utf8',
    );
    const passing = runNode(
      ['scripts/iac-policy-check.mts', '--plan', 'plan.json', '--policy', 'iac-policy.json'],
      directory,
    );
    expect(passing.status).toBe(0);
    expect(passing.stdout).toContain('**Result:** PASS');
  });
});
