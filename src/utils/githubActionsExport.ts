/**
 * Plan Preview → GitHub Actions export.
 *
 * Generates a plan-only pull-request workflow and a Markdown plan summary that
 * can be committed or pasted into a PR. The workflow runs the real
 * `terraform plan` / `tofu plan` in CI, never applies changes, writes the plan
 * summary to the job summary, and updates a sticky PR comment.
 *
 * Everything is generated client-side: no credentials are embedded and all
 * actions are pinned to commit SHAs.
 */

import type { TerraformFile } from '../types';
import { formatPlanMarkdown } from './planDiff';
import type { PlanDiff, PlanTool } from './planDiff';

export const PLAN_WORKFLOW_PATH = '.github/workflows/terraform-plan.yml';
export const PLAN_SUMMARY_PATH = 'plan-summary.md';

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
}

export interface PlanWorkflowConfig {
  tool: PlanTool;
  toolName: string;
  cli: string;
  version: string;
  workingDirectory: string;
  workflowPath: string;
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
    setupActionRef: setupAction.ref,
    setupActionLabel: setupAction.version,
    versionInput: isOpenTofu ? 'tofu_version' : 'terraform_version',
    wrapperInput: isOpenTofu ? 'tofu_wrapper' : 'terraform_wrapper',
  };
}

/** Script that turns `plan.txt` into a Markdown PR comment / job summary. */
function buildSummaryScript(): string {
  return [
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
    '  echo ""',
    '  echo "_Plan-only workflow: no apply is run. Review the plan before merging._"',
    '} > plan-summary.md',
    'cat plan-summary.md >> "$GITHUB_STEP_SUMMARY"',
  ].join('\n');
}

/** Generate a plan-only GitHub Actions workflow for pull requests. */
export function generatePlanWorkflow(options: PlanWorkflowOptions = {}): string {
  const config = resolvePlanWorkflowConfig(options);
  const { tool, toolName, cli, version, workingDirectory, workflowPath } = config;
  const pathPrefix = workingDirectory === '.' ? '' : `${workingDirectory}/`;
  const triggerPaths = [
    `${pathPrefix}**/*.tf`,
    `${pathPrefix}**/*.tfvars`,
    `${pathPrefix}**/*.hcl`,
    workflowPath,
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
    '      - name: Build plan summary',
    '        if: always()',
    '        env:',
    `          PLAN_EXITCODE: ${githubExpr('steps.plan.outputs.exitcode')}`,
    `          PLAN_TOOL: ${toolName}`,
    '        run: |',
    ...buildSummaryScript().split('\n').map((line) => `          ${line}`),
    '      - name: Upload plan output',
    '        if: always()',
    `        uses: ${PLAN_WORKFLOW_ACTION_PINS.uploadArtifact.ref} # ${PLAN_WORKFLOW_ACTION_PINS.uploadArtifact.version}`,
    '        with:',
    `          name: ${tool}-plan`,
    '          path: |',
    `            ${pathPrefix}plan.txt`,
    `            ${pathPrefix}plan-summary.md`,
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
    `        if: steps.plan.outputs.exitcode != '0'`,
    '        run: |',
    `          echo "${toolName} plan failed (exit code ${githubExpr('steps.plan.outputs.exitcode')})." >&2`,
    '          exit 1',
    '',
  );

  return lines.join('\n');
}

/**
 * Build the Markdown PR summary: the Plan Preview diff plus instructions for
 * the exported GitHub Actions workflow.
 */
export function generatePlanPrSummary(diff: PlanDiff, options: PlanWorkflowOptions = {}): string {
  const config = resolvePlanWorkflowConfig(options);
  const preview = formatPlanMarkdown(diff, { tool: config.tool }).trimEnd();
  return [
    preview,
    '',
    `## GitHub Actions: ${config.toolName} plan on pull requests`,
    '',
    `Commit \`${config.workflowPath}\` to run a real \`${config.cli} plan\` for pull requests that touch Terraform files. The workflow is plan-only and never runs \`${config.cli} apply\`.`,
    '',
    '- Checks formatting, initializes the working directory, validates the configuration, and runs a plan.',
    '- Writes the live plan summary to the job summary and updates a sticky pull request comment.',
    '- Uploads `plan.txt` and `plan-summary.md` as workflow artifacts; the binary plan file is not uploaded.',
    '- Pins actions to commit SHAs. Configure cloud credentials as repository secrets when your provider or backend needs them.',
    '- Pull requests from forks are planned but do not receive a comment because their token is read-only.',
    '',
    'The preview above is a static design-vs-baseline diff computed in the browser. The live workflow plan is authoritative for provider-computed values and drift.',
    '',
  ].join('\n');
}

/**
 * Build the files for the Plan Preview → GitHub Actions export:
 * the workflow and the PR plan summary.
 */
export function generatePlanExportFiles(
  diff: PlanDiff,
  options: PlanWorkflowOptions = {},
): TerraformFile[] {
  const config = resolvePlanWorkflowConfig(options);
  return [
    { filename: config.workflowPath, content: generatePlanWorkflow(options) },
    { filename: PLAN_SUMMARY_PATH, content: generatePlanPrSummary(diff, options) },
  ];
}
