/**
 * Plan Preview → GitHub Actions export.
 *
 * Generates a plan-only pull-request workflow and a Markdown plan summary that
 * can be committed or pasted into a PR. The workflow runs the real
 * `terraform plan` / `tofu plan` in CI, never applies changes, renders the
 * plan as JSON and runs the bundled PagerWesi-style policy check, writes the
 * summary to the job summary, and updates a sticky PR comment.
 *
 * Everything is generated client-side: no credentials are embedded and all
 * actions are pinned to commit SHAs.
 */

import type { TerraformFile } from '../types';
import { formatPlanMarkdown } from './planDiff';
import type { PlanDiff, PlanTool } from './planDiff';
import { DEFAULT_POLICY, evaluatePlanDiff, formatPolicyMarkdown } from './policyCheck';
import policyCheckSource from './policyCheck.ts?raw';

export const PLAN_WORKFLOW_PATH = '.github/workflows/terraform-plan.yml';
export const PLAN_SUMMARY_PATH = 'plan-summary.md';
export const POLICY_SCRIPT_PATH = 'scripts/iac-policy-check.mts';
export const POLICY_FILE_PATH = 'iac-policy.json';
export const POLICY_REPORT_PATH = 'policy-report.md';
export const PLAN_JSON_PATH = 'plan.json';

/** Actions used by the generated workflow, pinned to immutable commit SHAs. */
export const PLAN_WORKFLOW_ACTION_PINS = {
  checkout: {
    ref: 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1',
    version: 'v7.0.1',
  },
  setupTerraform: {
    ref: 'hashicorp/setup-terraform@dfe3c3f87815947d99a8997f908cb6525fc44e9e',
    version: 'v4.0.1',
  },
  setupOpentofu: {
    ref: 'opentofu/setup-opentofu@a1320f892987e89d278cc92dc5adc984fb93aca4',
    version: 'v2.0.2',
  },
  setupNode: {
    ref: 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
    version: 'v7.2.0',
  },
  uploadArtifact: {
    ref: 'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
    version: 'v4.6.2',
  },
} as const;

const DEFAULT_TERRAFORM_VERSION = '1.17.3';
const DEFAULT_OPENTOFU_VERSION = '1.13.13';

export interface PlanWorkflowOptions {
  /** IaC tool used by the plan workflow. Defaults to `terraform`. */
  tool?: PlanTool;
  /** Tool version to install. Defaults to the versions pinned above. */
  version?: string;
  /** Subdirectory containing the Terraform configuration. Defaults to the repository root. */
  workingDirectory?: string;
  /** Workflow file path; also included in the pull-request path filter. */
  workflowPath?: string;
  /** Run the bundled IaC policy check against the plan JSON. Defaults to `true`. */
  policy?: boolean;
}

export interface PlanWorkflowConfig {
  tool: PlanTool;
  toolName: string;
  cli: string;
  version: string;
  workingDirectory: string;
  workflowPath: string;
  policy: boolean;
  setupActionRef: string;
  setupActionLabel: string;
  versionInput: 'terraform_version' | 'tofu_version';
  wrapperInput: 'terraform_wrapper' | 'tofu_wrapper';
}

const githubExpr = (expression: string): string => `\${{ ${expression} }}`;

function resolveVersion(tool: PlanTool, input?: string): string {
  const fallback = tool === 'opentofu' ? DEFAULT_OPENTOFU_VERSION : DEFAULT_TERRAFORM_VERSION;
  if (input === undefined) return fallback;
  const version = input.trim();
  if (!/^\d+(?:\.\d+){1,2}$/.test(version)) {
    throw new Error(`Invalid ${tool} version "${input}". Use a numeric version such as ${fallback}.`);
  }
  return version;
}

function resolveWorkingDirectory(input?: string): string {
  if (input === undefined) return '.';
  const raw = input.trim();
  if (raw === '' || raw === '.') return '.';
  const normalized = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const segments = normalized.split('/');
  if (
    !normalized ||
    normalized.startsWith('/') ||
    !/^[A-Za-z0-9._/-]+$/.test(normalized) ||
    segments.some((segment) => segment === '' || segment === '.' || segment === '..')
  ) {
    throw new Error(`Invalid working directory "${input}". Use a repo-relative path without ".." segments.`);
  }
  return normalized;
}

function resolveWorkflowPath(input?: string): string {
  if (input === undefined) return PLAN_WORKFLOW_PATH;
  const value = input.trim();
  if (!/^\.github\/workflows\/[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(value)) {
    throw new Error(`Invalid workflow path "${input}". Use .github/workflows/<name>.yml.`);
  }
  return value;
}

/** Validate and resolve workflow options, throwing on unsafe or malformed input. */
export function resolvePlanWorkflowConfig(options: PlanWorkflowOptions = {}): PlanWorkflowConfig {
  const tool = options.tool ?? 'terraform';
  if (tool !== 'terraform' && tool !== 'opentofu') {
    throw new Error(`Unsupported plan tool "${String(tool)}". Use "terraform" or "opentofu".`);
  }
  if (options.policy !== undefined && typeof options.policy !== 'boolean') {
    throw new Error('Invalid policy option. Use true or false.');
  }
  const isOpenTofu = tool === 'opentofu';
  const toolName = isOpenTofu ? 'OpenTofu' : 'Terraform';
  const setupAction = isOpenTofu ? PLAN_WORKFLOW_ACTION_PINS.setupOpentofu : PLAN_WORKFLOW_ACTION_PINS.setupTerraform;

  return {
    tool,
    toolName,
    cli: isOpenTofu ? 'tofu' : 'terraform',
    version: resolveVersion(tool, options.version),
    workingDirectory: resolveWorkingDirectory(options.workingDirectory),
    workflowPath: resolveWorkflowPath(options.workflowPath),
    policy: options.policy !== false,
    setupActionRef: setupAction.ref,
    setupActionLabel: setupAction.version,
    versionInput: isOpenTofu ? 'tofu_version' : 'terraform_version',
    wrapperInput: isOpenTofu ? 'tofu_wrapper' : 'terraform_wrapper',
  };
}

/** Script that turns `plan.txt` and the optional policy report into a Markdown PR comment / job summary. */
function buildSummaryScript(policyEnabled: boolean): string {
  const lines = [
    '{',
    '  echo "## ${PLAN_TOOL} Plan Preview"',
    '  echo ""',
    '  if [ -f plan.txt ]; then',
    '    if [ "${PLAN_EXITCODE}" = "0" ]; then',
    '      echo "**Result:** plan succeeded."',
    '    else',
    '      echo "**Result:** plan failed (exit code ${PLAN_EXITCODE:-unknown})."',
    '    fi',
    '    echo ""',
    '    echo "**Summary**"',
    '    echo ""',
    "    echo '```text'",
    "    grep -E '^(Plan:|No changes\\.|Error:)' plan.txt || true",
    "    echo '```'",
    '    echo ""',
    '    echo "<details><summary>Full plan output</summary>"',
    '    echo ""',
    "    echo '```text'",
    '    cat plan.txt',
    "    echo '```'",
    '    echo ""',
    '    echo "</details>"',
    '  else',
    '    echo "**Result:** plan was not generated because an earlier check (fmt, init, or validate) failed."',
    '  fi',
  ];
  if (policyEnabled) {
    lines.push(
      '  echo ""',
      '  if [ -f policy-report.md ]; then',
      '    cat policy-report.md',
      '  else',
      '    echo "## IaC Policy Report"',
      '    echo ""',
      '    echo "**Result:** policy check did not run because the plan did not complete."',
      '  fi',
    );
  }
  lines.push(
    '  echo ""',
    '  echo "_Plan-only workflow: no apply is run. Review the plan before merging._"',
    '} > plan-summary.md',
    'cat plan-summary.md >> "$GITHUB_STEP_SUMMARY"',
  );
  return lines.join('\n');
}

/** Generate a plan-only GitHub Actions workflow for pull requests. */
export function generatePlanWorkflow(options: PlanWorkflowOptions = {}): string {
  const config = resolvePlanWorkflowConfig(options);
  const { tool, toolName, cli, version, workingDirectory, workflowPath, policy } = config;
  const pathPrefix = workingDirectory === '.' ? '' : `${workingDirectory}/`;
  const triggerPaths = [
    `${pathPrefix}**/*.tf`,
    `${pathPrefix}**/*.tfvars`,
    `${pathPrefix}**/*.hcl`,
    workflowPath,
    ...(policy ? [POLICY_FILE_PATH, POLICY_SCRIPT_PATH] : []),
  ];

  const lines: string[] = [
    '# Generated by IaC WebApps Plan Preview.',
    '# Plan-only: runs on pull requests and never applies changes.',
    '# Actions are pinned to commit SHAs; add cloud credentials as repository secrets when needed.',
    `name: ${toolName} Plan`,
    '',
    'on:',
    '  pull_request:',
    '    paths:',
    ...triggerPaths.map((path) => `      - ${JSON.stringify(path)}`),
    '',
    'permissions:',
    '  contents: read',
    '  pull-requests: write',
    '',
    'concurrency:',
    `  group: ${tool}-plan-${githubExpr('github.event.pull_request.number')}`,
    '  cancel-in-progress: true',
    '',
    'env:',
    '  TF_IN_AUTOMATION: "true"',
    '  TF_INPUT: "0"',
    '',
    'jobs:',
    '  plan:',
    `    name: ${toolName} plan`,
    '    runs-on: ubuntu-latest',
  ];

  if (workingDirectory !== '.') {
    lines.push('    defaults:', '      run:', `        working-directory: ${workingDirectory}`);
  }

  lines.push(
    '    steps:',
    '      - name: Checkout',
    `        uses: ${PLAN_WORKFLOW_ACTION_PINS.checkout.ref} # ${PLAN_WORKFLOW_ACTION_PINS.checkout.version}`,
    `      - name: Setup ${toolName}`,
    `        uses: ${config.setupActionRef} # ${config.setupActionLabel}`,
    '        with:',
    `          ${config.versionInput}: ${JSON.stringify(version)}`,
    `          ${config.wrapperInput}: false`,
  );

  if (policy) {
    lines.push(
      '      - name: Setup Node.js',
      `        uses: ${PLAN_WORKFLOW_ACTION_PINS.setupNode.ref} # ${PLAN_WORKFLOW_ACTION_PINS.setupNode.version}`,
      '        with:',
      '          node-version: 24',
    );
  }

  lines.push(
    `      - name: ${toolName} fmt`,
    `        run: ${cli} fmt -check -recursive`,
    `      - name: ${toolName} init`,
    `        run: ${cli} init -input=false -no-color`,
    `      - name: ${toolName} validate`,
    `        run: ${cli} validate -no-color`,
    `      - name: ${toolName} plan`,
    '        id: plan',
    '        continue-on-error: true',
    '        run: |',
    '          set +e',
    `          ${cli} plan -input=false -no-color -out=tfplan > plan.txt 2>&1`,
    '          status=$?',
    '          echo "exitcode=$status" >> "$GITHUB_OUTPUT"',
    '          cat plan.txt',
    '          exit 0',
  );

  if (policy) {
    lines.push(
      '      - name: Render plan JSON',
      '        id: plan_json',
      "        if: steps.plan.outputs.exitcode == '0'",
      '        continue-on-error: true',
      '        run: |',
      '          set +e',
      `          ${cli} show -json tfplan > plan.json 2> plan-json-error.txt`,
      '          status=$?',
      '          echo "exitcode=$status" >> "$GITHUB_OUTPUT"',
      '          if [ "$status" -ne 0 ]; then cat plan-json-error.txt; fi',
      '          exit 0',
      '      - name: Evaluate IaC policy',
      '        id: policy',
      "        if: steps.plan.outputs.exitcode == '0' && steps.plan_json.outputs.exitcode == '0'",
      '        continue-on-error: true',
      '        run: |',
      '          set +e',
      `          node "$GITHUB_WORKSPACE/${POLICY_SCRIPT_PATH}" --plan plan.json --policy "$GITHUB_WORKSPACE/${POLICY_FILE_PATH}" --format markdown --output policy-report.md`,
      '          status=$?',
      '          echo "exitcode=$status" >> "$GITHUB_OUTPUT"',
      '          if [ ! -f policy-report.md ]; then',
      '            echo "## IaC Policy Report" > policy-report.md',
      '            echo "" >> policy-report.md',
      '            echo "**Result:** policy check could not run (exit code $status)." >> policy-report.md',
      '          fi',
      '          cat policy-report.md',
      '          exit 0',
    );
  }

  lines.push(
    '      - name: Build plan summary',
    '        if: always()',
    '        env:',
    `          PLAN_EXITCODE: ${githubExpr('steps.plan.outputs.exitcode')}`,
    `          PLAN_TOOL: ${toolName}`,
    '        run: |',
    ...buildSummaryScript(policy).split('\n').map((line) => `          ${line}`),
    '      - name: Upload plan output',
    '        if: always()',
    `        uses: ${PLAN_WORKFLOW_ACTION_PINS.uploadArtifact.ref} # ${PLAN_WORKFLOW_ACTION_PINS.uploadArtifact.version}`,
    '        with:',
    `          name: ${tool}-plan`,
    '          path: |',
    `            ${pathPrefix}plan.txt`,
    `            ${pathPrefix}plan-summary.md`,
    ...(policy ? [`            ${pathPrefix}${POLICY_REPORT_PATH}`] : []),
    '          if-no-files-found: warn',
    '      - name: Comment plan summary on PR',
    '        if: always() && github.event.pull_request.head.repo.full_name == github.repository',
    '        env:',
    `          GH_TOKEN: ${githubExpr('github.token')}`,
    `          PR_NUMBER: ${githubExpr('github.event.pull_request.number')}`,
    '        run: |',
    '          if [ -f plan-summary.md ]; then',
    '            gh pr comment "$PR_NUMBER" --body-file plan-summary.md --edit-last --create-if-none',
    '          fi',
    '      - name: Fail when plan failed',
    "        if: steps.plan.outputs.exitcode != '0'",
    '        run: |',
    `          echo "${toolName} plan failed (exit code ${githubExpr('steps.plan.outputs.exitcode')})." >&2`,
    '          exit 1',
  );

  if (policy) {
    lines.push(
      '      - name: Fail when plan JSON could not be rendered',
      "        if: steps.plan.outputs.exitcode == '0' && steps.plan_json.outputs.exitcode != '0'",
      '        run: |',
      `          echo "Could not render ${toolName} plan JSON (exit code ${githubExpr('steps.plan_json.outputs.exitcode')})." >&2`,
      '          exit 1',
      '      - name: Fail when policy check failed',
      "        if: steps.plan.outputs.exitcode == '0' && steps.plan_json.outputs.exitcode == '0' && steps.policy.outputs.exitcode != '0'",
      '        run: |',
      `          echo "IaC policy check failed (exit code ${githubExpr('steps.policy.outputs.exitcode')}). See policy-report.md." >&2`,
      '          exit 1',
    );
  }

  lines.push('');
  return lines.join('\n');
}

const POLICY_SCRIPT_FOOTER = `// --- Standalone CLI entrypoint (Node.js 24+; TypeScript type stripping is built in) ---
const { readFile: readCliFile, writeFile: writeCliFile, stat: statCliFile } = await import('node:fs/promises');
const cliIo = {
  async readText(path, maxBytes) {
    const info = await statCliFile(path);
    if (!info.isFile()) {
      throw new Error(\`Not a regular file: \${path}\`);
    }
    if (info.size > maxBytes) {
      throw new Error(\`File exceeds maximum size of \${maxBytes} bytes: \${path}\`);
    }
    return readCliFile(path, 'utf8');
  },
  async writeText(path, content) {
    await writeCliFile(path, content, 'utf8');
  },
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};
process.exitCode = await runPolicyCli(process.argv.slice(2), cliIo);
`;

/** Build the self-contained policy check script exported into the CI bundle. */
export function generatePolicyScript(): string {
  return [
    '// Generated by IaC WebApps. Self-contained PagerWesi-style IaC policy check.',
    '// No dependencies and no network calls; run with Node.js 24+ (built-in TypeScript type stripping).',
    '// Usage: node scripts/iac-policy-check.mts --plan plan.json --policy iac-policy.json',
    '',
    policyCheckSource.trimEnd(),
    '',
    POLICY_SCRIPT_FOOTER,
  ].join('\n');
}

/** Build the default `iac-policy.json` file exported into the CI bundle. */
export function generateDefaultPolicyFile(): string {
  return `${JSON.stringify(DEFAULT_POLICY, null, 2)}\n`;
}

/**
 * Build the Markdown PR summary: the Plan Preview diff, the design-time policy
 * preview, and instructions for the exported GitHub Actions workflow.
 */
export function generatePlanPrSummary(diff: PlanDiff, options: PlanWorkflowOptions = {}): string {
  const config = resolvePlanWorkflowConfig(options);
  const preview = formatPlanMarkdown(diff, { tool: config.tool }).trimEnd();
  const lines: string[] = [preview, ''];

  if (config.policy) {
    lines.push(
      '## Design-time policy preview',
      '',
      'Plan Preview evaluates the planned changes with the default policy. The live workflow applies `iac-policy.json` to the plan JSON.',
      '',
      formatPolicyMarkdown(evaluatePlanDiff(diff, DEFAULT_POLICY)).trimEnd(),
      '',
    );
  }

  lines.push(
    `## GitHub Actions: ${config.toolName} plan on pull requests`,
    '',
    `Commit \`${config.workflowPath}\` to run a real \`${config.cli} plan\` for pull requests that touch Terraform files. The workflow is plan-only and never runs \`${config.cli} apply\`.`,
    '',
    '- Checks formatting, initializes the working directory, validates the configuration, and runs a plan.',
  );

  if (config.policy) {
    lines.push(
      `- Renders the plan as JSON (\`${config.cli} show -json tfplan > plan.json\`) and runs the bundled \`${POLICY_SCRIPT_PATH}\` check against \`${POLICY_FILE_PATH}\`.`,
      '- Fails the job when the plan fails or a policy finding matches `fail_on` (default: `critical`).',
      '- Writes the live plan and policy reports to the job summary and updates a sticky pull request comment.',
      '- Uploads `plan.txt`, `plan-summary.md`, and `policy-report.md`; `tfplan` and `plan.json` are not uploaded.',
      '- Pins actions to commit SHAs. Configure cloud credentials as repository secrets when your provider or backend needs them.',
      '- Pull requests from forks are planned but do not receive a comment because their token is read-only.',
    );
  } else {
    lines.push(
      '- Writes the live plan summary to the job summary and updates a sticky pull request comment.',
      '- Uploads `plan.txt` and `plan-summary.md` as workflow artifacts; the binary plan file is not uploaded.',
      '- Pins actions to commit SHAs. Configure cloud credentials as repository secrets when your provider or backend needs them.',
      '- Pull requests from forks are planned but do not receive a comment because their token is read-only.',
    );
  }

  lines.push(
    '',
    'The preview above is a static design-vs-baseline diff computed in the browser. The live workflow plan is authoritative for provider-computed values and drift.',
    '',
  );
  return lines.join('\n');
}

/**
 * Build the files for the Plan Preview → GitHub Actions export:
 * the workflow, PR plan summary, bundled policy script, and default policy.
 */
export function generatePlanExportFiles(
  diff: PlanDiff,
  options: PlanWorkflowOptions = {},
): TerraformFile[] {
  const config = resolvePlanWorkflowConfig(options);
  const files: TerraformFile[] = [
    { filename: config.workflowPath, content: generatePlanWorkflow(options) },
    { filename: PLAN_SUMMARY_PATH, content: generatePlanPrSummary(diff, options) },
  ];
  if (config.policy) {
    files.push(
      { filename: POLICY_SCRIPT_PATH, content: generatePolicyScript() },
      { filename: POLICY_FILE_PATH, content: generateDefaultPolicyFile() },
    );
  }
  return files;
}
