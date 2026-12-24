import type { Resource } from '../types';

/**
 * Client-side plan preview.
 *
 * The designer has no cloud credentials or provider plugins, so a real
 * `terraform plan` cannot run in the browser. This module compares a captured
 * baseline (the "state") with the current design and produces the same
 * resource-level summary a plan would show: which resources are created,
 * updated in place, or destroyed, plus the attributes that differ.
 *
 * Resources are matched by Terraform address (`type.name`, or `module.name`),
 * mirroring how Terraform identifies resources: renaming a resource therefore
 * reports a destroy and a create rather than an update. Visual canvas position
 * is ignored.
 */

export type PlanAction = 'create' | 'update' | 'delete';

export type PlanTool = 'terraform' | 'opentofu';

export interface AttributeChange {
  key: string;
  /** Value in the baseline. `undefined` means the attribute is absent. */
  before: unknown;
  /** Value in the current design. `undefined` means the attribute is absent. */
  after: unknown;
}

export interface ResourceChange {
  /** Terraform-style address, e.g. `aws_instance.web` or `module.vpc`. */
  address: string;
  action: PlanAction;
  resourceId: string;
  type: Resource['type'];
  name: string;
  before: Resource | null;
  after: Resource | null;
  attributeChanges: AttributeChange[];
}

export interface PlanSummary {
  create: number;
  update: number;
  delete: number;
  unchanged: number;
  changed: number;
  total: number;
}

export interface PlanDiff {
  changes: ResourceChange[];
  summary: PlanSummary;
  hasChanges: boolean;
}

export interface PlanFormatOptions {
  /** Tool name used in rendered plan output. Defaults to `terraform`. */
  tool?: PlanTool;
}

const PLAN_TOOL_NAMES: Record<PlanTool, string> = {
  terraform: 'Terraform',
  opentofu: 'OpenTofu',
};

const hasOwn = (record: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);

const compareStrings = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const cloned: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      cloned[key] = cloneValue(nested);
    }
    return cloned as T;
  }
  return value;
}

/** Deep-copy resources so a baseline snapshot is not affected by later edits. */
export function cloneResources(resources: Resource[]): Resource[] {
  return resources.map((resource) => {
    const clone: Resource = {
      ...resource,
      properties: cloneValue(resource.properties ?? {}),
    };
    if (resource.position) {
      clone.position = { ...resource.position };
    }
    return clone;
  });
}

export function resourceAddress(resource: Pick<Resource, 'type' | 'name'>): string {
  return resource.type === 'module' ? `module.${resource.name}` : `${resource.type}.${resource.name}`;
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, nested]) => nested !== undefined)
      .sort(([a], [b]) => compareStrings(a, b));
    return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${canonicalize(nested)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'undefined';
}

function deepEqual(a: unknown, b: unknown): boolean {
  return canonicalize(a) === canonicalize(b);
}

/** Render an attribute value for plan output. Strings are JSON-quoted; nested values stay compact. */
export function formatPlanValue(value: unknown): string {
  if (value === undefined) return 'null';
  if (typeof value === 'string') return JSON.stringify(value);
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value) ?? String(value);
}

/**
 * Compute attribute-level changes between two property bags. Attribute order
 * follows the baseline, then any new attributes in the order they were added.
 */
function diffProperties(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): AttributeChange[] {
  const keys = [...Object.keys(before)];
  for (const key of Object.keys(after)) {
    if (!hasOwn(before, key)) keys.push(key);
  }

  const changes: AttributeChange[] = [];
  for (const key of keys) {
    const beforeValue = hasOwn(before, key) ? before[key] : undefined;
    const afterValue = hasOwn(after, key) ? after[key] : undefined;
    if (!deepEqual(beforeValue, afterValue)) {
      changes.push({ key, before: beforeValue, after: afterValue });
    }
  }
  return changes;
}

function groupByAddress(resources: Resource[]): Map<string, Resource[]> {
  const groups = new Map<string, Resource[]>();
  for (const resource of resources) {
    const address = resourceAddress(resource);
    const group = groups.get(address);
    if (group) group.push(resource);
    else groups.set(address, [resource]);
  }
  return groups;
}

interface AddressPairing {
  pairs: [Resource, Resource][];
  deleted: Resource[];
  created: Resource[];
}

/**
 * Pair resources sharing an address. Stable resource IDs win; leftover entries
 * are paired in order so re-imported designs (which get new IDs) still diff as
 * updates instead of a full destroy/create cycle. Duplicate addresses are
 * therefore supported deterministically.
 */
function pairResources(before: Resource[], after: Resource[]): AddressPairing {
  const remainingAfter = [...after];
  const pairs: [Resource, Resource][] = [];
  const pairedBefore = new Set<Resource>();

  for (const beforeResource of before) {
    const index = remainingAfter.findIndex((candidate) => candidate.id === beforeResource.id);
    if (index !== -1) {
      pairs.push([beforeResource, remainingAfter[index]]);
      pairedBefore.add(beforeResource);
      remainingAfter.splice(index, 1);
    }
  }

  const remainingBefore = before.filter((resource) => !pairedBefore.has(resource));
  const pairCount = Math.min(remainingBefore.length, remainingAfter.length);
  for (let i = 0; i < pairCount; i += 1) {
    pairs.push([remainingBefore[i], remainingAfter[i]]);
  }

  return {
    pairs,
    deleted: remainingBefore.slice(pairCount),
    created: remainingAfter.slice(pairCount),
  };
}

function createChange(action: 'create' | 'delete', resource: Resource, address: string): ResourceChange {
  return {
    address,
    action,
    resourceId: resource.id,
    type: resource.type,
    name: resource.name,
    before: action === 'delete' ? resource : null,
    after: action === 'create' ? resource : null,
    attributeChanges: action === 'create'
      ? diffProperties({}, resource.properties ?? {})
      : diffProperties(resource.properties ?? {}, {}),
  };
}

export function computePlanDiff(baseline: Resource[], current: Resource[]): PlanDiff {
  const baselineGroups = groupByAddress(baseline);
  const currentGroups = groupByAddress(current);
  const addresses = [...new Set([...baselineGroups.keys(), ...currentGroups.keys()])]
    .sort(compareStrings);

  const changes: ResourceChange[] = [];
  let unchanged = 0;

  for (const address of addresses) {
    const beforeList = baselineGroups.get(address) ?? [];
    const afterList = currentGroups.get(address) ?? [];
    const { pairs, deleted, created } = pairResources(beforeList, afterList);

    for (const [beforeResource, afterResource] of pairs) {
      const attributeChanges = diffProperties(
        beforeResource.properties ?? {},
        afterResource.properties ?? {},
      );
      if (attributeChanges.length === 0) {
        unchanged += 1;
        continue;
      }
      changes.push({
        address,
        action: 'update',
        resourceId: afterResource.id,
        type: afterResource.type,
        name: afterResource.name,
        before: beforeResource,
        after: afterResource,
        attributeChanges,
      });
    }

    for (const resource of deleted) {
      changes.push(createChange('delete', resource, address));
    }
    for (const resource of created) {
      changes.push(createChange('create', resource, address));
    }
  }

  const summary: PlanSummary = {
    create: changes.filter((change) => change.action === 'create').length,
    update: changes.filter((change) => change.action === 'update').length,
    delete: changes.filter((change) => change.action === 'delete').length,
    unchanged,
    changed: changes.length,
    total: changes.length + unchanged,
  };

  return { changes, summary, hasChanges: changes.length > 0 };
}

function blockHeader(change: ResourceChange): string {
  return change.type === 'module'
    ? `module "${change.name}"`
    : `resource "${change.type}" "${change.name}"`;
}

const ACTION_VERBS: Record<PlanAction, string> = {
  create: 'will be created',
  update: 'will be updated in-place',
  delete: 'will be destroyed',
};

const ACTION_SYMBOLS: Record<PlanAction, string> = {
  create: '+',
  update: '~',
  delete: '-',
};

/**
 * Render a Terraform-style plan summary:
 *
 *   Terraform will perform the following actions:
 *     # aws_instance.web will be updated in-place
 *     ~ resource "aws_instance" "web" {
 *         ~ instance_type = "t2.micro" -> "t3.micro"
 *       }
 *   Plan: 0 to add, 1 to change, 0 to destroy.
 */
export function formatPlanText(diff: PlanDiff, options: PlanFormatOptions = {}): string {
  const toolName = PLAN_TOOL_NAMES[options.tool ?? 'terraform'];
  const lines: string[] = [];

  if (!diff.hasChanges) {
    lines.push('No changes. Your infrastructure matches the configuration.', '');
  } else {
    lines.push(`${toolName} will perform the following actions:`, '');
    for (const change of diff.changes) {
      lines.push(`  # ${change.address} ${ACTION_VERBS[change.action]}`);
      lines.push(`  ${ACTION_SYMBOLS[change.action]} ${blockHeader(change)} {`);
      for (const attribute of change.attributeChanges) {
        if (change.action === 'create' || attribute.before === undefined) {
          lines.push(`      + ${attribute.key} = ${formatPlanValue(attribute.after)}`);
        } else if (change.action === 'delete' || attribute.after === undefined) {
          lines.push(`      - ${attribute.key} = ${formatPlanValue(attribute.before)}`);
        } else {
          lines.push(
            `      ~ ${attribute.key} = ${formatPlanValue(attribute.before)} -> ${formatPlanValue(attribute.after)}`,
          );
        }
      }
      lines.push('    }', '');
    }
  }

  lines.push(
    `Plan: ${diff.summary.create} to add, ${diff.summary.update} to change, ${diff.summary.delete} to destroy.`,
  );
  return `${lines.join('\n')}\n`;
}

function escapeMarkdownCell(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\|/g, '\\|');
}

/**
 * Render a compact Markdown summary suitable for a pull request comment.
 */
export function formatPlanMarkdown(diff: PlanDiff, options: PlanFormatOptions = {}): string {
  const toolName = PLAN_TOOL_NAMES[options.tool ?? 'terraform'];
  const { create, update, delete: destroy, unchanged } = diff.summary;
  const lines: string[] = [
    `## ${toolName} Plan Preview`,
    '',
    `**Plan:** ${create} to add, ${update} to change, ${destroy} to destroy · ${unchanged} unchanged`,
    '',
  ];

  if (!diff.hasChanges) {
    lines.push('No changes. Your infrastructure matches the baseline configuration.');
  } else {
    lines.push('| Action | Resource | Changed attributes |', '| --- | --- | --- |');
    for (const change of diff.changes) {
      const attributes = change.attributeChanges
        .map((attribute) => `\`${escapeMarkdownCell(attribute.key)}\``)
        .join(', ');
      lines.push(
        `| ${change.action} | \`${escapeMarkdownCell(change.address)}\` | ${attributes || '—'} |`,
      );
    }
  }

  lines.push(
    '',
    '_Static preview generated by IaC WebApps from the captured baseline; no cloud provider calls were made._',
  );
  return `${lines.join('\n')}\n`;
}
