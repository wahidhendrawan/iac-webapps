/**
 * PagerWesi-style IaC policy check.
 *
 * Evaluates Terraform/OpenTofu plan JSON (`terraform show -json tfplan`) or a
 * browser-side plan diff against a small, declarative policy catalog. The
 * engine is dependency-free and runs both in the browser (Plan Preview) and in
 * Node.js 24+ as a stand-alone CLI, so the design-time preview and the CI gate
 * share one implementation.
 *
 * This module deliberately has no runtime imports: the exported CI script is
 * produced by embedding this source verbatim and running it with Node's
 * built-in TypeScript type stripping. Only `import type` statements are
 * allowed here.
 */

import type { Resource } from '../types';
import type { PlanDiff } from './planDiff';

export const POLICY_VERSION = 1;
/** Upper bound for an untrusted plan JSON file (50 MiB), matching PagerWesi's Terraform audit. */
export const MAX_PLAN_BYTES = 50 * 1024 * 1024;
/** Upper bound for a policy document (1 MiB). */
export const MAX_POLICY_BYTES = 1024 * 1024;
/** Upper bound for resource changes evaluated from a single plan. */
export const MAX_RESOURCE_CHANGES = 10_000;
export const MAX_EXCLUDE_PATTERNS = 100;
export const MAX_EXCLUDE_PATTERN_LENGTH = 200;

export type PolicySeverity = 'critical' | 'high' | 'medium' | 'low';
export type PolicyFormat = 'markdown' | 'text' | 'json';

export type PolicyControlId =
  | 'TF-SEC-001'
  | 'TF-SEC-002'
  | 'TF-SEC-003'
  | 'TF-SEC-004'
  | 'TF-SEC-005'
  | 'TF-SEC-006'
  | 'TF-SEC-007'
  | 'TF-SEC-008'
  | 'TF-SEC-009'
  | 'TF-SEC-010'
  | 'TF-SEC-011';

export interface PolicyControlInfo {
  id: PolicyControlId;
  title: string;
  defaultSeverity: PolicySeverity;
  remediation: string;
}

/** Built-in controls, inspired by PagerWesi's Terraform plan audit controls. */
export const POLICY_CONTROLS: readonly PolicyControlInfo[] = [
  {
    id: 'TF-SEC-001',
    title: 'Security group allows unrestricted administrative ingress',
    defaultSeverity: 'critical',
    remediation:
      'Restrict ingress to trusted CIDR ranges and avoid exposing SSH/RDP to the internet; use a bastion host or VPN.',
  },
  {
    id: 'TF-SEC-002',
    title: 'S3 bucket has a public ACL',
    defaultSeverity: 'critical',
    remediation: 'Set the ACL to private and grant access through bucket policies or presigned URLs.',
  },
  {
    id: 'TF-SEC-003',
    title: 'IAM policy allows wildcard actions',
    defaultSeverity: 'critical',
    remediation: 'Replace wildcard Action "*" with the least-privilege actions the workload needs.',
  },
  {
    id: 'TF-SEC-004',
    title: 'Resource lacks encryption at rest',
    defaultSeverity: 'high',
    remediation:
      'Enable encryption at rest (for example S3 server-side encryption, encrypted EBS volumes, or RDS storage_encrypted = true).',
  },
  {
    id: 'TF-SEC-005',
    title: 'Ingress is open to the public internet',
    defaultSeverity: 'high',
    remediation:
      'Restrict public ingress to known CIDR ranges or place the workload behind a load balancer, VPN, or private network.',
  },
  {
    id: 'TF-SEC-006',
    title: 'EC2 instance explicitly allows IMDSv1',
    defaultSeverity: 'high',
    remediation: 'Set metadata_options.http_tokens = "required" to enforce IMDSv2.',
  },
  {
    id: 'TF-SEC-007',
    title: 'Kubernetes container runs privileged',
    defaultSeverity: 'critical',
    remediation: 'Remove privileged: true from container security contexts unless strictly required.',
  },
  {
    id: 'TF-SEC-008',
    title: 'Plan destroys or replaces resources',
    defaultSeverity: 'high',
    remediation:
      'Review the destroy/replace before applying; use create_before_destroy, moved blocks, or a staged migration when replacement is unintended.',
  },
  {
    id: 'TF-SEC-009',
    title: 'GCP instance has a public IP address',
    defaultSeverity: 'medium',
    remediation:
      'Remove access_config and use Cloud NAT or a private IP unless public access is required.',
  },
  {
    id: 'TF-SEC-010',
    title: 'Kubernetes service is externally exposed',
    defaultSeverity: 'high',
    remediation:
      'Use ClusterIP for internal services or restrict LoadBalancer/NodePort exposure with firewall rules and source ranges.',
  },
  {
    id: 'TF-SEC-011',
    title: 'Kubernetes workload shares host namespaces',
    defaultSeverity: 'high',
    remediation:
      'Remove host_network, host_pid, and host_ipc unless the workload explicitly requires host-level access.',
  },
];

const CONTROL_BY_ID = new Map<string, PolicyControlInfo>(
  POLICY_CONTROLS.map((control) => [control.id, control]),
);

const SEVERITY_ORDER: Record<PolicySeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const SEVERITY_VALUES: readonly PolicySeverity[] = ['critical', 'high', 'medium', 'low'];

export interface PolicyControlOverride {
  enabled?: boolean;
  severity?: PolicySeverity;
}

export interface PolicyDocument {
  version: 1;
  fail_on?: PolicySeverity[];
  exclude_resources?: string[];
  controls?: Partial<Record<PolicyControlId, PolicyControlOverride>>;
}

/**
 * Default policy: critical findings block the gate, everything else is
 * reported. Tune `fail_on` in `iac-policy.json` for stricter enforcement.
 */
export const DEFAULT_POLICY: PolicyDocument = {
  version: 1,
  fail_on: ['critical'],
  exclude_resources: [],
  controls: {},
};

export interface EffectivePolicyControl {
  id: PolicyControlId;
  title: string;
  enabled: boolean;
  severity: PolicySeverity;
  remediation: string;
}

export interface NormalizedPolicy {
  version: 1;
  failOn: PolicySeverity[];
  excludeResources: string[];
  controls: EffectivePolicyControl[];
}

export interface PolicyFinding {
  controlId: PolicyControlId;
  title: string;
  severity: PolicySeverity;
  resource: string;
  message: string;
  remediation: string;
}

export interface PolicyControlResult {
  id: PolicyControlId;
  title: string;
  severity: PolicySeverity;
  enabled: boolean;
  findings: number;
}

export interface PolicyPlanSummary {
  resources: number;
  evaluated: number;
  create: number;
  update: number;
  destroy: number;
  replace: number;
  noop: number;
  excluded: number;
}

export interface PolicyReportSummary {
  total: number;
  blocking: number;
  critical: number;
  high: number;
  medium: number;
  low: number;
  failedControls: number;
  checkedControls: number;
}

export interface PolicyReport {
  version: 1;
  passed: boolean;
  failOn: PolicySeverity[];
  findings: PolicyFinding[];
  summary: PolicyReportSummary;
  plan: PolicyPlanSummary;
  controls: PolicyControlResult[];
}

/** Validation or usage error. CLI exit code 2; never a policy failure. */
export class PolicyInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyInputError';
  }
}

type UnknownRecord = Record<string, unknown>;

function isPlainRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asRecord(value: unknown): UnknownRecord | null {
  return isPlainRecord(value) ? value : null;
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null) return [];
  return [value];
}

function firstRecord(value: unknown): UnknownRecord | null {
  if (Array.isArray(value)) return asRecord(value[0]);
  return asRecord(value);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asStringList(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function stripControlCharacters(value: string): string {
  let result = '';
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    result += code < 0x20 || code === 0x7f ? ' ' : character;
  }
  return result;
}

/** Collapse control characters and bound untrusted plan values used in reports. */
function cleanText(value: string, maxLength = 200): string {
  const cleaned = stripControlCharacters(value).replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, Math.max(0, maxLength - 3))}...`;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function isPolicySeverity(value: unknown): value is PolicySeverity {
  return typeof value === 'string' && (SEVERITY_VALUES as readonly string[]).includes(value);
}

function normalizeFailOn(value: unknown): PolicySeverity[] {
  if (value === undefined) return ['critical'];
  if (!Array.isArray(value)) {
    throw new PolicyInputError('Policy field "fail_on" must be an array of severities.');
  }
  const severities: PolicySeverity[] = [];
  for (const item of value) {
    if (!isPolicySeverity(item)) {
      throw new PolicyInputError(
        'Policy field "fail_on" contains an invalid severity; use critical, high, medium, or low.',
      );
    }
    if (!severities.includes(item)) severities.push(item);
  }
  return severities;
}

function normalizeExcludeResources(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new PolicyInputError('Policy field "exclude_resources" must be an array of glob patterns.');
  }
  if (value.length > MAX_EXCLUDE_PATTERNS) {
    throw new PolicyInputError(
      `Policy field "exclude_resources" exceeds the maximum of ${MAX_EXCLUDE_PATTERNS} patterns.`,
    );
  }
  const patterns: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new PolicyInputError('Policy field "exclude_resources" must contain only strings.');
    }
    const pattern = item.trim();
    if (pattern === '') {
      throw new PolicyInputError('Policy field "exclude_resources" contains an empty pattern.');
    }
    if (pattern.length > MAX_EXCLUDE_PATTERN_LENGTH) {
      throw new PolicyInputError(
        `Policy field "exclude_resources" pattern exceeds ${MAX_EXCLUDE_PATTERN_LENGTH} characters.`,
      );
    }
    if (hasControlCharacters(pattern)) {
      throw new PolicyInputError('Policy field "exclude_resources" contains control characters.');
    }
    if (!patterns.includes(pattern)) patterns.push(pattern);
  }
  return patterns;
}

function normalizeControlOverrides(
  value: unknown,
): Partial<Record<PolicyControlId, PolicyControlOverride>> {
  if (value === undefined) return {};
  if (!isPlainRecord(value)) {
    throw new PolicyInputError('Policy field "controls" must be an object keyed by control id.');
  }
  const overrides: Partial<Record<PolicyControlId, PolicyControlOverride>> = {};
  for (const [id, rawOverride] of Object.entries(value)) {
    if (!CONTROL_BY_ID.has(id)) {
      throw new PolicyInputError(`Policy references unknown control "${cleanText(id, 80)}".`);
    }
    if (!isPlainRecord(rawOverride)) {
      throw new PolicyInputError(`Policy override for "${id}" must be an object.`);
    }
    for (const key of Object.keys(rawOverride)) {
      if (key !== 'enabled' && key !== 'severity') {
        throw new PolicyInputError(
          `Policy override for "${id}" has unknown field "${cleanText(key, 80)}"; use enabled or severity.`,
        );
      }
    }
    const override: PolicyControlOverride = {};
    if (rawOverride.enabled !== undefined) {
      if (typeof rawOverride.enabled !== 'boolean') {
        throw new PolicyInputError(`Policy override for "${id}" has a non-boolean "enabled" value.`);
      }
      override.enabled = rawOverride.enabled;
    }
    if (rawOverride.severity !== undefined) {
      if (!isPolicySeverity(rawOverride.severity)) {
        throw new PolicyInputError(`Policy override for "${id}" has an invalid "severity" value.`);
      }
      override.severity = rawOverride.severity;
    }
    overrides[id as PolicyControlId] = override;
  }
  return overrides;
}

/** Validate and resolve a policy document, filling in defaults. */
export function normalizePolicy(input?: unknown): NormalizedPolicy {
  const source: unknown = input === undefined || input === null ? DEFAULT_POLICY : input;
  if (!isPlainRecord(source)) {
    throw new PolicyInputError('Policy must be a JSON object.');
  }
  const allowedKeys = new Set(['version', 'fail_on', 'exclude_resources', 'controls']);
  for (const key of Object.keys(source)) {
    if (!allowedKeys.has(key)) {
      throw new PolicyInputError(
        `Unknown policy field "${cleanText(key, 80)}"; allowed fields are version, fail_on, exclude_resources, controls.`,
      );
    }
  }
  if (source.version !== POLICY_VERSION) {
    throw new PolicyInputError(`Policy version must be ${POLICY_VERSION}.`);
  }
  const failOn = normalizeFailOn(source.fail_on);
  const excludeResources = normalizeExcludeResources(source.exclude_resources);
  const overrides = normalizeControlOverrides(source.controls);
  const controls: EffectivePolicyControl[] = POLICY_CONTROLS.map((definition) => {
    const override = overrides[definition.id];
    return {
      id: definition.id,
      title: definition.title,
      enabled: override?.enabled ?? true,
      severity: override?.severity ?? definition.defaultSeverity,
      remediation: definition.remediation,
    };
  });
  return { version: POLICY_VERSION, failOn, excludeResources, controls };
}

/** Parse and normalize a policy JSON file, enforcing the size bound. */
export function parsePolicyDocument(text: string): NormalizedPolicy {
  if (typeof text !== 'string') {
    throw new PolicyInputError('Policy content must be a string.');
  }
  if (byteLength(text) > MAX_POLICY_BYTES) {
    throw new PolicyInputError(`Policy exceeds the maximum size of ${MAX_POLICY_BYTES} bytes.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new PolicyInputError('Policy file is not valid JSON.');
  }
  return normalizePolicy(parsed);
}

/** Parse an untrusted plan JSON file, enforcing the size bound. */
export function parsePlanDocument(text: string): unknown {
  if (typeof text !== 'string') {
    throw new PolicyInputError('Plan content must be a string.');
  }
  if (byteLength(text) > MAX_PLAN_BYTES) {
    throw new PolicyInputError(`Plan exceeds the maximum size of ${MAX_PLAN_BYTES} bytes.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new PolicyInputError('Plan file is not valid JSON.');
  }
}

export type PlanChangeKind = 'create' | 'update' | 'replace' | 'delete' | 'noop';

export interface NormalizedPlanChange {
  address: string;
  type: string;
  name: string;
  actions: string[];
  kind: PlanChangeKind;
  before: UnknownRecord | null;
  after: UnknownRecord;
}

function classifyActions(actions: string[]): PlanChangeKind {
  const hasCreate = actions.includes('create');
  const hasDelete = actions.includes('delete');
  const hasUpdate = actions.includes('update');
  if (hasCreate && hasDelete) return 'replace';
  if (hasDelete) return 'delete';
  if (hasCreate) return 'create';
  if (hasUpdate) return 'update';
  return 'noop';
}

/** Validate the shape of Terraform plan JSON and normalize resource changes. */
export function validatePlanDocument(plan: unknown): NormalizedPlanChange[] {
  if (!isPlainRecord(plan)) {
    throw new PolicyInputError('Terraform plan must be a JSON object.');
  }
  const rawChanges = plan.resource_changes;
  if (rawChanges !== undefined && !Array.isArray(rawChanges)) {
    throw new PolicyInputError('Terraform plan field "resource_changes" must be an array.');
  }
  const entries = rawChanges ?? [];
  if (entries.length > MAX_RESOURCE_CHANGES) {
    throw new PolicyInputError(
      `Terraform plan resource_changes exceeds the maximum of ${MAX_RESOURCE_CHANGES} entries.`,
    );
  }

  return entries.map((entry, index) => {
    if (!isPlainRecord(entry)) {
      throw new PolicyInputError(`Terraform plan resource_changes[${index}] must be an object.`);
    }
    if (!isPlainRecord(entry.change)) {
      throw new PolicyInputError(
        `Terraform plan resource_changes[${index}].change must be an object.`,
      );
    }
    const rawActions = entry.change.actions;
    if (!Array.isArray(rawActions) || !rawActions.every((action) => typeof action === 'string')) {
      throw new PolicyInputError(
        `Terraform plan resource_changes[${index}].change.actions must be an array of strings.`,
      );
    }
    const actions = (rawActions as string[]).map((action) => action.toLowerCase());
    const type = asString(entry.type) ?? '';
    const name = asString(entry.name) ?? '';
    const rawAddress = asString(entry.address);
    const address = rawAddress && rawAddress.trim() !== ''
      ? rawAddress
      : type && name
        ? `${type}.${name}`
        : 'unknown';
    return {
      address,
      type,
      name,
      actions,
      kind: classifyActions(actions),
      before: asRecord(entry.change.before),
      after: asRecord(entry.change.after) ?? {},
    };
  });
}

type PortRange = [number, number];

interface IngressExposure {
  cidr: string;
  ports: string;
  admin: boolean;
}

const ADMIN_PORTS = [22, 3389];
const PUBLIC_SOURCES = new Set(['*', '0.0.0.0/0', '::/0', 'internet', 'any']);
const S3_PUBLIC_ACLS = new Set(['public-read', 'public-read-write']);
const ENCRYPTION_FIELDS: Record<string, string> = {
  aws_ebs_volume: 'encrypted',
  aws_db_instance: 'storage_encrypted',
  aws_rds_cluster: 'storage_encrypted',
  aws_efs_file_system: 'encrypted',
};

function toPort(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 && value <= 65535 ? value : null;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^\d{1,5}$/.test(text)) return null;
  const port = Number(text);
  return port <= 65535 ? port : null;
}

function toPortRange(value: unknown): PortRange | null {
  if (typeof value === 'number') {
    const port = toPort(value);
    return port === null ? null : [port, port];
  }
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  if (text === '' ) return null;
  if (text === '*' || text === 'any' || text === 'all') return [0, 65535];
  const match = /^(\d{1,5})(?:\s*-\s*(\d{1,5}))?$/.exec(text);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] === undefined ? start : Number(match[2]);
  if (start > end || end > 65535) return null;
  return [start, end];
}

function normalizePortRanges(values: unknown[]): 'all' | PortRange[] | null {
  const ranges: PortRange[] = [];
  for (const value of values) {
    const range = toPortRange(value);
    if (!range) continue;
    if (range[0] === 0 && range[1] === 65535) return 'all';
    ranges.push(range);
  }
  return ranges.length > 0 ? ranges : null;
}

function awsPortRanges(
  protocolValue: unknown,
  fromPortValue: unknown,
  toPortValue: unknown,
): 'all' | PortRange[] | null {
  const protocol = (asString(protocolValue) ?? '').toLowerCase();
  if (protocol === '-1' || protocol === 'all') return 'all';
  if (protocol !== '' && protocol !== 'tcp' && protocol !== 'udp' && protocol !== '6' && protocol !== '17') {
    return null;
  }
  const from = toPort(fromPortValue);
  const to = toPort(toPortValue);
  if (from === null && to === null) return null;
  const start = from ?? to ?? 0;
  const end = to ?? from ?? 0;
  if (start === 0 && end === 65535) return 'all';
  return [[start, end]];
}

function isAdminRange(ranges: 'all' | PortRange[]): boolean {
  if (ranges === 'all') return true;
  return ranges.some(([start, end]) => ADMIN_PORTS.some((port) => start <= port && port <= end));
}

function formatPortRanges(ranges: 'all' | PortRange[]): string {
  if (ranges === 'all') return 'all ports';
  return ranges.map(([start, end]) => (start === end ? String(start) : `${start}-${end}`)).join(', ');
}

function isPublicSource(value: string): boolean {
  return PUBLIC_SOURCES.has(value.trim().toLowerCase());
}

function exposuresFor(cidrs: string[], ranges: 'all' | PortRange[]): IngressExposure[] {
  const admin = isAdminRange(ranges);
  const ports = formatPortRanges(ranges);
  return cidrs.map((cidr) => ({ cidr, ports, admin }));
}

function dedupeExposures(exposures: IngressExposure[]): IngressExposure[] {
  const seen = new Set<string>();
  const result: IngressExposure[] = [];
  for (const exposure of exposures) {
    const key = `${exposure.cidr}|${exposure.ports}|${exposure.admin ? 'admin' : 'other'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(exposure);
  }
  return result;
}

function publicAwsIngress(change: NormalizedPlanChange): IngressExposure[] {
  const { type, after } = change;
  const exposures: IngressExposure[] = [];

  if (type === 'aws_security_group') {
    for (const item of asList(after.ingress)) {
      const rule = asRecord(item);
      if (!rule) continue;
      const cidrs = [
        ...asStringList(rule.cidr_blocks),
        ...asStringList(rule.ipv6_cidr_blocks),
        ...asStringList(rule.cidr_ipv4),
        ...asStringList(rule.cidr_ipv6),
      ].filter(isPublicSource);
      if (cidrs.length === 0) continue;
      const ranges = awsPortRanges(rule.protocol ?? rule.ip_protocol, rule.from_port, rule.to_port);
      if (ranges) exposures.push(...exposuresFor(cidrs, ranges));
    }
    return exposures;
  }

  if (type === 'aws_security_group_rule') {
    const ruleType = (asString(after.type) ?? 'ingress').toLowerCase();
    if (ruleType === 'egress') return [];
    const cidrs = [
      ...asStringList(after.cidr_blocks),
      ...asStringList(after.ipv6_cidr_blocks),
    ].filter(isPublicSource);
    if (cidrs.length === 0) return [];
    const ranges = awsPortRanges(after.protocol, after.from_port, after.to_port);
    return ranges ? exposuresFor(cidrs, ranges) : [];
  }

  if (type === 'aws_vpc_security_group_ingress_rule') {
    const cidrs = [
      ...asStringList(after.cidr_ipv4),
      ...asStringList(after.cidr_ipv6),
    ].filter(isPublicSource);
    if (cidrs.length === 0) return [];
    const ranges = awsPortRanges(after.ip_protocol, after.from_port, after.to_port);
    return ranges ? exposuresFor(cidrs, ranges) : [];
  }

  return [];
}

function publicAzureIngress(change: NormalizedPlanChange): IngressExposure[] {
  if (change.type !== 'azurerm_network_security_rule') return [];
  const after = change.after;
  const direction = (asString(after.direction) ?? 'Inbound').toLowerCase();
  if (direction !== 'inbound') return [];
  const access = (asString(after.access) ?? 'Allow').toLowerCase();
  if (access !== 'allow') return [];
  const cidrs = [
    ...asStringList(after.source_address_prefix),
    ...asStringList(after.source_address_prefixes),
  ].filter(isPublicSource);
  if (cidrs.length === 0) return [];
  const portValues = [
    ...asStringList(after.destination_port_range),
    ...asStringList(after.destination_port_ranges),
  ];
  const ranges = portValues.length === 0 ? 'all' : normalizePortRanges(portValues);
  return ranges ? exposuresFor(cidrs, ranges) : [];
}

function publicGcpIngress(change: NormalizedPlanChange): IngressExposure[] {
  if (change.type !== 'google_compute_firewall') return [];
  const after = change.after;
  if (after.disabled === true) return [];
  const direction = (asString(after.direction) ?? 'INGRESS').toUpperCase();
  if (direction !== 'INGRESS') return [];
  const cidrs = asStringList(after.source_ranges).filter(isPublicSource);
  if (cidrs.length === 0) return [];
  const exposures: IngressExposure[] = [];
  for (const item of asList(after.allow)) {
    const allow = asRecord(item);
    if (!allow) continue;
    const portValues = asStringList(allow.ports);
    const ranges = portValues.length === 0 ? 'all' : normalizePortRanges(portValues);
    if (!ranges) continue;
    exposures.push(...exposuresFor(cidrs, ranges));
  }
  return exposures;
}

function publicIngressExposures(change: NormalizedPlanChange): IngressExposure[] {
  return dedupeExposures([
    ...publicAwsIngress(change),
    ...publicAzureIngress(change),
    ...publicGcpIngress(change),
  ]);
}

function hasInlineS3Encryption(value: unknown): boolean {
  if (value === true) return true;
  if (Array.isArray(value)) return value.length > 0;
  return asRecord(value) !== null;
}

function hasS3Encryption(change: NormalizedPlanChange, changes: NormalizedPlanChange[]): boolean {
  if (hasInlineS3Encryption(change.after.server_side_encryption_configuration)) return true;
  const bucketName = asString(change.after.bucket);
  for (const other of changes) {
    if (other.type !== 'aws_s3_bucket_server_side_encryption_configuration') continue;
    const reference = asString(other.after.bucket);
    if (!reference || reference.trim() === '') continue;
    if (bucketName !== null && reference === bucketName) return true;
    if (
      reference.includes(`aws_s3_bucket.${change.name}`)
      || reference.includes(change.address)
    ) {
      return true;
    }
  }
  return false;
}

function iamStatements(value: unknown): UnknownRecord[] | null {
  let document = value;
  if (typeof document === 'string') {
    const text = document.trim();
    if (text === '') return null;
    try {
      document = JSON.parse(text);
    } catch {
      return null;
    }
  }
  const root = asRecord(document);
  if (!root) return null;
  const rawStatements = root.Statement ?? root.statement;
  if (rawStatements === undefined) return null;
  return asList(rawStatements)
    .map((statement) => asRecord(statement))
    .filter((statement): statement is UnknownRecord => statement !== null);
}

function hasIamWildcardAction(value: unknown): boolean {
  const statements = iamStatements(value);
  if (!statements) return false;
  return statements.some((statement) => {
    const effect = (asString(statement.Effect) ?? asString(statement.effect) ?? '').toLowerCase();
    if (effect !== 'allow') return false;
    const actions = asStringList(statement.Action ?? statement.action);
    return actions.some((action) => {
      const normalized = action.trim();
      return normalized === '*' || normalized === '*:*';
    });
  });
}

function k8sPodSpec(after: UnknownRecord): UnknownRecord | null {
  const spec = firstRecord(after.spec);
  if (!spec) return null;
  const template = firstRecord(spec.template);
  const templateSpec = template ? firstRecord(template.spec) : null;
  if (templateSpec) return templateSpec;
  const jobTemplate = firstRecord(spec.job_template);
  if (jobTemplate) {
    const jobSpec = firstRecord(jobTemplate.spec);
    const jobSpecTemplate = jobSpec ? firstRecord(jobSpec.template) : null;
    const podSpec = jobSpecTemplate ? firstRecord(jobSpecTemplate.spec) : null;
    if (podSpec) return podSpec;
  }
  if (
    spec.containers !== undefined
    || spec.init_containers !== undefined
    || spec.host_network !== undefined
    || spec.host_pid !== undefined
    || spec.host_ipc !== undefined
  ) {
    return spec;
  }
  return null;
}

function k8sContainers(podSpec: UnknownRecord): UnknownRecord[] {
  return [...asList(podSpec.containers), ...asList(podSpec.init_containers)]
    .map((container) => asRecord(container))
    .filter((container): container is UnknownRecord => container !== null);
}

function containerName(container: UnknownRecord): string {
  return cleanText(asString(container.name) ?? 'unnamed', 80) || 'unnamed';
}

function ingressFindingMessage(exposures: IngressExposure[], admin: boolean): string {
  const cidrs = [...new Set(exposures.map((exposure) => cleanText(exposure.cidr, 80)))];
  const ports = [...new Set(exposures.map((exposure) => cleanText(exposure.ports, 80)))];
  if (admin) {
    return `Public ingress from ${cidrs.join(', ')} reaches administrative port(s) (${ports.join('; ')}).`;
  }
  return `Public ingress from ${cidrs.join(', ')} is open to ${ports.join('; ')}.`;
}

interface ControlContext {
  change: NormalizedPlanChange;
  changes: NormalizedPlanChange[];
  control: EffectivePolicyControl;
}

type ControlEvaluator = (context: ControlContext) => PolicyFinding[];

function finding(context: ControlContext, message: string): PolicyFinding {
  return {
    controlId: context.control.id,
    title: context.control.title,
    severity: context.control.severity,
    resource: cleanText(context.change.address, 512) || 'unknown',
    message,
    remediation: context.control.remediation,
  };
}

const CONTROL_EVALUATORS: Record<PolicyControlId, ControlEvaluator> = {
  'TF-SEC-001': (context) => {
    const exposures = publicIngressExposures(context.change).filter((exposure) => exposure.admin);
    if (exposures.length === 0) return [];
    return [finding(context, ingressFindingMessage(exposures, true))];
  },

  'TF-SEC-002': (context) => {
    const { type, after } = context.change;
    if (type !== 'aws_s3_bucket' && type !== 'aws_s3_bucket_acl') return [];
    const acl = (asString(after.acl) ?? '').trim().toLowerCase();
    if (!S3_PUBLIC_ACLS.has(acl)) return [];
    return [finding(context, `S3 bucket ACL "${cleanText(acl, 40)}" grants public access.`)];
  },

  'TF-SEC-003': (context) => {
    const { type, after } = context.change;
    if (!type.includes('iam')) return [];
    const candidates = [after.policy, after.assume_role_policy];
    if (!candidates.some(hasIamWildcardAction)) return [];
    return [finding(context, 'IAM policy allows wildcard Action "*" in an Allow statement.')];
  },

  'TF-SEC-004': (context) => {
    const { type, after } = context.change;
    if (type === 'aws_s3_bucket') {
      if (hasS3Encryption(context.change, context.changes)) return [];
      return [finding(context, 'S3 bucket is not configured for server-side encryption.')];
    }
    const field = ENCRYPTION_FIELDS[type];
    if (!field || after[field] === true) return [];
    return [finding(context, `Resource does not enable encryption at rest (${field} is not true).`)];
  },

  'TF-SEC-005': (context) => {
    const exposures = publicIngressExposures(context.change).filter((exposure) => !exposure.admin);
    if (exposures.length === 0) return [];
    return [finding(context, ingressFindingMessage(exposures, false))];
  },

  'TF-SEC-006': (context) => {
    const { type, after } = context.change;
    if (type !== 'aws_instance' && type !== 'aws_launch_template') return [];
    const metadataOptions = firstRecord(after.metadata_options);
    const tokens = (asString(metadataOptions?.http_tokens) ?? '').toLowerCase();
    if (tokens !== 'optional') return [];
    return [finding(context, 'metadata_options.http_tokens is "optional", which permits IMDSv1.')];
  },

  'TF-SEC-007': (context) => {
    const { type, after } = context.change;
    if (!type.startsWith('kubernetes_')) return [];
    const podSpec = k8sPodSpec(after);
    if (!podSpec) return [];
    const privileged: string[] = [];
    for (const container of k8sContainers(podSpec)) {
      const securityContext = firstRecord(container.security_context);
      if (securityContext?.privileged === true) privileged.push(containerName(container));
    }
    if (privileged.length === 0) return [];
    return [finding(context, `Container(s) ${privileged.map((name) => `"${name}"`).join(', ')} run with privileged: true.`)];
  },

  'TF-SEC-008': (context) => {
    if (context.change.kind === 'delete') {
      return [finding(context, 'Resource will be destroyed by this plan.')];
    }
    if (context.change.kind === 'replace') {
      return [finding(context, 'Resource will be replaced (destroyed and recreated) by this plan.')];
    }
    return [];
  },

  'TF-SEC-009': (context) => {
    const { type, after } = context.change;
    if (type !== 'google_compute_instance') return [];
    const hasPublicInterface = asList(after.network_interface).some((item) => {
      const networkInterface = asRecord(item);
      if (!networkInterface) return false;
      const accessConfigs = networkInterface.access_config;
      if (Array.isArray(accessConfigs)) return accessConfigs.length > 0;
      return asRecord(accessConfigs) !== null;
    });
    if (!hasPublicInterface) return [];
    return [finding(context, 'network_interface.access_config assigns a public IP address.')];
  },

  'TF-SEC-010': (context) => {
    const { type, after } = context.change;
    if (type !== 'kubernetes_service') return [];
    const spec = firstRecord(after.spec);
    const serviceType = asString(after.type) ?? asString(spec?.type) ?? '';
    if (serviceType !== 'LoadBalancer' && serviceType !== 'NodePort') return [];
    return [finding(context, `Service type "${cleanText(serviceType, 40)}" can be reached from outside the cluster.`)];
  },

  'TF-SEC-011': (context) => {
    const { type, after } = context.change;
    if (!type.startsWith('kubernetes_')) return [];
    const podSpec = k8sPodSpec(after);
    if (!podSpec) return [];
    const flags: string[] = [];
    if (podSpec.host_network === true) flags.push('host_network');
    if (podSpec.host_pid === true) flags.push('host_pid');
    if (podSpec.host_ipc === true) flags.push('host_ipc');
    if (flags.length === 0) return [];
    return [finding(context, `Pod spec enables ${flags.join(', ')}.`)];
  },
};

function compileGlob(pattern: string): RegExp {
  let expression = '^';
  for (const character of pattern) {
    if (character === '*') expression += '.*';
    else if (character === '?') expression += '.';
    else expression += character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${expression}$`);
}

function isExcluded(change: NormalizedPlanChange, matchers: RegExp[]): boolean {
  return matchers.some((matcher) => matcher.test(change.address) || matcher.test(change.type));
}

function compareFindings(a: PolicyFinding, b: PolicyFinding): number {
  const bySeverity = SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity];
  if (bySeverity !== 0) return bySeverity;
  if (a.controlId !== b.controlId) return a.controlId < b.controlId ? -1 : 1;
  if (a.resource !== b.resource) return a.resource < b.resource ? -1 : 1;
  if (a.message === b.message) return 0;
  return a.message < b.message ? -1 : 1;
}

function evaluateWithPolicy(plan: unknown, policy: NormalizedPolicy): PolicyReport {
  const changes = validatePlanDocument(plan);
  const matchers = policy.excludeResources.map(compileGlob);
  const findings: PolicyFinding[] = [];
  const findingsByControl = new Map<PolicyControlId, number>();
  const planSummary: PolicyPlanSummary = {
    resources: changes.length,
    evaluated: 0,
    create: 0,
    update: 0,
    destroy: 0,
    replace: 0,
    noop: 0,
    excluded: 0,
  };
  const enabledControls = policy.controls.filter((control) => control.enabled);

  for (const change of changes) {
    if (change.kind === 'noop') {
      planSummary.noop += 1;
      continue;
    }
    planSummary.evaluated += 1;
    if (change.kind === 'create') planSummary.create += 1;
    else if (change.kind === 'update') planSummary.update += 1;
    else if (change.kind === 'delete') planSummary.destroy += 1;
    else if (change.kind === 'replace') planSummary.replace += 1;

    if (isExcluded(change, matchers)) {
      planSummary.excluded += 1;
      continue;
    }

    for (const control of enabledControls) {
      // A deleted resource has no post-change configuration: security rules
      // over it would only produce false positives, so only the destructive
      // change control applies.
      if (change.kind === 'delete' && control.id !== 'TF-SEC-008') continue;
      const evaluator = CONTROL_EVALUATORS[control.id];
      const controlFindings = evaluator({ change, changes, control });
      if (controlFindings.length === 0) continue;
      findingsByControl.set(
        control.id,
        (findingsByControl.get(control.id) ?? 0) + controlFindings.length,
      );
      findings.push(...controlFindings);
    }
  }

  findings.sort(compareFindings);

  const counts: Record<PolicySeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const item of findings) counts[item.severity] += 1;
  const blocking = findings.filter((item) => policy.failOn.includes(item.severity)).length;

  const controls: PolicyControlResult[] = POLICY_CONTROLS.map((definition) => {
    const effective = policy.controls.find((control) => control.id === definition.id);
    return {
      id: definition.id,
      title: definition.title,
      severity: effective?.severity ?? definition.defaultSeverity,
      enabled: effective?.enabled ?? false,
      findings: findingsByControl.get(definition.id) ?? 0,
    };
  });
  const failedControls = controls.filter((control) => control.enabled && control.findings > 0).length;

  return {
    version: POLICY_VERSION,
    passed: blocking === 0,
    failOn: [...policy.failOn],
    findings,
    summary: {
      total: findings.length,
      blocking,
      critical: counts.critical,
      high: counts.high,
      medium: counts.medium,
      low: counts.low,
      failedControls,
      checkedControls: enabledControls.length,
    },
    plan: planSummary,
    controls,
  };
}

/**
 * Evaluate a Terraform/OpenTofu plan JSON document against a policy document.
 * Throws `PolicyInputError` for malformed policies or plans.
 */
export function evaluatePlan(plan: unknown, policyInput?: unknown): PolicyReport {
  return evaluateWithPolicy(plan, normalizePolicy(policyInput));
}

/**
 * Evaluate a browser-side Plan Preview diff. Create/update/delete actions are
 * mapped onto Terraform plan JSON semantics so the same controls run in the
 * UI and in CI.
 */
export function evaluatePlanDiff(diff: PlanDiff, policyInput?: unknown): PolicyReport {
  const resourceChanges = diff.changes.map((change) => ({
    address: change.address,
    type: change.type,
    name: change.name,
    change: {
      actions: [change.action],
      before: change.before ? change.before.properties ?? {} : null,
      after: change.after ? change.after.properties ?? {} : null,
    },
  }));
  return evaluatePlan({ resource_changes: resourceChanges }, policyInput);
}

/** Build a pseudo plan from raw design resources (all treated as planned creates). */
export function evaluateDesignResources(
  resources: Resource[],
  policyInput?: unknown,
): PolicyReport {
  const resourceChanges = resources.map((resource) => ({
    address: resource.type === 'module' ? `module.${resource.name}` : `${resource.type}.${resource.name}`,
    type: resource.type,
    name: resource.name,
    change: {
      actions: ['create'],
      before: null,
      after: resource.properties ?? {},
    },
  }));
  return evaluatePlan({ resource_changes: resourceChanges }, policyInput);
}

function mdCell(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/`/g, '\\`')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function failOnLabel(failOn: PolicySeverity[]): string {
  return failOn.length > 0 ? failOn.map((severity) => `\`${severity}\``).join(', ') : 'nothing (report-only)';
}

/** Render a compact Markdown policy report for job summaries and PR comments. */
export function formatPolicyMarkdown(report: PolicyReport): string {
  const { summary, plan } = report;
  const lines: string[] = [
    '## IaC Policy Report',
    '',
    `**Result:** ${report.passed ? 'PASS' : 'FAIL'} — ${summary.blocking} blocking, ${summary.total} total findings (${summary.critical} critical, ${summary.high} high, ${summary.medium} medium, ${summary.low} low)`,
    '',
    `**Plan:** ${plan.evaluated} changes evaluated (${plan.create} create, ${plan.update} update, ${plan.destroy} destroy, ${plan.replace} replace) · ${plan.noop} no-op · ${plan.excluded} excluded`,
    '',
    `**Policy:** fail on ${failOnLabel(report.failOn)} · ${summary.checkedControls} controls checked · ${summary.failedControls} with findings`,
    '',
  ];
  if (report.findings.length === 0) {
    lines.push('No policy findings for the planned changes.');
  } else {
    lines.push(
      '| Severity | Control | Resource | Finding | Remediation |',
      '| --- | --- | --- | --- | --- |',
    );
    for (const item of report.findings) {
      lines.push(
        `| ${item.severity.toUpperCase()} | \`${item.controlId}\` | \`${mdCell(item.resource)}\` | ${mdCell(item.message)} | ${mdCell(item.remediation)} |`,
      );
    }
  }
  lines.push(
    '',
    '_Heuristic static checks run against Terraform/OpenTofu plan JSON or the Plan Preview diff; no cloud calls were made. Review the plan before applying._',
  );
  return `${lines.join('\n')}\n`;
}

/** Render a plain-text policy report. */
export function formatPolicyText(report: PolicyReport): string {
  const { summary, plan } = report;
  const lines: string[] = [
    'IaC Policy Report',
    `Result: ${report.passed ? 'PASS' : 'FAIL'} - ${summary.blocking} blocking, ${summary.total} total findings (fail on: ${report.failOn.length > 0 ? report.failOn.join(', ') : 'nothing'})`,
    `Plan: ${plan.evaluated} evaluated (${plan.create} create, ${plan.update} update, ${plan.destroy} destroy, ${plan.replace} replace), ${plan.noop} no-op, ${plan.excluded} excluded`,
    `Controls: ${summary.checkedControls} checked, ${summary.failedControls} with findings`,
  ];
  if (report.findings.length === 0) {
    lines.push('', 'No policy findings.');
  } else {
    lines.push('', `Findings (${summary.total} total, ${summary.blocking} blocking):`);
    for (const item of report.findings) {
      lines.push(
        `  [${item.severity.toUpperCase()}] ${item.controlId} - ${item.title}`,
        `    Resource: ${item.resource}`,
        `    Detail: ${item.message}`,
        `    Remediation: ${item.remediation}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

/** Format a report as Markdown, text, or JSON. */
export function formatPolicyReport(report: PolicyReport, format: PolicyFormat): string {
  if (format === 'json') return `${JSON.stringify(report, null, 2)}\n`;
  if (format === 'text') return formatPolicyText(report);
  return formatPolicyMarkdown(report);
}

export const POLICY_CLI_USAGE = `Usage: node <policy-check-script> --plan <plan.json> [options]

Evaluate a Terraform/OpenTofu plan JSON (terraform show -json tfplan) against
PagerWesi-style IaC policy controls. Requires Node.js 24+ (built-in TypeScript
type stripping).

Options:
  --plan <path>      Terraform plan JSON (required)
  --policy <path>    Policy JSON (default: built-in policy)
  --format <format>  markdown | text | json (default: markdown)
  --output <path>    Also write the report to this file
  --help, -h         Show this help

Exit codes: 0 = pass, 1 = blocking policy finding, 2 = usage or input error.
`;

export interface PolicyCliIo {
  readText(path: string, maxBytes: number): Promise<string>;
  writeText(path: string, content: string): Promise<void>;
  stdout(text: string): void;
  stderr(text: string): void;
}

interface CliArguments {
  plan?: string;
  policy?: string;
  format: PolicyFormat;
  output?: string;
}

const CLI_FORMATS: readonly PolicyFormat[] = ['markdown', 'text', 'json'];

function validateCliPath(value: string, label: string): string {
  if (value.length === 0) {
    throw new PolicyInputError(`${label} must not be empty.`);
  }
  if (value.length > 4096) {
    throw new PolicyInputError(`${label} exceeds 4096 characters.`);
  }
  if (hasControlCharacters(value)) {
    throw new PolicyInputError(`${label} must not contain control characters.`);
  }
  return value;
}

function parseCliArguments(argv: string[]): CliArguments {
  const options: CliArguments = { format: 'markdown' };
  const seen = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('-')) {
      throw new PolicyInputError(`Unexpected argument "${cleanText(argument, 80)}".`);
    }
    let name = argument;
    let value: string | undefined;
    const equalsIndex = argument.indexOf('=');
    if (equalsIndex !== -1) {
      name = argument.slice(0, equalsIndex);
      value = argument.slice(equalsIndex + 1);
    }
    if (name !== '--plan' && name !== '--policy' && name !== '--format' && name !== '--output') {
      throw new PolicyInputError(`Unknown option "${cleanText(name, 80)}".`);
    }
    if (seen.has(name)) {
      throw new PolicyInputError(`Option ${name} was provided more than once.`);
    }
    seen.add(name);
    if (value === undefined) {
      index += 1;
      if (index >= argv.length) {
        throw new PolicyInputError(`Option ${name} requires a value.`);
      }
      value = argv[index];
    }
    if (value === '') {
      throw new PolicyInputError(`Option ${name} requires a non-empty value.`);
    }
    if (name === '--format') {
      if (!(CLI_FORMATS as readonly string[]).includes(value)) {
        throw new PolicyInputError('Unsupported format; use markdown, text, or json.');
      }
      options.format = value as PolicyFormat;
      continue;
    }
    const path = validateCliPath(value, `Value for ${name}`);
    if (name === '--plan') options.plan = path;
    else if (name === '--policy') options.policy = path;
    else options.output = path;
  }
  if (options.output !== undefined) {
    if (options.output === options.plan || options.output === options.policy) {
      throw new PolicyInputError('Output path must differ from the plan and policy paths.');
    }
  }
  return options;
}

/**
 * Run the policy CLI with injected I/O. Returns the process exit code:
 * 0 = pass, 1 = blocking finding, 2 = usage/input error.
 */
export async function runPolicyCli(argv: string[], io: PolicyCliIo): Promise<number> {
  try {
    if (argv.includes('--help') || argv.includes('-h')) {
      io.stdout(POLICY_CLI_USAGE);
      return 0;
    }
    const options = parseCliArguments(argv);
    if (options.plan === undefined) {
      throw new PolicyInputError('Missing required option --plan <path>.');
    }
    const planText = await io.readText(options.plan, MAX_PLAN_BYTES);
    const policyText = options.policy === undefined
      ? null
      : await io.readText(options.policy, MAX_POLICY_BYTES);
    const plan = parsePlanDocument(planText);
    const policy = policyText === null ? normalizePolicy() : parsePolicyDocument(policyText);
    const report = evaluateWithPolicy(plan, policy);
    const formatted = formatPolicyReport(report, options.format);
    if (options.output !== undefined) {
      await io.writeText(options.output, formatted);
    }
    io.stdout(formatted);
    return report.passed ? 0 : 1;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unexpected error.';
    io.stderr(`Policy check error: ${message}\n`);
    return 2;
  }
}
