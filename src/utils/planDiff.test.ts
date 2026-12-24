import { describe, expect, it } from 'vitest';
import type { Resource } from '../types';
import {
  cloneResources,
  computePlanDiff,
  formatPlanMarkdown,
  formatPlanText,
  formatPlanValue,
  resourceAddress,
} from './planDiff';

const resource = (
  type: Resource['type'],
  name: string,
  properties: Record<string, unknown> = {},
  id = `${type}:${name}`,
): Resource => ({ id, type, name, properties });

describe('resourceAddress', () => {
  it('uses type.name for resources and module.name for modules', () => {
    expect(resourceAddress({ type: 'aws_instance', name: 'web' })).toBe('aws_instance.web');
    expect(resourceAddress({ type: 'module', name: 'vpc' })).toBe('module.vpc');
  });
});

describe('cloneResources', () => {
  it('deep-copies properties and position so edits to the snapshot do not leak', () => {
    const original: Resource[] = [{
      id: '1',
      type: 'aws_instance',
      name: 'web',
      properties: {
        instance_type: 't2.micro',
        tags: { env: 'dev' },
        security_groups: ['sg-1'],
      },
      position: { x: 10, y: 20 },
    }];

    const clone = cloneResources(original);
    (clone[0].properties.tags as Record<string, unknown>).env = 'prod';
    (clone[0].properties.security_groups as string[]).push('sg-2');
    clone[0].properties.instance_type = 't3.micro';
    clone[0].position!.x = 99;

    expect(original[0].properties).toEqual({
      instance_type: 't2.micro',
      tags: { env: 'dev' },
      security_groups: ['sg-1'],
    });
    expect(original[0].position).toEqual({ x: 10, y: 20 });
    expect(clone).not.toBe(original);
  });
});

describe('computePlanDiff', () => {
  it('reports resources added to the design as creates', () => {
    const current = [resource('aws_instance', 'web', { ami: 'ami-1', instance_type: 't2.micro' })];
    const diff = computePlanDiff([], current);

    expect(diff.hasChanges).toBe(true);
    expect(diff.summary).toEqual({ create: 1, update: 0, delete: 0, unchanged: 0, changed: 1, total: 1 });
    expect(diff.changes).toHaveLength(1);
    expect(diff.changes[0]).toMatchObject({
      address: 'aws_instance.web',
      action: 'create',
      resourceId: 'aws_instance:web',
      type: 'aws_instance',
      name: 'web',
      before: null,
    });
    expect(diff.changes[0].after).toEqual(current[0]);
    expect(diff.changes[0].attributeChanges).toEqual([
      { key: 'ami', before: undefined, after: 'ami-1' },
      { key: 'instance_type', before: undefined, after: 't2.micro' },
    ]);
  });

  it('reports resources removed from the design as deletes', () => {
    const baseline = [resource('aws_s3_bucket', 'old', { bucket: 'old-bucket', acl: 'private' })];
    const diff = computePlanDiff(baseline, []);

    expect(diff.summary).toEqual({ create: 0, update: 0, delete: 1, unchanged: 0, changed: 1, total: 1 });
    expect(diff.changes[0]).toMatchObject({
      address: 'aws_s3_bucket.old',
      action: 'delete',
      after: null,
    });
    expect(diff.changes[0].before).toEqual(baseline[0]);
    expect(diff.changes[0].attributeChanges).toEqual([
      { key: 'bucket', before: 'old-bucket', after: undefined },
      { key: 'acl', before: 'private', after: undefined },
    ]);
  });

  it('reports changed, added and removed attributes on an in-place update', () => {
    const baseline = [resource('aws_instance', 'web', {
      ami: 'ami-1',
      instance_type: 't2.micro',
      key_name: 'old-key',
      tags: { env: 'dev', tier: 'web' },
    })];
    const current = [resource('aws_instance', 'web', {
      ami: 'ami-1',
      instance_type: 't3.micro',
      availability_zone: 'us-east-1a',
      tags: { tier: 'web', env: 'dev' },
    })];

    const diff = computePlanDiff(baseline, current);

    expect(diff.summary).toEqual({ create: 0, update: 1, delete: 0, unchanged: 0, changed: 1, total: 1 });
    expect(diff.changes[0]).toMatchObject({
      address: 'aws_instance.web',
      action: 'update',
      resourceId: 'aws_instance:web',
    });
    expect(diff.changes[0].attributeChanges).toEqual([
      { key: 'instance_type', before: 't2.micro', after: 't3.micro' },
      { key: 'key_name', before: 'old-key', after: undefined },
      { key: 'availability_zone', before: undefined, after: 'us-east-1a' },
    ]);
  });

  it('treats reordered object keys as equal but detects array reordering', () => {
    const baseline = [resource('aws_s3_bucket', 'assets', {
      tags: { env: 'dev', owner: 'platform' },
      policy: { Version: '2012-10-17', Statement: [] },
    })];
    const reordered = [resource('aws_s3_bucket', 'assets', {
      tags: { owner: 'platform', env: 'dev' },
      policy: { Statement: [], Version: '2012-10-17' },
    })];

    expect(computePlanDiff(baseline, reordered).hasChanges).toBe(false);

    const reorderedArray = [resource('aws_s3_bucket', 'assets', {
      tags: { env: 'dev', owner: 'platform' },
      policy: { Version: '2012-10-17', Statement: [{ Effect: 'Deny' }] },
    })];
    const arrayDiff = computePlanDiff(reordered, reorderedArray);
    expect(arrayDiff.summary.update).toBe(1);
    expect(arrayDiff.changes[0].attributeChanges[0].key).toBe('policy');
  });

  it('reports no changes for identical designs, ignoring canvas position', () => {
    const baseline = [
      { ...resource('aws_instance', 'web', { ami: 'ami-1' }), position: { x: 0, y: 0 } },
      resource('module', 'vpc', { cidr: '10.0.0.0/16' }),
    ];
    const current = [
      { ...resource('aws_instance', 'web', { ami: 'ami-1' }), position: { x: 120, y: 80 } },
      resource('module', 'vpc', { cidr: '10.0.0.0/16' }),
    ];

    const diff = computePlanDiff(baseline, current);
    expect(diff.hasChanges).toBe(false);
    expect(diff.changes).toEqual([]);
    expect(diff.summary).toEqual({ create: 0, update: 0, delete: 0, unchanged: 2, changed: 0, total: 2 });
  });

  it('returns an empty plan for empty designs', () => {
    const diff = computePlanDiff([], []);
    expect(diff.hasChanges).toBe(false);
    expect(diff.summary).toEqual({ create: 0, update: 0, delete: 0, unchanged: 0, changed: 0, total: 0 });
  });

  it('treats a resource rename as destroy plus create, matching Terraform addresses', () => {
    const baseline = [resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'id-1')];
    const current = [resource('aws_instance', 'web_v2', { instance_type: 't2.micro' }, 'id-1')];

    const diff = computePlanDiff(baseline, current);
    expect(diff.summary).toEqual({ create: 1, update: 0, delete: 1, unchanged: 0, changed: 2, total: 2 });
    expect(diff.changes.map((change) => `${change.address}:${change.action}`)).toEqual([
      'aws_instance.web:delete',
      'aws_instance.web_v2:create',
    ]);
  });

  it('matches re-imported designs with new IDs by address instead of reporting churn', () => {
    const baseline = [resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'old-id')];
    const unchanged = [resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'new-id')];
    expect(computePlanDiff(baseline, unchanged).summary).toEqual({
      create: 0, update: 0, delete: 0, unchanged: 1, changed: 0, total: 1,
    });

    const changed = [resource('aws_instance', 'web', { instance_type: 't3.micro' }, 'new-id')];
    const diff = computePlanDiff(baseline, changed);
    expect(diff.summary.update).toBe(1);
    expect(diff.changes[0]).toMatchObject({
      action: 'update',
      resourceId: 'new-id',
      before: baseline[0],
      after: changed[0],
    });
    expect(diff.changes[0].attributeChanges).toEqual([
      { key: 'instance_type', before: 't2.micro', after: 't3.micro' },
    ]);
  });

  it('handles duplicate addresses deterministically by pairing IDs first', () => {
    const baseline = [
      resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'a'),
      resource('aws_instance', 'web', { instance_type: 't2.small' }, 'b'),
    ];
    const current = [
      resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'a'),
      resource('aws_instance', 'web', { instance_type: 't2.medium' }, 'b'),
      resource('aws_instance', 'web', { instance_type: 't3.large' }, 'c'),
    ];

    const diff = computePlanDiff(baseline, current);
    expect(diff.summary).toEqual({ create: 1, update: 1, delete: 0, unchanged: 1, changed: 2, total: 3 });
    expect(diff.changes.map((change) => `${change.action}:${change.resourceId}`)).toEqual([
      'update:b',
      'create:c',
    ]);
  });

  it('reports excess duplicates as deletes', () => {
    const baseline = [
      resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'a'),
      resource('aws_instance', 'web', { instance_type: 't2.small' }, 'b'),
    ];
    const current = [resource('aws_instance', 'web', { instance_type: 't2.micro' }, 'a')];

    const diff = computePlanDiff(baseline, current);
    expect(diff.summary).toEqual({ create: 0, update: 0, delete: 1, unchanged: 1, changed: 1, total: 2 });
    expect(diff.changes[0]).toMatchObject({ action: 'delete', resourceId: 'b' });
  });

  it('orders changes by resource address', () => {
    const diff = computePlanDiff(
      [resource('aws_s3_bucket', 'z', { bucket: 'z' })],
      [resource('aws_instance', 'a', { ami: 'ami-1' })],
    );
    expect(diff.changes.map((change) => change.address)).toEqual(['aws_instance.a', 'aws_s3_bucket.z']);
  });

  it('ignores attributes whose value is undefined in both states', () => {
    const baseline = [resource('aws_instance', 'web', { ami: 'ami-1', key_name: undefined })];
    const current = [resource('aws_instance', 'web', { ami: 'ami-1' })];
    expect(computePlanDiff(baseline, current).hasChanges).toBe(false);
  });
});

describe('formatPlanValue', () => {
  it('renders strings, primitives, arrays and nested objects', () => {
    expect(formatPlanValue('hello "world"')).toBe('"hello \\"world\\""');
    expect(formatPlanValue(42)).toBe('42');
    expect(formatPlanValue(true)).toBe('true');
    expect(formatPlanValue(null)).toBe('null');
    expect(formatPlanValue(undefined)).toBe('null');
    expect(formatPlanValue(['a', 'b'])).toBe('["a","b"]');
    expect(formatPlanValue({ a: 1, b: ['x'] })).toBe('{"a":1,"b":["x"]}');
  });
});

describe('formatPlanText', () => {
  const baseline = [
    resource('aws_instance', 'web', { ami: 'ami-1', instance_type: 't2.micro' }),
    resource('aws_s3_bucket', 'old', { bucket: 'old' }),
  ];
  const current = [
    resource('aws_instance', 'web', { ami: 'ami-1', instance_type: 't3.micro', monitoring: true }),
    resource('aws_s3_bucket', 'new', { bucket: 'new' }),
  ];

  it('renders create, update and destroy blocks with a plan summary', () => {
    const diff = computePlanDiff(baseline, current);
    expect(formatPlanText(diff)).toBe([
      'Terraform will perform the following actions:',
      '',
      '  # aws_instance.web will be updated in-place',
      '  ~ resource "aws_instance" "web" {',
      '      ~ instance_type = "t2.micro" -> "t3.micro"',
      '      + monitoring = true',
      '    }',
      '',
      '  # aws_s3_bucket.new will be created',
      '  + resource "aws_s3_bucket" "new" {',
      '      + bucket = "new"',
      '    }',
      '',
      '  # aws_s3_bucket.old will be destroyed',
      '  - resource "aws_s3_bucket" "old" {',
      '      - bucket = "old"',
      '    }',
      '',
      'Plan: 1 to add, 1 to change, 1 to destroy.',
      '',
    ].join('\n'));
  });

  it('renders removed attributes on updates with a minus marker', () => {
    const diff = computePlanDiff(
      [resource('aws_instance', 'web', { ami: 'ami-1', key_name: 'old' })],
      [resource('aws_instance', 'web', { ami: 'ami-1' })],
    );
    expect(formatPlanText(diff)).toContain('      - key_name = "old"');
  });

  it('renders a no-changes plan', () => {
    const diff = computePlanDiff([resource('aws_instance', 'web', { ami: 'ami-1' })], [resource('aws_instance', 'web', { ami: 'ami-1' })]);
    expect(formatPlanText(diff)).toBe([
      'No changes. Your infrastructure matches the configuration.',
      '',
      'Plan: 0 to add, 0 to change, 0 to destroy.',
      '',
    ].join('\n'));
  });

  it('renders module blocks and OpenTofu naming', () => {
    const diff = computePlanDiff([], [resource('module', 'vpc', { name: 'prod', cidr: '10.0.0.0/16' })]);
    const output = formatPlanText(diff, { tool: 'opentofu' });
    expect(output).toContain('OpenTofu will perform the following actions:');
    expect(output).toContain('  # module.vpc will be created');
    expect(output).toContain('  + module "vpc" {');
    expect(output).toContain('      + name = "prod"');
    expect(output).toContain('Plan: 1 to add, 0 to change, 0 to destroy.');
  });
});

describe('formatPlanMarkdown', () => {
  it('renders a summary table for a PR comment', () => {
    const baseline = [
      resource('aws_instance', 'web', { ami: 'ami-1', instance_type: 't2.micro' }),
      resource('aws_s3_bucket', 'old', { bucket: 'old' }),
    ];
    const current = [
      resource('aws_instance', 'web', { ami: 'ami-1', instance_type: 't3.micro', monitoring: true }),
      resource('aws_s3_bucket', 'new', { bucket: 'new' }),
    ];
    const diff = computePlanDiff(baseline, current);

    expect(formatPlanMarkdown(diff)).toBe([
      '## Terraform Plan Preview',
      '',
      '**Plan:** 1 to add, 1 to change, 1 to destroy · 0 unchanged',
      '',
      '| Action | Resource | Changed attributes |',
      '| --- | --- | --- |',
      '| update | `aws_instance.web` | `instance_type`, `monitoring` |',
      '| create | `aws_s3_bucket.new` | `bucket` |',
      '| delete | `aws_s3_bucket.old` | `bucket` |',
      '',
      '_Static preview generated by IaC WebApps from the captured baseline; no cloud provider calls were made._',
      '',
    ].join('\n'));
  });

  it('renders a no-changes message and the unchanged count', () => {
    const diff = computePlanDiff(
      [resource('aws_instance', 'web', { ami: 'ami-1' })],
      [resource('aws_instance', 'web', { ami: 'ami-1' })],
    );
    expect(formatPlanMarkdown(diff)).toBe([
      '## Terraform Plan Preview',
      '',
      '**Plan:** 0 to add, 0 to change, 0 to destroy · 1 unchanged',
      '',
      'No changes. Your infrastructure matches the baseline configuration.',
      '',
      '_Static preview generated by IaC WebApps from the captured baseline; no cloud provider calls were made._',
      '',
    ].join('\n'));
  });

  it('escapes pipes in attribute keys and honours the OpenTofu heading', () => {
    const diff = computePlanDiff(
      [],
      [resource('aws_instance', 'web', { 'weird|key': 'value' })],
    );
    const markdown = formatPlanMarkdown(diff, { tool: 'opentofu' });
    expect(markdown).toContain('## OpenTofu Plan Preview');
    expect(markdown).toContain('`weird\\|key`');
  });
});
