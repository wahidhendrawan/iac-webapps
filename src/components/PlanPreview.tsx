import { useMemo, useState } from 'react';
import { useTerraformStore } from '../store';
import {
  computePlanDiff,
  formatPlanMarkdown,
  formatPlanText,
  formatPlanValue,
} from '../utils/planDiff';
import type { AttributeChange, PlanAction, PlanTool, ResourceChange } from '../utils/planDiff';
import JSZip from 'jszip';
import {
  POLICY_FILE_PATH,
  POLICY_SCRIPT_PATH,
  PLAN_WORKFLOW_PATH,
  generatePlanExportFiles,
  generatePlanPrSummary,
  generatePlanWorkflow,
} from '../utils/githubActionsExport';
import { DEFAULT_POLICY, evaluatePlanDiff } from '../utils/policyCheck';
import type { PolicyFinding, PolicySeverity } from '../utils/policyCheck';
import {
  Camera,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Github,
  GitCompareArrows,
  Info,
  MinusCircle,
  PencilLine,
  PlusCircle,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { ElementType } from 'react';

interface PlanPreviewProps {
  onClose: () => void;
}

const ACTION_STYLES: Record<PlanAction, { label: string; badge: string; icon: ElementType }> = {
  create: { label: 'create', badge: 'bg-emerald-100 text-emerald-800', icon: PlusCircle },
  update: { label: 'update', badge: 'bg-amber-100 text-amber-800', icon: PencilLine },
  delete: { label: 'delete', badge: 'bg-red-100 text-red-800', icon: MinusCircle },
};

const POLICY_SEVERITY_STYLES: Record<PolicySeverity, string> = {
  critical: 'bg-red-100 text-red-800',
  high: 'bg-orange-100 text-orange-800',
  medium: 'bg-amber-100 text-amber-800',
  low: 'bg-slate-100 text-slate-700',
};

function PolicyFindingCard({ finding }: { finding: PolicyFinding }) {
  return (
    <div className="border border-gray-100 bg-white rounded-xl p-4">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span
          className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase ${POLICY_SEVERITY_STYLES[finding.severity]}`}
        >
          {finding.severity}
        </span>
        <code className="text-xs font-bold text-gray-700">{finding.controlId}</code>
        <code className="text-xs text-gray-500 break-all">{finding.resource}</code>
      </div>
      <p className="text-sm font-semibold text-gray-900">{finding.title}</p>
      <p className="text-xs text-gray-600 mt-1">{finding.message}</p>
      <p className="text-xs text-gray-500 mt-2">
        <span className="font-semibold">Remediation:</span> {finding.remediation}
      </p>
    </div>
  );
}

function AttributeDiff({ action, attribute }: { action: PlanAction; attribute: AttributeChange }) {
  const { key, before, after } = attribute;

  if (action === 'create' || (action === 'update' && before === undefined)) {
    return <div className="text-emerald-700 break-all">+ {key} = {formatPlanValue(after)}</div>;
  }
  if (action === 'delete' || (action === 'update' && after === undefined)) {
    return <div className="text-red-700 break-all">- {key} = {formatPlanValue(before)}</div>;
  }
  return (
    <div className="text-amber-700 break-all">
      ~ {key} = {formatPlanValue(before)} <span className="text-gray-400">-&gt;</span> {formatPlanValue(after)}
    </div>
  );
}

function ChangeCard({ change }: { change: ResourceChange }) {
  const style = ACTION_STYLES[change.action];
  const Icon = style.icon;
  const attributeCount = change.attributeChanges.length;

  return (
    <div className="border border-gray-100 rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${style.badge}`}>
          <Icon className="w-3 h-3" />
          {style.label}
        </span>
        <code className="text-sm font-bold text-gray-900 break-all">{change.address}</code>
        <span className="ml-auto text-[10px] text-gray-400 whitespace-nowrap">
          {attributeCount} attribute{attributeCount === 1 ? '' : 's'}
        </span>
      </div>
      {attributeCount === 0 ? (
        <p className="text-xs text-gray-400">No attributes configured.</p>
      ) : (
        <div className="rounded-lg bg-gray-50 border border-gray-100 p-3 font-mono text-xs space-y-1 overflow-x-auto">
          {change.attributeChanges.map((attribute) => (
            <AttributeDiff key={attribute.key} action={change.action} attribute={attribute} />
          ))}
        </div>
      )}
    </div>
  );
}

export function PlanPreview({ onClose }: PlanPreviewProps) {
  const { resources, baselineResources, iacTool, captureBaseline, clearBaseline } = useTerraformStore();
  const [copied, setCopied] = useState<'plan' | 'markdown' | 'workflow' | null>(null);
  const [ciError, setCiError] = useState<string | null>(null);

  const tool: PlanTool = iacTool === 'opentofu' ? 'opentofu' : 'terraform';
  const isTerraformTool = iacTool === 'terraform' || iacTool === 'opentofu';

  const diff = useMemo(
    () => computePlanDiff(baselineResources ?? [], resources),
    [baselineResources, resources],
  );
  const planText = useMemo(() => formatPlanText(diff, { tool }), [diff, tool]);
  const planSummary = useMemo(
    () => (isTerraformTool ? generatePlanPrSummary(diff, { tool }) : formatPlanMarkdown(diff, { tool })),
    [diff, isTerraformTool, tool],
  );
  const planWorkflow = useMemo(
    () => (isTerraformTool ? generatePlanWorkflow({ tool }) : ''),
    [isTerraformTool, tool],
  );
  const policyReport = useMemo(() => evaluatePlanDiff(diff, DEFAULT_POLICY), [diff]);

  const handleCopy = async (text: string, kind: 'plan' | 'markdown' | 'workflow') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied(null);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([planText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${tool}-plan-preview.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const handleDownloadCiBundle = async () => {
    setCiError(null);
    try {
      const zip = new JSZip();
      const files = generatePlanExportFiles(diff, { tool });
      files.forEach((file) => zip.file(file.filename, file.content));
      const blob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${tool}-github-actions-plan.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch {
      setCiError('Could not build the GitHub Actions bundle. Please retry.');
    }
  };

  const summaryItems: { label: string; value: number; color: string }[] = [
    { label: 'Create', value: diff.summary.create, color: 'text-emerald-600' },
    { label: 'Update', value: diff.summary.update, color: 'text-amber-600' },
    { label: 'Delete', value: diff.summary.delete, color: 'text-red-600' },
    { label: 'Unchanged', value: diff.summary.unchanged, color: 'text-gray-600' },
  ];

  return (
    <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh]">
      <div className="px-6 py-4 border-b border-gray-100 flex items-center justify-between bg-slate-800 text-white">
        <div className="flex items-center gap-3">
          <GitCompareArrows className="w-6 h-6" />
          <div>
            <h2 className="text-xl font-bold">Plan Preview</h2>
            <p className="text-xs text-slate-300">Baseline vs current design</p>
          </div>
        </div>
        <button
          onClick={onClose}
          className="p-1 hover:bg-white/20 rounded-lg transition-colors"
          aria-label="Close plan preview"
        >
          <X className="w-6 h-6" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        <div className="p-4 bg-indigo-50 rounded-lg border border-indigo-100 flex gap-3">
          <Info className="w-5 h-5 text-indigo-600 flex-shrink-0" />
          <div className="text-sm text-indigo-800 space-y-1">
            <p>
              Plan preview compares your current design against a captured baseline. Nothing is sent to a cloud provider
              and <code>terraform plan</code> is not executed.
            </p>
            {!isTerraformTool && (
              <p className="text-xs text-indigo-700">
                The diff is computed from the resource model; the rendered plan uses Terraform syntax. GitHub Actions
                plan export is available for Terraform and OpenTofu designs.
              </p>
            )}
          </div>
        </div>

        <section>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Policy check</h3>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold ${
                policyReport.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'
              }`}
            >
              {policyReport.passed
                ? <CheckCircle2 className="w-3.5 h-3.5" />
                : <X className="w-3.5 h-3.5" />}
              {policyReport.passed ? 'Passed' : `${policyReport.summary.blocking} blocking`}
            </span>
          </div>
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
            <p className="text-xs text-slate-600">
              {policyReport.summary.checkedControls} PagerWesi-style controls check the planned changes; findings that match{' '}
              <code>fail_on</code> ({policyReport.failOn.join(', ') || 'nothing'}) fail the CI gate. The exported workflow
              runs the same rules against the live plan JSON using <code>{POLICY_FILE_PATH}</code>.
            </p>
            <div className="flex flex-wrap gap-2 text-[11px] font-semibold">
              <span className="px-2 py-0.5 rounded bg-red-50 text-red-700">
                Critical {policyReport.summary.critical}
              </span>
              <span className="px-2 py-0.5 rounded bg-orange-50 text-orange-700">
                High {policyReport.summary.high}
              </span>
              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700">
                Medium {policyReport.summary.medium}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                Low {policyReport.summary.low}
              </span>
            </div>
            {policyReport.findings.length === 0 ? (
              <div className="flex items-center gap-2 text-sm text-emerald-800">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                <span>No policy findings for the planned changes.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {policyReport.findings.map((finding, index) => (
                  <PolicyFindingCard
                    key={`${finding.controlId}:${finding.resource}:${index}`}
                    finding={finding}
                  />
                ))}
              </div>
            )}
            <p className="text-[11px] text-slate-500">
              {baselineResources === null
                ? 'No baseline is captured yet, so every current resource is treated as a planned create.'
                : 'Scoped to the planned changes against the captured baseline.'}{' '}
              The live CI plan is authoritative for provider-computed values, drift, and replacements.
            </p>
          </div>
        </section>

        {baselineResources === null ? (
          <div className="flex flex-col items-center justify-center py-10 text-center">
            <div className="bg-indigo-50 p-4 rounded-full mb-4">
              <Camera className="w-10 h-10 text-indigo-500" />
            </div>
            <h3 className="text-lg font-bold text-gray-900">Capture a baseline first</h3>
            <p className="text-sm text-gray-500 mt-2 max-w-md">
              Save the current design ({resources.length} resource{resources.length === 1 ? '' : 's'}) as your baseline.
              Then add, edit, or remove resources and reopen Plan Preview to see the changes.
            </p>
            <button
              onClick={captureBaseline}
              className="mt-5 px-5 py-2.5 bg-indigo-600 text-white rounded-lg font-semibold hover:bg-indigo-700 transition-all shadow-lg flex items-center gap-2"
            >
              <Camera className="w-4 h-4" />
              Capture Current Design as Baseline
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {summaryItems.map((item) => (
                <div key={item.label} className="rounded-xl border border-gray-100 bg-gray-50 px-4 py-3">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">{item.label}</div>
                  <div className={`text-2xl font-bold ${item.color}`}>{item.value}</div>
                </div>
              ))}
            </div>

            {diff.hasChanges ? (
              <section>
                <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-3">Resource changes</h3>
                <div className="space-y-3">
                  {diff.changes.map((change) => (
                    <ChangeCard key={`${change.action}:${change.address}:${change.resourceId}`} change={change} />
                  ))}
                </div>
              </section>
            ) : (
              <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-100 rounded-lg">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0" />
                <div className="text-sm text-emerald-800">
                  <strong>No changes.</strong> Current design matches the captured baseline.
                </div>
              </div>
            )}

            <section>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Plan output</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleCopy(planText, 'plan')}
                    className="px-3 py-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-all flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copied === 'plan' ? 'Copied' : 'Copy plan'}
                  </button>
                  <button
                    onClick={() => handleCopy(planSummary, 'markdown')}
                    className="px-3 py-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-all flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {copied === 'markdown' ? 'Copied' : 'Copy PR summary'}
                  </button>
                  <button
                    onClick={handleDownload}
                    className="px-3 py-1.5 text-xs font-semibold text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-50 transition-all flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download .txt
                  </button>
                </div>
              </div>
              <pre className="rounded-lg bg-gray-900 text-gray-100 p-4 text-xs font-mono overflow-x-auto whitespace-pre">
                {planText}
              </pre>
            </section>

            {isTerraformTool && (
            <section>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">GitHub Actions export</h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => handleCopy(planWorkflow, 'workflow')}
                    className="px-3 py-1.5 text-xs font-semibold text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-all flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {copied === 'workflow' ? 'Copied' : 'Copy workflow'}
                  </button>
                  <button
                    onClick={() => void handleDownloadCiBundle()}
                    className="px-3 py-1.5 text-xs font-semibold text-indigo-700 border border-indigo-200 rounded-lg hover:bg-indigo-50 transition-all flex items-center gap-1.5"
                  >
                    <Github className="w-3.5 h-3.5" />
                    Download CI bundle (.zip)
                  </button>
                </div>
              </div>
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-600 space-y-2">
                <p>
                  Export a plan-only pull request workflow at <code>{PLAN_WORKFLOW_PATH}</code> together with a
                  ready-to-paste plan summary. The workflow runs fmt, init, validate, plan, and the bundled policy
                  check, updates a sticky PR comment and the job summary, uploads the text output, and{' '}
                  <strong>never applies changes</strong>.
                </p>
                <p>
                  Actions are pinned to commit SHAs. The bundle contains the workflow, <code>plan-summary.md</code>,{' '}
                  <code>{POLICY_SCRIPT_PATH}</code>, and <code>{POLICY_FILE_PATH}</code>; the PR summary above is the
                  static design-vs-baseline preview and the live plan's <code>plan.json</code> is not uploaded.
                </p>
                {ciError && <p className="text-red-600 font-semibold">{ciError}</p>}
              </div>
            </section>
            )}
          </>
        )}
      </div>

      <div className="px-6 py-4 border-t border-gray-100 bg-gray-50 flex justify-between items-center gap-3">
        {baselineResources !== null ? (
          <>
            <button
              onClick={clearBaseline}
              className="px-3 py-2 text-red-600 text-sm font-semibold hover:text-red-700 hover:bg-red-50 rounded-lg transition-all flex items-center gap-2"
            >
              <Trash2 className="w-4 h-4" />
              Clear Baseline
            </button>
            <div className="flex gap-3">
              <button
                onClick={captureBaseline}
                className="px-4 py-2 border border-indigo-300 text-indigo-700 rounded-lg font-semibold hover:bg-indigo-50 transition-all flex items-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                Refresh Baseline
              </button>
              <button
                onClick={onClose}
                className="px-6 py-2 bg-slate-800 text-white rounded-lg font-semibold hover:bg-slate-900 transition-all"
              >
                Close
              </button>
            </div>
          </>
        ) : (
          <div className="w-full flex justify-end">
            <button
              onClick={onClose}
              className="px-6 py-2 bg-slate-800 text-white rounded-lg font-semibold hover:bg-slate-900 transition-all"
            >
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
