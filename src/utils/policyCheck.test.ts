import { describe, expect, it } from 'vitest';
import type { Resource } from '../types';
import { computePlanDiff } from './planDiff';
import {
  DEFAULT_POLICY,
  MAX_EXCLUDE_PATTERNS,
  MAX_POLICY_BYTES,
  POLICY_CONTROLS,
  PolicyInputError,
  evaluateDesignResources,
  evaluatePlan,
  evaluatePlanDiff,
  formatPolicyMarkdown,
  formatPolicyReport,
  formatPolicyText,
  normalizePolicy,
  parsePlanDocument,
  parsePolicyDocument,
  runPolicyCli,
  validatePlanDocument,
} from './policyCheck';
import type { PolicyCliIo, PolicyReport } from './policyCheck';

type PlanChange = {
  address?: string;
  type?: string;
  name?: string;
  change: { actions: unknown; before?: unknown; after?: unknown };
};

function rc(
  type: string,
  name: string,
  actions: string[],
  after: Record<string, unknown> | null,
  before: Record<string, unknown> | null = null,
): PlanChange {
  return {
    address: type === 'module' ? `module.${name}` : `${type}.${name}`,
    type,
    name,
    change: { actions, before, after },
  };
}

function plan(...changes: PlanChange[]): { resource_changes: PlanChange[] } {
  return { resource_changes: changes };
}

function run(changes: PlanChange[], policy?: unknown): PolicyReport {
  return evaluatePlan(plan(...changes), policy);
}

function ids(report: PolicyReport): string[] {
  return report.findings.map((finding) => `${finding.controlId}:${finding.resource}`);
}

const compliantBucket = rc('aws_s3_bucket', 'logs', ['create'], {
  bucket: 'private-logs',
  acl: 'private',
  server_side_encryption_configuration: true,
});

const publicBucket = rc('aws_s3_bucket', 'public', ['create'], {
  bucket: 'public-logs',
  acl: 'public-read',
  server_side_encryption_configuration: true,
});

const unencryptedEbs = [rc('aws_ebs_volume', 'data', ['create'], { encrypted: false })];

function createIo(files: Record<string, string>) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const writes: Record<string, string> = {};
  const io: PolicyCliIo = {
    async readText(path, maxBytes) {
      if (!(path in files)) throw new Error(`ENOENT: no such file or directory, open '${path}'`);
      const content = files[path];
      if (new TextEncoder().encode(content).length > maxBytes) {
        throw new Error(`File exceeds maximum size of ${maxBytes} bytes: ${path}`);
      }
      return content;
    },
    async writeText(path, content) {
      writes[path] = content;
    },
    stdout: (text) => {
      stdout.push(text);
    },
    stderr: (text) => {
      stderr.push(text);
    },
  };
  return { io, stdout, stderr, writes };
}

describe('policy catalog and defaults', () => {
  it('defines the expected PagerWesi-style controls with unique ids', () => {
    const controlIds = POLICY_CONTROLS.map((control) => control.id);
    expect(controlIds).toEqual([
      'TF-SEC-001',
      'TF-SEC-002',
      'TF-SEC-003',
      'TF-SEC-004',
      'TF-SEC-005',
      'TF-SEC-006',
      'TF-SEC-007',
      'TF-SEC-008',
      'TF-SEC-009',
      'TF-SEC-010',
      'TF-SEC-011',
    ]);
    expect(new Set(controlIds).size).toBe(controlIds.length);
    for (const control of POLICY_CONTROLS) {
      expect(control.title.length).toBeGreaterThan(8);
      expect(control.remediation.length).toBeGreaterThan(8);
      expect(['critical', 'high', 'medium', 'low']).toContain(control.defaultSeverity);
    }
  });

  it('normalizes the default policy', () => {
    const normalized = normalizePolicy();
    expect(normalized.version).toBe(1);
    expect(normalized.failOn).toEqual(['critical']);
    expect(normalized.excludeResources).toEqual([]);
    expect(normalized.controls).toHaveLength(POLICY_CONTROLS.length);
    expect(normalized.controls.every((control) => control.enabled)).toBe(true);
    expect(normalizePolicy(null)).toEqual(normalized);
    expect(normalizePolicy(DEFAULT_POLICY)).toEqual(normalized);
  });

  it('applies severity overrides, disables controls, and deduplicates policy lists', () => {
    const normalized = normalizePolicy({
      version: 1,
      fail_on: ['high', 'critical', 'high'],
      exclude_resources: [' aws_s3_bucket.approved_* ', 'aws_s3_bucket.approved_*'],
      controls: {
        'TF-SEC-002': { enabled: false },
        'TF-SEC-004': { severity: 'medium' },
      },
    });

    expect(normalized.failOn).toEqual(['high', 'critical']);
    expect(normalized.excludeResources).toEqual(['aws_s3_bucket.approved_*']);
    expect(normalized.controls.find((control) => control.id === 'TF-SEC-002')).toMatchObject({
      enabled: false,
      severity: 'critical',
    });
    expect(normalized.controls.find((control) => control.id === 'TF-SEC-004')).toMatchObject({
      enabled: true,
      severity: 'medium',
    });
  });

  it('rejects malformed policy documents with clear errors', () => {
    expect(() => normalizePolicy('nope')).toThrow(PolicyInputError);
    expect(() => normalizePolicy([])).toThrow(/Policy must be a JSON object/);
    expect(() => normalizePolicy({ version: 2 })).toThrow(/Policy version must be 1/);
    expect(() => normalizePolicy({ version: 1, extra: true })).toThrow(/Unknown policy field "extra"/);
    expect(() => normalizePolicy({ version: 1, fail_on: 'critical' })).toThrow(/must be an array of severities/);
    expect(() => normalizePolicy({ version: 1, fail_on: ['urgent'] })).toThrow(/invalid severity/);
    expect(() => normalizePolicy({ version: 1, exclude_resources: 'aws_s3_bucket.*' })).toThrow(
      /must be an array of glob patterns/,
    );
    expect(() => normalizePolicy({ version: 1, exclude_resources: [1] })).toThrow(/only strings/);
    expect(() => normalizePolicy({ version: 1, exclude_resources: ['  '] })).toThrow(/empty pattern/);
    expect(() => normalizePolicy({ version: 1, exclude_resources: ['a'.repeat(201)] })).toThrow(
      /exceeds 200 characters/,
    );
    expect(() => normalizePolicy({ version: 1, exclude_resources: ['bad\npattern'] })).toThrow(
      /control characters/,
    );
    expect(() =>
      normalizePolicy({
        version: 1,
        exclude_resources: Array.from({ length: MAX_EXCLUDE_PATTERNS + 1 }, (_, index) => `bucket-${index}`),
      }),
    ).toThrow(/exceeds the maximum of 100 patterns/);
    expect(() => normalizePolicy({ version: 1, controls: [] })).toThrow(/must be an object keyed by control id/);
    expect(() => normalizePolicy({ version: 1, controls: { 'TF-SEC-999': {} } })).toThrow(
      /unknown control "TF-SEC-999"/,
    );
    expect(() => normalizePolicy({ version: 1, controls: { 'TF-SEC-001': true } })).toThrow(
      /must be an object/,
    );
    expect(() =>
      normalizePolicy({ version: 1, controls: { 'TF-SEC-001': { severity: 'high', bogus: 1 } } }),
    ).toThrow(/unknown field "bogus"/);
    expect(() =>
      normalizePolicy({ version: 1, controls: { 'TF-SEC-001': { enabled: 'yes' } } }),
    ).toThrow(/non-boolean "enabled"/);
    expect(() =>
      normalizePolicy({ version: 1, controls: { 'TF-SEC-001': { severity: 'urgent' } } }),
    ).toThrow(/invalid "severity"/);
  });
});

describe('plan and policy parsing', () => {
  it('parses policy JSON and enforces its size bound', () => {
    const parsed = parsePolicyDocument(JSON.stringify({ version: 1, fail_on: [] }));
    expect(parsed.failOn).toEqual([]);
    expect(() => parsePolicyDocument('{not json')).toThrow(/Policy file is not valid JSON/);
    expect(() => parsePolicyDocument('[]')).toThrow(/Policy must be a JSON object/);
    expect(() => parsePolicyDocument(' '.repeat(MAX_POLICY_BYTES + 1))).toThrow(/maximum size/);
  });

  it('parses plan JSON and rejects invalid payloads', () => {
    expect(parsePlanDocument('{"resource_changes":[]}')).toEqual({ resource_changes: [] });
    expect(() => parsePlanDocument('{not json')).toThrow(/Plan file is not valid JSON/);
  });

  it('validates and normalizes plan resource changes', () => {
    expect(validatePlanDocument({})).toEqual([]);
    expect(validatePlanDocument({ resource_changes: [] })).toEqual([]);

    const changes = validatePlanDocument({
      resource_changes: [
        {
          address: 'aws_instance.web',
          type: 'aws_instance',
          name: 'web',
          change: { actions: ['CREATE'], before: null, after: { instance_type: 't3.micro' } },
        },
        {
          type: 'aws_s3_bucket',
          name: 'logs',
          change: { actions: ['update'], before: 'not-a-record', after: null },
        },
        {
          address: 'aws_instance.old',
          change: { actions: ['delete', 'create'], before: { instance_type: 't2.micro' }, after: { instance_type: 't3.micro' } },
        },
        {
          address: 'aws_instance.gone',
          type: 'aws_instance',
          name: 'gone',
          change: { actions: ['delete'], before: { instance_type: 't2.micro' } },
        },
        {
          address: 'aws_instance.same',
          type: 'aws_instance',
          name: 'same',
          change: { actions: ['no-op'], after: { instance_type: 't3.micro' } },
        },
        { address: 'aws_instance.weird', change: { actions: [] } },
      ],
    });

    expect(changes.map((change) => change.kind)).toEqual(['create', 'update', 'replace', 'delete', 'noop', 'noop']);
    expect(changes[0]).toMatchObject({ address: 'aws_instance.web', type: 'aws_instance', name: 'web' });
    expect(changes[0].after).toEqual({ instance_type: 't3.micro' });
    expect(changes[1]).toMatchObject({ address: 'aws_s3_bucket.logs', before: null, after: {} });
    expect(changes[3].before).toEqual({ instance_type: 't2.micro' });
    expect(changes[3].after).toEqual({});
    expect(changes[4].after).toEqual({ instance_type: 't3.micro' });
  });

  it('rejects malformed Terraform plan documents', () => {
    expect(() => validatePlanDocument(null)).toThrow(/must be a JSON object/);
    expect(() => validatePlanDocument([])).toThrow(/must be a JSON object/);
    expect(() => validatePlanDocument({ resource_changes: {} })).toThrow(/resource_changes.*must be an array/);
    expect(() => validatePlanDocument({ resource_changes: [null] })).toThrow(/resource_changes\[0\] must be an object/);
    expect(() => validatePlanDocument({ resource_changes: [{}] })).toThrow(/change must be an object/);
    expect(() => validatePlanDocument({ resource_changes: [{ change: { actions: 'create' } }] })).toThrow(
      /actions must be an array of strings/,
    );
    expect(() =>
      validatePlanDocument({ resource_changes: [{ change: { actions: ['create', 7] } }] }),
    ).toThrow(/actions must be an array of strings/);
    expect(() =>
      validatePlanDocument({ resource_changes: Array.from({ length: 10_001 }, () => ({})) }),
    ).toThrow(/exceeds the maximum of 10000 entries/);
    expect(() => evaluatePlan({ resource_changes: 'nope' })).toThrow(PolicyInputError);
  });
});

describe('TF-SEC-001 and TF-SEC-005 ingress controls', () => {
  it('flags public administrative ingress on AWS security groups and rules', () => {
    const group = run([
      rc('aws_security_group', 'web', ['create'], {
        ingress: [{ from_port: 22, to_port: 22, protocol: 'tcp', cidr_blocks: ['0.0.0.0/0'] }],
      }),
    ]);
    expect(ids(group)).toEqual(['TF-SEC-001:aws_security_group.web']);
    expect(group.findings[0].severity).toBe('critical');
    expect(group.findings[0].message).toContain('administrative port');
    expect(group.findings[0].message).toContain('0.0.0.0/0');
    expect(group.passed).toBe(false);

    const allPorts = run([
      rc('aws_security_group', 'all', ['create'], {
        ingress: [{ from_port: 0, to_port: 0, protocol: '-1', ipv6_cidr_blocks: ['::/0'] }],
      }),
    ]);
    expect(ids(allPorts)).toEqual(['TF-SEC-001:aws_security_group.all']);

    const rule = run([
      rc('aws_security_group_rule', 'rdp', ['create'], {
        type: 'ingress',
        from_port: 3389,
        to_port: 3389,
        protocol: 'tcp',
        cidr_blocks: ['0.0.0.0/0'],
      }),
    ]);
    expect(ids(rule)).toEqual(['TF-SEC-001:aws_security_group_rule.rdp']);

    const vpcRule = run([
      rc('aws_vpc_security_group_ingress_rule', 'ssh', ['create'], {
        cidr_ipv4: '0.0.0.0/0',
        from_port: 22,
        to_port: 22,
        ip_protocol: 'tcp',
      }),
    ]);
    expect(ids(vpcRule)).toEqual(['TF-SEC-001:aws_vpc_security_group_ingress_rule.ssh']);

    const egress = run([
      rc('aws_security_group_rule', 'out', ['create'], {
        type: 'egress',
        from_port: 22,
        to_port: 22,
        protocol: 'tcp',
        cidr_blocks: ['0.0.0.0/0'],
      }),
    ]);
    expect(ids(egress)).toEqual([]);
  });

  it('flags public administrative ingress on Azure NSGs and GCP firewalls', () => {
    const azure = run([
      rc('azurerm_network_security_rule', 'ssh', ['create'], {
        direction: 'Inbound',
        access: 'Allow',
        source_address_prefix: '*',
        destination_port_range: '22',
      }),
    ]);
    expect(ids(azure)).toEqual(['TF-SEC-001:azurerm_network_security_rule.ssh']);

    const azureDeny = run([
      rc('azurerm_network_security_rule', 'ssh', ['create'], {
        direction: 'Inbound',
        access: 'Deny',
        source_address_prefix: '*',
        destination_port_range: '22',
      }),
    ]);
    expect(ids(azureDeny)).toEqual([]);

    const gcp = run([
      rc('google_compute_firewall', 'ssh', ['create'], {
        direction: 'INGRESS',
        source_ranges: ['0.0.0.0/0'],
        allow: [{ protocol: 'tcp', ports: ['22'] }],
      }),
    ]);
    expect(ids(gcp)).toEqual(['TF-SEC-001:google_compute_firewall.ssh']);

    const gcpDisabled = run([
      rc('google_compute_firewall', 'ssh', ['create'], {
        disabled: true,
        source_ranges: ['0.0.0.0/0'],
        allow: [{ protocol: 'tcp', ports: ['22'] }],
      }),
    ]);
    expect(ids(gcpDisabled)).toEqual([]);
  });

  it('flags public non-administrative ingress with TF-SEC-005', () => {
    const aws = run([
      rc('aws_security_group', 'http', ['create'], {
        ingress: [{ from_port: 80, to_port: 80, protocol: 'tcp', cidr_blocks: ['0.0.0.0/0'] }],
      }),
    ]);
    expect(ids(aws)).toEqual(['TF-SEC-005:aws_security_group.http']);
    expect(aws.findings[0].severity).toBe('high');
    expect(aws.passed).toBe(true);

    const azure = run([
      rc('azurerm_network_security_rule', 'web', ['create'], {
        direction: 'Inbound',
        access: 'Allow',
        source_address_prefix: 'Internet',
        destination_port_range: '443',
      }),
    ]);
    expect(ids(azure)).toEqual(['TF-SEC-005:azurerm_network_security_rule.web']);

    const gcp = run([
      rc('google_compute_firewall', 'web', ['create'], {
        direction: 'INGRESS',
        source_ranges: ['0.0.0.0/0'],
        allow: [{ protocol: 'tcp', ports: ['80', '443'] }],
      }),
    ]);
    expect(ids(gcp)).toEqual(['TF-SEC-005:google_compute_firewall.web']);
  });

  it('ignores private CIDR ranges and non-tcp protocols', () => {
    const privateIngress = run([
      rc('aws_security_group', 'internal', ['create'], {
        ingress: [{ from_port: 22, to_port: 22, protocol: 'tcp', cidr_blocks: ['10.0.0.0/8'] }],
      }),
    ]);
    expect(ids(privateIngress)).toEqual([]);

    const icmp = run([
      rc('aws_security_group', 'ping', ['create'], {
        ingress: [{ from_port: -1, to_port: -1, protocol: 'icmp', cidr_blocks: ['0.0.0.0/0'] }],
      }),
    ]);
    expect(ids(icmp)).toEqual([]);

    const gcpEgress = run([
      rc('google_compute_firewall', 'out', ['create'], {
        direction: 'EGRESS',
        source_ranges: ['0.0.0.0/0'],
        allow: [{ protocol: 'tcp', ports: ['22'] }],
      }),
    ]);
    expect(ids(gcpEgress)).toEqual([]);
  });
});

describe('TF-SEC-002, TF-SEC-003 and TF-SEC-004 controls', () => {
  it('flags public S3 ACLs', () => {
    const bucket = run([
      rc('aws_s3_bucket', 'public', ['create'], {
        acl: 'public-read',
        server_side_encryption_configuration: true,
      }),
    ]);
    expect(ids(bucket)).toEqual(['TF-SEC-002:aws_s3_bucket.public']);
    expect(bucket.findings[0].severity).toBe('critical');

    const aclResource = run([
      rc('aws_s3_bucket_acl', 'public', ['create'], { acl: 'public-read-write' }),
    ]);
    expect(ids(aclResource)).toEqual(['TF-SEC-002:aws_s3_bucket_acl.public']);

    const privateBucket = run([compliantBucket]);
    expect(ids(privateBucket)).toEqual([]);
  });

  it('flags IAM policies with wildcard actions in Allow statements', () => {
    const stringPolicy = run([
      rc('aws_iam_policy', 'admin', ['create'], {
        policy: JSON.stringify({
          Version: '2012-10-17',
          Statement: [{ Effect: 'Allow', Action: '*', Resource: '*' }],
        }),
      }),
    ]);
    expect(ids(stringPolicy)).toEqual(['TF-SEC-003:aws_iam_policy.admin']);
    expect(stringPolicy.findings[0].severity).toBe('critical');

    const arrayAction = run([
      rc('aws_iam_role_policy', 'mixed', ['create'], {
        policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: ['s3:GetObject', '*'] }] }),
      }),
    ]);
    expect(ids(arrayAction)).toEqual(['TF-SEC-003:aws_iam_role_policy.mixed']);

    const objectPolicy = run([
      rc('aws_iam_role', 'role', ['create'], {
        assume_role_policy: { Statement: { Effect: 'Allow', Action: '*:*' } },
      }),
    ]);
    expect(ids(objectPolicy)).toEqual(['TF-SEC-003:aws_iam_role.role']);

    const deny = run([
      rc('aws_iam_policy', 'deny', ['create'], {
        policy: JSON.stringify({ Statement: [{ Effect: 'Deny', Action: '*' }] }),
      }),
    ]);
    expect(ids(deny)).toEqual([]);

    const scoped = run([
      rc('aws_iam_policy', 'scoped', ['create'], {
        policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: 's3:*' }] }),
      }),
    ]);
    expect(ids(scoped)).toEqual([]);

    const malformed = run([
      rc('aws_iam_policy', 'broken', ['create'], { policy: '{not json' }),
    ]);
    expect(ids(malformed)).toEqual([]);

    const nonIam = run([
      rc('aws_s3_bucket', 'logs', ['create'], {
        policy: JSON.stringify({ Statement: [{ Effect: 'Allow', Action: '*' }] }),
        server_side_encryption_configuration: true,
      }),
    ]);
    expect(ids(nonIam)).toEqual([]);
  });

  it('flags missing encryption at rest for EBS, RDS, EFS and S3', () => {
    const ebs = run([rc('aws_ebs_volume', 'data', ['create'], { size: 20, encrypted: false })]);
    expect(ids(ebs)).toEqual(['TF-SEC-004:aws_ebs_volume.data']);
    expect(ebs.findings[0].severity).toBe('high');

    const encryptedEbs = run([rc('aws_ebs_volume', 'data', ['create'], { size: 20, encrypted: true })]);
    expect(ids(encryptedEbs)).toEqual([]);

    const db = run([rc('aws_db_instance', 'db', ['create'], { storage_encrypted: false })]);
    expect(ids(db)).toEqual(['TF-SEC-004:aws_db_instance.db']);

    const rds = run([rc('aws_rds_cluster', 'db', ['create'], {})]);
    expect(ids(rds)).toEqual(['TF-SEC-004:aws_rds_cluster.db']);

    const efs = run([rc('aws_efs_file_system', 'shared', ['create'], { encrypted: false })]);
    expect(ids(efs)).toEqual(['TF-SEC-004:aws_efs_file_system.shared']);

    const bucket = run([rc('aws_s3_bucket', 'logs', ['create'], { acl: 'private' })]);
    expect(ids(bucket)).toEqual(['TF-SEC-004:aws_s3_bucket.logs']);

    const inlineEncrypted = run([
      rc('aws_s3_bucket', 'logs', ['create'], {
        acl: 'private',
        server_side_encryption_configuration: [{ rule: [{ apply_server_side_encryption_by_default: [{ sse_algorithm: 'AES256' }] }] }],
      }),
    ]);
    expect(ids(inlineEncrypted)).toEqual([]);

    const companion = run([
      rc('aws_s3_bucket', 'logs', ['create'], { bucket: 'private-logs', acl: 'private' }),
      rc('aws_s3_bucket_server_side_encryption_configuration', 'logs', ['create'], {
        bucket: 'private-logs',
        rule: [{}],
      }),
    ]);
    expect(ids(companion)).toEqual([]);

    const companionReference = run([
      rc('aws_s3_bucket', 'logs', ['create'], { bucket: 'unknown-at-plan', acl: 'private' }),
      rc('aws_s3_bucket_server_side_encryption_configuration', 'logs', ['create'], {
        bucket: 'aws_s3_bucket.logs.bucket',
      }),
    ]);
    expect(ids(companionReference)).toEqual([]);
  });
});

describe('TF-SEC-006 to TF-SEC-011 controls', () => {
  it('flags explicit IMDSv1 and accepts IMDSv2', () => {
    const arrayStyle = run([
      rc('aws_instance', 'web', ['create'], {
        metadata_options: [{ http_tokens: 'optional' }],
      }),
    ]);
    expect(ids(arrayStyle)).toEqual(['TF-SEC-006:aws_instance.web']);
    expect(arrayStyle.findings[0].severity).toBe('high');

    const objectStyle = run([
      rc('aws_launch_template', 'web', ['create'], {
        metadata_options: { http_tokens: 'optional' },
      }),
    ]);
    expect(ids(objectStyle)).toEqual(['TF-SEC-006:aws_launch_template.web']);

    const required = run([
      rc('aws_instance', 'web', ['create'], { metadata_options: [{ http_tokens: 'required' }] }),
    ]);
    expect(ids(required)).toEqual([]);

    const absent = run([rc('aws_instance', 'web', ['create'], { instance_type: 't3.micro' })]);
    expect(ids(absent)).toEqual([]);
  });

  it('flags privileged containers and host namespaces in Kubernetes workloads', () => {
    const arrayStyle = run([
      rc('kubernetes_deployment', 'app', ['create'], {
        spec: [{ template: [{ spec: [{ containers: [{ name: 'app', security_context: [{ privileged: true }] }] }] }] }],
      }),
    ]);
    expect(ids(arrayStyle)).toEqual(['TF-SEC-007:kubernetes_deployment.app']);
    expect(arrayStyle.findings[0].severity).toBe('critical');

    const objectStyle = run([
      rc('kubernetes_stateful_set', 'db', ['create'], {
        spec: {
          template: {
            spec: {
              init_containers: [{ name: 'init', security_context: { privileged: true } }],
            },
          },
        },
      }),
    ]);
    expect(ids(objectStyle)).toEqual(['TF-SEC-007:kubernetes_stateful_set.db']);
    expect(objectStyle.findings[0].message).toContain('"init"');

    const hostNetwork = run([
      rc('kubernetes_deployment', 'app', ['create'], {
        spec: [{ template: [{ spec: [{ host_network: true, containers: [{ name: 'app' }] }] }] }],
      }),
    ]);
    expect(ids(hostNetwork)).toEqual(['TF-SEC-011:kubernetes_deployment.app']);
    expect(hostNetwork.findings[0].severity).toBe('high');

    const hostFlags = run([
      rc('kubernetes_pod', 'app', ['create'], {
        spec: { host_pid: true, host_ipc: true, containers: [{ name: 'app' }] },
      }),
    ]);
    expect(ids(hostFlags)).toEqual(['TF-SEC-011:kubernetes_pod.app']);
    expect(hostFlags.findings[0].message).toContain('host_pid, host_ipc');

    const clean = run([
      rc('kubernetes_deployment', 'app', ['create'], {
        spec: [{ template: [{ spec: [{ containers: [{ name: 'app', security_context: [{ privileged: false }] }] }] }] }],
      }),
    ]);
    expect(ids(clean)).toEqual([]);
  });

  it('flags plan deletes and replacements', () => {
    const deleted = run([
      rc('aws_s3_bucket', 'old', ['delete'], null, { acl: 'public-read' }),
    ]);
    expect(ids(deleted)).toEqual(['TF-SEC-008:aws_s3_bucket.old']);
    expect(deleted.findings[0].severity).toBe('high');
    expect(deleted.findings[0].message).toContain('destroyed');

    const replaced = run([
      rc('aws_instance', 'web', ['delete', 'create'], { instance_type: 't3.micro' }, { instance_type: 't2.micro' }),
    ]);
    expect(ids(replaced)).toEqual(['TF-SEC-008:aws_instance.web']);
    expect(replaced.findings[0].message).toContain('replaced');

    const created = run([rc('aws_instance', 'web', ['create'], { instance_type: 't3.micro' })]);
    expect(ids(created)).toEqual([]);

    const noop = run([
      rc('aws_s3_bucket', 'old', ['no-op'], { acl: 'public-read', server_side_encryption_configuration: true }),
    ]);
    expect(ids(noop)).toEqual([]);
    expect(noop.plan.noop).toBe(1);
    expect(noop.plan.evaluated).toBe(0);
  });

  it('flags public GCP IPs and externally exposed Kubernetes services', () => {
    const publicIp = run([
      rc('google_compute_instance', 'vm', ['create'], {
        network_interface: [{ access_config: [{ nat_ip: '1.2.3.4' }] }],
      }),
    ]);
    expect(ids(publicIp)).toEqual(['TF-SEC-009:google_compute_instance.vm']);
    expect(publicIp.findings[0].severity).toBe('medium');

    const privateIp = run([
      rc('google_compute_instance', 'vm', ['create'], { network_interface: [{ access_config: [] }] }),
    ]);
    expect(ids(privateIp)).toEqual([]);

    const loadBalancer = run([
      rc('kubernetes_service', 'web', ['create'], { spec: [{ type: 'LoadBalancer' }] }),
    ]);
    expect(ids(loadBalancer)).toEqual(['TF-SEC-010:kubernetes_service.web']);
    expect(loadBalancer.findings[0].severity).toBe('high');

    const nodePort = run([
      rc('kubernetes_service', 'web', ['create'], { type: 'NodePort' }),
    ]);
    expect(ids(nodePort)).toEqual(['TF-SEC-010:kubernetes_service.web']);

    const clusterIp = run([
      rc('kubernetes_service', 'web', ['create'], { spec: [{ type: 'ClusterIP' }] }),
    ]);
    expect(ids(clusterIp)).toEqual([]);
  });
});

describe('policy enforcement, exclusions and summary', () => {
  it('applies fail_on thresholds without hiding findings', () => {
    const defaultReport = run(unencryptedEbs);
    expect(defaultReport.findings).toHaveLength(1);
    expect(defaultReport.summary.blocking).toBe(0);
    expect(defaultReport.passed).toBe(true);

    const strict = run(unencryptedEbs, { version: 1, fail_on: ['critical', 'high'] });
    expect(strict.summary.blocking).toBe(1);
    expect(strict.passed).toBe(false);

    const reportOnly = run([publicBucket], { version: 1, fail_on: [] });
    expect(reportOnly.findings).toHaveLength(1);
    expect(reportOnly.summary.blocking).toBe(0);
    expect(reportOnly.passed).toBe(true);
  });

  it('honors disabled controls and severity overrides', () => {
    const disabled = run([publicBucket], {
      version: 1,
      controls: { 'TF-SEC-002': { enabled: false } },
    });
    expect(ids(disabled)).toEqual([]);
    expect(disabled.summary.checkedControls).toBe(POLICY_CONTROLS.length - 1);
    expect(disabled.controls.find((control) => control.id === 'TF-SEC-002')).toMatchObject({
      enabled: false,
      findings: 0,
    });

    const downgraded = run([publicBucket], {
      version: 1,
      controls: { 'TF-SEC-002': { severity: 'medium' } },
    });
    expect(downgraded.findings[0].severity).toBe('medium');
    expect(downgraded.passed).toBe(true);

    const upgraded = run([unencryptedEbs[0]], {
      version: 1,
      fail_on: ['critical'],
      controls: { 'TF-SEC-004': { severity: 'critical' } },
    });
    expect(upgraded.findings[0].severity).toBe('critical');
    expect(upgraded.passed).toBe(false);
  });

  it('excludes resources by address or type glob', () => {
    const excluded = run(
      [
        rc('aws_s3_bucket', 'approved_public', ['create'], {
          acl: 'public-read',
          server_side_encryption_configuration: true,
        }),
        rc('aws_s3_bucket', 'other_public', ['create'], {
          acl: 'public-read',
          server_side_encryption_configuration: true,
        }),
        rc('aws_instance', 'legacy', ['delete'], { instance_type: 't2.micro' }),
      ],
      {
        version: 1,
        exclude_resources: ['aws_s3_bucket.approved_*', 'aws_instance'],
      },
    );
    expect(ids(excluded)).toEqual(['TF-SEC-002:aws_s3_bucket.other_public']);
    expect(excluded.plan.excluded).toBe(2);
    expect(excluded.plan.resources).toBe(3);

    const question = run(
      [
        rc('aws_s3_bucket', 'public', ['create'], {
          acl: 'public-read',
          server_side_encryption_configuration: true,
        }),
      ],
      { version: 1, exclude_resources: ['aws_s3_bucket.publi?'] },
    );
    expect(ids(question)).toEqual([]);
    expect(question.plan.excluded).toBe(1);
  });

  it('sorts findings and summarizes counts and plan actions', () => {
    const report = run([
      publicBucket,
      rc('aws_security_group', 'http', ['create'], {
        ingress: [{ from_port: 80, to_port: 80, protocol: 'tcp', cidr_blocks: ['0.0.0.0/0'] }],
      }),
      unencryptedBucket,
      rc('aws_instance', 'web', ['create'], { metadata_options: [{ http_tokens: 'optional' }] }),
      rc('aws_instance', 'old', ['delete'], { instance_type: 't2.micro' }),
      rc('aws_instance', 'same', ['no-op'], { instance_type: 't3.micro' }),
    ]);

    expect(ids(report)).toEqual([
      'TF-SEC-002:aws_s3_bucket.public',
      'TF-SEC-004:aws_s3_bucket.unencrypted',
      'TF-SEC-005:aws_security_group.http',
      'TF-SEC-006:aws_instance.web',
      'TF-SEC-008:aws_instance.old',
    ]);
    expect(report.summary).toEqual({
      total: 5,
      blocking: 1,
      critical: 1,
      high: 4,
      medium: 0,
      low: 0,
      failedControls: 5,
      checkedControls: POLICY_CONTROLS.length,
    });
    expect(report.plan).toEqual({
      resources: 6,
      evaluated: 5,
      create: 4,
      update: 0,
      destroy: 1,
      replace: 0,
      noop: 1,
      excluded: 0,
    });
    expect(report.controls.filter((control) => control.findings > 0)).toHaveLength(5);
  });
});

const unencryptedBucket = rc('aws_s3_bucket', 'unencrypted', ['create'], {
  bucket: 'unencrypted-logs',
  acl: 'private',
});

describe('evaluatePlanDiff and evaluateDesignResources', () => {
  const resource = (
    type: Resource['type'],
    name: string,
    properties: Record<string, unknown> = {},
    id = `${type}:${name}`,
  ): Resource => ({ id, type, name, properties });

  it('maps create, update and delete actions from a Plan Preview diff', () => {
    const diff = computePlanDiff(
      [
        resource('aws_s3_bucket', 'old', { acl: 'public-read', server_side_encryption_configuration: true }),
        resource('aws_instance', 'web', { metadata_options: [{ http_tokens: 'required' }] }),
      ],
      [
        resource('aws_s3_bucket', 'new', { acl: 'public-read', server_side_encryption_configuration: true }),
        resource('aws_instance', 'web', { metadata_options: [{ http_tokens: 'optional' }] }),
      ],
    );
    const report = evaluatePlanDiff(diff);

    expect(ids(report)).toEqual([
      'TF-SEC-002:aws_s3_bucket.new',
      'TF-SEC-006:aws_instance.web',
      'TF-SEC-008:aws_s3_bucket.old',
    ]);
    expect(report.passed).toBe(false);
    expect(report.plan).toMatchObject({ create: 1, update: 1, destroy: 1, replace: 0 });
  });

  it('reports no findings for an unchanged design and handles module deletes', () => {
    const unchanged = computePlanDiff(
      [resource('aws_s3_bucket', 'logs', { acl: 'private', server_side_encryption_configuration: true })],
      [resource('aws_s3_bucket', 'logs', { acl: 'private', server_side_encryption_configuration: true })],
    );
    expect(ids(evaluatePlanDiff(unchanged))).toEqual([]);
    expect(evaluatePlanDiff(unchanged).passed).toBe(true);

    const moduleDelete = computePlanDiff([resource('module', 'vpc')], []);
    expect(ids(evaluatePlanDiff(moduleDelete))).toEqual(['TF-SEC-008:module.vpc']);
  });

  it('evaluates design resources as planned creates', () => {
    const report = evaluateDesignResources([
      resource('aws_s3_bucket', 'public', {
        acl: 'public-read',
        server_side_encryption_configuration: true,
      }),
      resource('module', 'vpc'),
    ]);
    expect(ids(report)).toEqual(['TF-SEC-002:aws_s3_bucket.public']);
    expect(report.plan).toMatchObject({ resources: 2, create: 2, evaluated: 2 });
  });

  it('throws for malformed plan data passed to evaluatePlan', () => {
    expect(() => evaluatePlan('nope')).toThrow(PolicyInputError);
  });
});

describe('policy report formatters', () => {
  const failingReport = run([
    publicBucket,
    unencryptedBucket,
    rc('aws_instance', 'web', ['create'], { metadata_options: [{ http_tokens: 'optional' }] }),
  ]);

  it('renders a Markdown table with escaped untrusted values', () => {
    const weird = evaluatePlan(
      plan(
        {
          address: 'aws_s3_bucket.pub|lic`name\nline',
          type: 'aws_s3_bucket',
          name: 'public',
          change: {
            actions: ['create'],
            before: null,
            after: { acl: 'public-read', server_side_encryption_configuration: true },
          },
        },
      ),
    );
    const markdown = formatPolicyMarkdown(weird);

    expect(markdown).toContain('## IaC Policy Report');
    expect(markdown).toContain('**Result:** FAIL — 1 blocking, 1 total findings');
    expect(markdown).toContain('| CRITICAL | `TF-SEC-002` |');
    expect(markdown).toContain('aws_s3_bucket.pub\\|lic\\`name line');
    expect(markdown).not.toContain('\nline');
    expect(markdown).toContain('_Heuristic static checks');
  });

  it('renders pass, report-only and no-finding Markdown reports', () => {
    const passed = formatPolicyMarkdown(failingReport);
    expect(passed).toContain('**Result:** FAIL — 1 blocking, 3 total findings (1 critical, 2 high, 0 medium, 0 low)');
    expect(passed).toContain('`TF-SEC-002`');
    expect(passed).toContain('`TF-SEC-004`');
    expect(passed).toContain('`TF-SEC-006`');

    const noFindings = formatPolicyMarkdown(run([compliantBucket]));
    expect(noFindings).toContain('**Result:** PASS — 0 blocking, 0 total findings');
    expect(noFindings).toContain('No policy findings for the planned changes.');

    const reportOnly = formatPolicyMarkdown(run([publicBucket], { version: 1, fail_on: [] }));
    expect(reportOnly).toContain('fail on nothing (report-only)');
    expect(reportOnly).toContain('**Result:** PASS — 0 blocking, 1 total findings');
  });

  it('renders text and JSON reports', () => {
    const text = formatPolicyText(failingReport);
    expect(text).toContain('IaC Policy Report');
    expect(text).toContain('Result: FAIL - 1 blocking, 3 total findings (fail on: critical)');
    expect(text).toContain('[CRITICAL] TF-SEC-002 - S3 bucket has a public ACL');
    expect(text).toContain('Resource: aws_s3_bucket.public');
    expect(text).toContain('Remediation:');

    const passedText = formatPolicyText(run([compliantBucket]));
    expect(passedText).toContain('No policy findings.');

    const json = formatPolicyReport(failingReport, 'json');
    expect(JSON.parse(json)).toEqual(failingReport);
    expect(json.endsWith('\n')).toBe(true);
    expect(formatPolicyReport(failingReport, 'text')).toBe(text);
    expect(formatPolicyReport(failingReport, 'markdown')).toBe(formatPolicyMarkdown(failingReport));
  });
});

describe('policy CLI', () => {
  const compliantPlanText = JSON.stringify(plan(compliantBucket));
  const failingPlanText = JSON.stringify(plan(publicBucket));

  it('shows help and exits cleanly', async () => {
    const context = createIo({});
    expect(await runPolicyCli(['--help'], context.io)).toBe(0);
    expect(context.stdout.join('')).toContain('Usage: node <policy-check-script> --plan <plan.json>');
    expect(context.stderr).toEqual([]);

    const shortHelp = createIo({});
    expect(await runPolicyCli(['-h'], shortHelp.io)).toBe(0);
    expect(shortHelp.stdout.join('')).toContain('Exit codes: 0 = pass');
  });

  it('passes compliant plans in all output formats and writes optional output', async () => {
    for (const format of ['markdown', 'text', 'json'] as const) {
      const context = createIo({ 'plan.json': compliantPlanText });
      const code = await runPolicyCli(['--plan', 'plan.json', '--format', format], context.io);
      expect(code, format).toBe(0);
      expect(context.stderr).toEqual([]);
      expect(context.stdout.join('')).toContain(format === 'json' ? '"passed": true' : 'PASS');
    }

    const withOutput = createIo({ 'plan.json': compliantPlanText });
    const code = await runPolicyCli(
      ['--plan=plan.json', '--format=markdown', '--output=report.md'],
      withOutput.io,
    );
    expect(code).toBe(0);
    expect(withOutput.writes['report.md']).toBe(withOutput.stdout.join(''));
    expect(withOutput.writes['report.md']).toContain('## IaC Policy Report');
  });

  it('fails with exit code 1 when a finding matches fail_on', async () => {
    const context = createIo({ 'plan.json': failingPlanText });
    const code = await runPolicyCli(['--plan', 'plan.json'], context.io);
    expect(code).toBe(1);
    expect(context.stderr).toEqual([]);
    expect(context.stdout.join('')).toContain('**Result:** FAIL');
    expect(context.stdout.join('')).toContain('TF-SEC-002');
  });

  it('accepts a custom policy file, including report-only and disabled controls', async () => {
    const policyFiles = {
      'plan.json': failingPlanText,
      'report-only.json': JSON.stringify({ version: 1, fail_on: [] }),
      'disabled.json': JSON.stringify({ version: 1, controls: { 'TF-SEC-002': { enabled: false } } }),
    };

    const reportOnly = createIo(policyFiles);
    expect(await runPolicyCli(['--plan', 'plan.json', '--policy', 'report-only.json'], reportOnly.io)).toBe(0);
    expect(reportOnly.stdout.join('')).toContain('**Result:** PASS');

    const disabled = createIo(policyFiles);
    expect(await runPolicyCli(['--plan', 'plan.json', '--policy', 'disabled.json'], disabled.io)).toBe(0);
    expect(disabled.stdout.join('')).toContain('No policy findings');
  });

  it('returns exit code 2 for usage and input errors', async () => {
    const cases: { args: string[]; files?: Record<string, string>; pattern: RegExp }[] = [
      { args: [], pattern: /Missing required option --plan/ },
      { args: ['--bogus'], pattern: /Unknown option "--bogus"/ },
      { args: ['--plan'], pattern: /Option --plan requires a value/ },
      { args: ['--plan', ''], pattern: /requires a non-empty value/ },
      { args: ['--plan', 'plan.json', 'extra'], pattern: /Unexpected argument "extra"/ },
      { args: ['--plan', 'a.json', '--plan', 'b.json'], pattern: /provided more than once/ },
      { args: ['--plan', 'plan.json', '--format', 'xml'], pattern: /Unsupported format/ },
      { args: ['--plan', 'plan.json', '--output', 'plan.json'], pattern: /Output path must differ/ },
      { args: ['--plan', 'bad\npath'], pattern: /must not contain control characters/ },
      { args: ['--plan', 'a'.repeat(4097)], pattern: /exceeds 4096 characters/ },
    ];
    for (const testCase of cases) {
      const context = createIo(testCase.files ?? {});
      expect(await runPolicyCli(testCase.args, context.io), testCase.args.join(' ')).toBe(2);
      expect(context.stderr.join(''), testCase.args.join(' ')).toMatch(/Policy check error:/);
      expect(context.stderr.join(''), testCase.args.join(' ')).toMatch(testCase.pattern);
    }
  });

  it('returns exit code 2 for unreadable or invalid inputs and output failures', async () => {
    const missingFile = createIo({});
    expect(await runPolicyCli(['--plan', 'missing.json'], missingFile.io)).toBe(2);
    expect(missingFile.stderr.join('')).toContain('Policy check error:');

    const invalidPlan = createIo({ 'plan.json': '{not json' });
    expect(await runPolicyCli(['--plan', 'plan.json'], invalidPlan.io)).toBe(2);
    expect(invalidPlan.stderr.join('')).toContain('Plan file is not valid JSON');

    const invalidPolicyJson = createIo({ 'plan.json': compliantPlanText, 'policy.json': '{not json' });
    expect(await runPolicyCli(['--plan', 'plan.json', '--policy', 'policy.json'], invalidPolicyJson.io)).toBe(2);
    expect(invalidPolicyJson.stderr.join('')).toContain('Policy file is not valid JSON');

    const invalidPolicySchema = createIo({ 'plan.json': compliantPlanText, 'policy.json': '{"version":2}' });
    expect(await runPolicyCli(['--plan', 'plan.json', '--policy', 'policy.json'], invalidPolicySchema.io)).toBe(2);
    expect(invalidPolicySchema.stderr.join('')).toContain('Policy version must be 1');

    const invalidPlanShape = createIo({ 'plan.json': '{"resource_changes":{}}' });
    expect(await runPolicyCli(['--plan', 'plan.json'], invalidPlanShape.io)).toBe(2);
    expect(invalidPlanShape.stderr.join('')).toContain('resource_changes');

    const writeContext = createIo({ 'plan.json': compliantPlanText });
    const writeFailingIo: PolicyCliIo = {
      readText: writeContext.io.readText,
      async writeText() {
        throw new Error('disk full');
      },
      stdout: writeContext.io.stdout,
      stderr: writeContext.io.stderr,
    };
    const code = await runPolicyCli(['--plan', 'plan.json', '--output', 'report.md'], writeFailingIo);
    expect(code).toBe(2);
    expect(writeContext.stderr.join('')).toContain('disk full');
  });
});
