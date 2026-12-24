import { describe, expect, it } from 'vitest';
import type { Resource } from '../types';
import { computePlanDiff } from './planDiff';
import type { PlanDiff } from './planDiff';
import {
  PLAN_SUMMARY_PATH,
  PLAN_WORKFLOW_ACTION_PINS,
  PLAN_WORKFLOW_PATH,
  generatePlanExportFiles,
  generatePlanPrSummary,
  generatePlanWorkflow,
  resolvePlanWorkflowConfig,
} from './githubActionsExport';

const resource = (
  type: Resource['type'],
  name: string,
  properties: Record<string, unknown> = {},
  id = `${type}:${name}`,
): Resource => ({ id, type, name, properties });

const diffWithChanges: PlanDiff = computePlanDiff(
  [
    resource('aws_instance', 'web', { instance_type: 't2.micro' }),
    resource('aws_s3_bucket', 'old', { bucket: 'old-bucket' }),
  ],
  [
    resource('aws_instance', 'web', { instance_type: 't3.micro' }),
    resource('aws_s3_bucket', 'logs', { bucket: 'logs-bucket' }),
  ],
);

const noChangesDiff: PlanDiff = computePlanDiff(
  [resource('aws_s3_bucket', 'logs', { bucket: 'logs-bucket' })],
  [resource('aws_s3_bucket', 'logs', { bucket: 'logs-bucket' })],
);

describe('resolvePlanWorkflowConfig', () => {
  it('defaults to Terraform with pinned action SHAs', () => {
    expect(resolvePlanWorkflowConfig()).toEqual({
      tool: 'terraform',
      toolName: 'Terraform',
      cli: 'terraform',
      version: '1.17.3',
      workingDirectory: '.',
      workflowPath: PLAN_WORKFLOW_PATH,
      setupActionRef: PLAN_WORKFLOW_ACTION_PINS.setupTerraform.ref,
      setupActionLabel: 'v4.0.1',
      versionInput: 'terraform_version',
      wrapperInput: 'terraform_wrapper',
    });
  });

  it('resolves OpenTofu defaults', () => {
    expect(resolvePlanWorkflowConfig({ tool: 'opentofu' })).toMatchObject({
      tool: 'opentofu',
      toolName: 'OpenTofu',
      cli: 'tofu',
      version: '1.13.13',
      setupActionRef: PLAN_WORKFLOW_ACTION_PINS.setupOpentofu.ref,
      setupActionLabel: 'v2.0.2',
      versionInput: 'tofu_version',
      wrapperInput: 'tofu_wrapper',
    });
  });

  it('normalizes safe working directory, workflow path and version options', () => {
    const config = resolvePlanWorkflowConfig({
      version: '1.9.8',
      workingDirectory: './infra/prod/',
      workflowPath: '.github/workflows/infra-plan.yaml',
    });
    expect(config.version).toBe('1.9.8');
    expect(config.workingDirectory).toBe('infra/prod');
    expect(config.workflowPath).toBe('.github/workflows/infra-plan.yaml');

    expect(resolvePlanWorkflowConfig({ workingDirectory: '' }).workingDirectory).toBe('.');
    expect(resolvePlanWorkflowConfig({ workingDirectory: '.' }).workingDirectory).toBe('.');
    expect(resolvePlanWorkflowConfig({ workingDirectory: 'infra\\prod' }).workingDirectory).toBe('infra/prod');
    expect(resolvePlanWorkflowConfig({ version: '1.17' }).version).toBe('1.17');
  });

  it('rejects unsafe or malformed inputs', () => {
    expect(() => resolvePlanWorkflowConfig({ tool: 'pulumi' as never })).toThrow(/Unsupported plan tool/);
    expect(() => resolvePlanWorkflowConfig({ version: 'latest' })).toThrow(/Invalid terraform version/);
    expect(() => resolvePlanWorkflowConfig({ version: '1.17.3; rm -rf /' })).toThrow(/Invalid terraform version/);
    expect(() => resolvePlanWorkflowConfig({ tool: 'opentofu', version: '1.13.13\necho pwned' })).toThrow(
      /Invalid opentofu version/,
    );
    for (const badDir of ['/etc', '../secrets', 'infra/../prod', 'infra//prod', 'bad dir', 'C:/infra']) {
      expect(() => resolvePlanWorkflowConfig({ workingDirectory: badDir }), badDir).toThrow(
        /Invalid working directory/,
      );
    }
    for (const badPath of ['workflows/plan.yml', '.github/workflows/../evil.yml', '.github/workflows/plan.txt']) {
      expect(() => resolvePlanWorkflowConfig({ workflowPath: badPath }), badPath).toThrow(/Invalid workflow path/);
    }
  });
});

describe('plan workflow action pins', () => {
  it('pins every action to a 40-character commit SHA', () => {
    for (const [name, pin] of Object.entries(PLAN_WORKFLOW_ACTION_PINS)) {
      expect(pin.ref, name).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/);
      expect(pin.version, name).toMatch(/^v\d+\.\d+\.\d+$/);
    }
  });
});

describe('generatePlanWorkflow', () => {
  it('generates a plan-only pull request workflow for Terraform', () => {
    const workflow = generatePlanWorkflow();

    expect(workflow).toContain('name: Terraform Plan');
    expect(workflow).toContain('on:\n  pull_request:\n    paths:');
    expect(workflow).toContain('      - "**/*.tf"');
    expect(workflow).toContain('      - "**/*.tfvars"');
    expect(workflow).toContain('      - "**/*.hcl"');
    expect(workflow).toContain(`      - "${PLAN_WORKFLOW_PATH}"`);
    expect(workflow).toContain('permissions:\n  contents: read\n  pull-requests: write');
    expect(workflow).toContain('group: terraform-plan-${{ github.event.pull_request.number }}');
    expect(workflow).toContain('cancel-in-progress: true');
    expect(workflow).toContain('TF_IN_AUTOMATION: "true"');
    expect(workflow).toContain('TF_INPUT: "0"');
    expect(workflow).toContain(
      `uses: ${PLAN_WORKFLOW_ACTION_PINS.checkout.ref} # ${PLAN_WORKFLOW_ACTION_PINS.checkout.version}`,
    );
    expect(workflow).toContain(
      `uses: ${PLAN_WORKFLOW_ACTION_PINS.setupTerraform.ref} # ${PLAN_WORKFLOW_ACTION_PINS.setupTerraform.version}`,
    );
    expect(workflow).toContain('terraform_version: "1.17.3"');
    expect(workflow).toContain('terraform_wrapper: false');
    expect(workflow).toContain('run: terraform fmt -check -recursive');
    expect(workflow).toContain('run: terraform init -input=false -no-color');
    expect(workflow).toContain('run: terraform validate -no-color');
    expect(workflow).toContain('terraform plan -input=false -no-color -out=tfplan > plan.txt 2>&1');
    expect(workflow).toContain('id: plan');
    expect(workflow).toContain('continue-on-error: true');
    expect(workflow).toContain('echo "exitcode=$status" >> "$GITHUB_OUTPUT"');
    expect(workflow).toContain('PLAN_EXITCODE: ${{ steps.plan.outputs.exitcode }}');
    expect(workflow).toContain('PLAN_TOOL: Terraform');
    expect(workflow).toContain("grep -E '^(Plan:|No changes\\.|Error:)' plan.txt || true");
    expect(workflow).toContain('cat plan-summary.md >> "$GITHUB_STEP_SUMMARY"');
    expect(workflow).toContain(
      `uses: ${PLAN_WORKFLOW_ACTION_PINS.uploadArtifact.ref} # ${PLAN_WORKFLOW_ACTION_PINS.uploadArtifact.version}`,
    );
    expect(workflow).toContain('name: terraform-plan');
    expect(workflow).toContain('if-no-files-found: warn');
    expect(workflow).toContain(
      'if: always() && github.event.pull_request.head.repo.full_name == github.repository',
    );
    expect(workflow).toContain('GH_TOKEN: ${{ github.token }}');
    expect(workflow).toContain('PR_NUMBER: ${{ github.event.pull_request.number }}');
    expect(workflow).toContain(
      'gh pr comment "$PR_NUMBER" --body-file plan-summary.md --edit-last --create-if-none',
    );
    expect(workflow).toContain("if: steps.plan.outputs.exitcode != '0'");
    expect(workflow).toContain('exit 1');
    expect(workflow).toContain('_Plan-only workflow: no apply is run. Review the plan before merging._');
  });

  it('never runs apply or uses dangerous pull_request_target triggers', () => {
    const workflow = generatePlanWorkflow();

    expect(workflow).not.toMatch(/\b(?:terraform|tofu)\s+apply\b/);
    expect(workflow).not.toContain('pull_request_target');
    expect(workflow).not.toContain('-auto-approve');
  });

  it('does not upload the binary plan file', () => {
    const workflow = generatePlanWorkflow();
    const upload = workflow.slice(
      workflow.indexOf('      - name: Upload plan output'),
      workflow.indexOf('      - name: Comment plan summary on PR'),
    );

    expect(upload).toContain('plan.txt');
    expect(upload).toContain('plan-summary.md');
    expect(upload).not.toContain('tfplan');
  });

  it('generates an OpenTofu variant with the Tofu CLI and setup action', () => {
    const workflow = generatePlanWorkflow({ tool: 'opentofu' });

    expect(workflow).toContain('name: OpenTofu Plan');
    expect(workflow).toContain(
      `uses: ${PLAN_WORKFLOW_ACTION_PINS.setupOpentofu.ref} # ${PLAN_WORKFLOW_ACTION_PINS.setupOpentofu.version}`,
    );
    expect(workflow).not.toContain('hashicorp/setup-terraform');
    expect(workflow).toContain('tofu_version: "1.13.13"');
    expect(workflow).toContain('tofu_wrapper: false');
    expect(workflow).toContain('run: tofu fmt -check -recursive');
    expect(workflow).toContain('run: tofu init -input=false -no-color');
    expect(workflow).toContain('run: tofu validate -no-color');
    expect(workflow).toContain('tofu plan -input=false -no-color -out=tfplan > plan.txt 2>&1');
    expect(workflow).toContain('PLAN_TOOL: OpenTofu');
    expect(workflow).toContain('group: opentofu-plan-${{ github.event.pull_request.number }}');
    expect(workflow).not.toMatch(/\btofu\s+apply\b/);
  });

  it('supports a custom version, working directory and workflow path', () => {
    const workflow = generatePlanWorkflow({
      version: '1.9.8',
      workingDirectory: 'infra/prod',
      workflowPath: '.github/workflows/infra-plan.yml',
    });

    expect(workflow).toContain('      - "infra/prod/**/*.tf"');
    expect(workflow).toContain('      - "infra/prod/**/*.tfvars"');
    expect(workflow).toContain('      - "infra/prod/**/*.hcl"');
    expect(workflow).toContain('      - ".github/workflows/infra-plan.yml"');
    expect(workflow).toContain('    defaults:\n      run:\n        working-directory: infra/prod');
    expect(workflow).toContain('terraform_version: "1.9.8"');
    expect(workflow).toContain('            infra/prod/plan.txt');
    expect(workflow).toContain('            infra/prod/plan-summary.md');
  });

  it('omits the defaults block for the repository root', () => {
    expect(generatePlanWorkflow()).not.toContain('defaults:');
  });

  it('rejects unsafe option values instead of interpolating them into YAML', () => {
    expect(() => generatePlanWorkflow({ version: '1.17.3 && curl evil' })).toThrow(/Invalid terraform version/);
    expect(() => generatePlanWorkflow({ workingDirectory: '../../etc' })).toThrow(/Invalid working directory/);
    expect(() => generatePlanWorkflow({ workflowPath: '.github/workflows/x.yml\nrun: evil' })).toThrow(
      /Invalid workflow path/,
    );
  });
});

describe('generatePlanPrSummary', () => {
  it('includes the plan preview diff and GitHub Actions instructions', () => {
    const summary = generatePlanPrSummary(diffWithChanges);

    expect(summary).toContain('## Terraform Plan Preview');
    expect(summary).toContain('**Plan:** 1 to add, 1 to change, 1 to destroy · 0 unchanged');
    expect(summary).toContain('`aws_instance.web`');
    expect(summary).toContain('`aws_s3_bucket.logs`');
    expect(summary).toContain('## GitHub Actions: Terraform plan on pull requests');
    expect(summary).toContain(`Commit \`${PLAN_WORKFLOW_PATH}\` to run a real \`terraform plan\``);
    expect(summary).toContain('never runs `terraform apply`');
    expect(summary).toContain('plan-only');
    expect(summary).toContain('updates a sticky pull request comment');
    expect(summary).toContain('Pull requests from forks are planned but do not receive a comment');
    expect(summary).toContain('live workflow plan is authoritative');
  });

  it('uses OpenTofu naming and CLI commands for OpenTofu designs', () => {
    const summary = generatePlanPrSummary(diffWithChanges, { tool: 'opentofu' });

    expect(summary).toContain('## OpenTofu Plan Preview');
    expect(summary).toContain('`tofu plan`');
    expect(summary).toContain('never runs `tofu apply`');
    expect(summary).toContain('## GitHub Actions: OpenTofu plan on pull requests');
  });

  it('reports no changes correctly', () => {
    const summary = generatePlanPrSummary(noChangesDiff);

    expect(summary).toContain('**Plan:** 0 to add, 0 to change, 0 to destroy · 1 unchanged');
    expect(summary).toContain('No changes. Your infrastructure matches the baseline configuration.');
  });

  it('uses a custom workflow path and validates options', () => {
    const summary = generatePlanPrSummary(diffWithChanges, {
      workflowPath: '.github/workflows/infra-plan.yml',
    });
    expect(summary).toContain('Commit `.github/workflows/infra-plan.yml`');
    expect(() => generatePlanPrSummary(diffWithChanges, { version: 'bad' })).toThrow(/Invalid terraform version/);
  });
});

describe('generatePlanExportFiles', () => {
  it('returns the workflow and PR summary files', () => {
    const files = generatePlanExportFiles(diffWithChanges);

    expect(files.map((file) => file.filename)).toEqual([PLAN_WORKFLOW_PATH, PLAN_SUMMARY_PATH]);
    expect(files[0].content).toBe(generatePlanWorkflow());
    expect(files[1].content).toBe(generatePlanPrSummary(diffWithChanges));
    expect(files[0].content).toContain('name: Terraform Plan');
    expect(files[1].content).toContain('## Terraform Plan Preview');
  });

  it('honors custom tool and workflow path options', () => {
    const options = { tool: 'opentofu' as const, workflowPath: '.github/workflows/iac-plan.yaml', version: '1.13.13' };
    const files = generatePlanExportFiles(diffWithChanges, options);

    expect(files.map((file) => file.filename)).toEqual(['.github/workflows/iac-plan.yaml', PLAN_SUMMARY_PATH]);
    expect(files[0].content).toBe(generatePlanWorkflow(options));
    expect(files[1].content).toBe(generatePlanPrSummary(diffWithChanges, options));
    expect(files[0].content).toContain('name: OpenTofu Plan');
  });
});
