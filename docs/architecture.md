# Architecture: IaC WebApps

## Purpose

IaC WebApps is a browser-based, client-side SPA for visually designing infrastructure and generating production-ready IaC configurations. Users drag-and-drop cloud resources onto a canvas, configure properties in a form, and export to Terraform, OpenTofu, Pulumi (TypeScript), or Helm Charts. An integrated DevSecOps scanner identifies common misconfigurations before deployment.

## Architecture Overview

```
Browser SPA (React 19 + TypeScript)
  ├─ Visual Designer (React Flow canvas)
  ├─ Configuration Form (resource properties)
  ├─ Code Preview (HCL / Pulumi TS / Helm YAML)
  ├─ Security Scanner (static analysis)
  ├─ Plan Preview (baseline diff + GitHub Actions export)
  ├─ AI Copilot (DeepSeek / OpenAI + guardrails)
  └─ Zustand Store (persisted state)
```

**Key constraint**: No backend for core functionality. IaC generation, cost estimation, and security scanning run entirely in-browser. API keys for AI providers are stored only in session memory, never persisted to localStorage.

## Design & Components

### Core State (`src/store.ts`)

Zustand store with `persist` middleware (localStorage):
- `resources: Resource[]` — canvas nodes with type, name, properties, position
- `baselineResources: Resource[] | null` — deep-copied snapshot taken by Plan Preview; `null` until a baseline is captured
- `selectedResourceId: string | null` — current form context
- `providerSettings: AllProviderSettings` — per-provider config (regions, credentials)
- `backend: BackendConfig | null` — remote state backend config
- `devopsSettings: DevOpsSettings` — CI/CD provider, branch name
- `iacTool: IaCTool` — `terraform` | `opentofu` | `pulumi` | `helm`
- `aiSettings: AISettings` — AI provider + API key (key not persisted)

Sensitive fields (password, secret, token, api_key, etc.) are stripped before persistence via `stripSensitiveProviderSettings()`.

### Data Model (`src/types.ts`)

```typescript
interface Resource {
  id: string;
  type: ResourceType;      // e.g., 'aws_instance', 'kubernetes_deployment'
  name: string;
  properties: Record<string, unknown>;
  position?: { x: number; y: number };
}

interface ResourceSchema {
  type: ResourceType;
  provider: ProviderType;
  name: string;
  description: string;
  fields: ResourceField[];
}
```

Provider/resource schemas are defined in `src/data/providers.ts` and `src/data/templates.ts`.

### IaC Generators (`src/utils/`)

| Generator | Output | Key Function |
|---|---|---|
| `generator.ts` | Terraform / OpenTofu HCL | `generateHCL()`, `generateTerraformFiles()` |
| `pulumiGenerator.ts` | Pulumi TypeScript | `generatePulumiFiles()` |
| `helmGenerator.ts` | Helm Chart YAML | `generateHelmFiles()` |
| `hclParser.ts` | Reverse import | `parseHCL()` — converts existing `.tf` to resources |
| `planDiff.ts` | Plan preview | `computePlanDiff()`, `formatPlanText()`, `formatPlanMarkdown()` |
| `githubActionsExport.ts` | GitHub Actions export | `generatePlanWorkflow()`, `generatePlanPrSummary()`, `generatePlanExportFiles()` |
| `copilotGuardrails.ts` | AI Copilot guardrails | `redactSecrets()`, `detectPromptInjection()`, `validateHcl()`, `evaluateUserPrompt()`, `evaluateAssistantResponse()` |

All generators accept `Resource[]` + provider settings + optional backend/devops config and return `TerraformFile[]` (filename + content pairs).

### Plan Preview (`src/utils/planDiff.ts`)

Client-side diff between a captured baseline (the "state") and the current design:

- `cloneResources()` deep-copies resources so later edits do not mutate the baseline.
- `computePlanDiff(baseline, current)` matches resources by Terraform address (`type.name`, or `module.name` for modules). Resources only in the current design are `create`; only in the baseline are `delete`; resources present in both with different properties are `update` with per-attribute `before`/`after` values.
- Matching is Terraform-shaped: renaming a resource reports a destroy plus a create, while re-imported designs (new resource IDs, same address) still diff as updates. When several resources share an address, stable IDs pair first and the rest pair in order.
- Attribute comparison ignores object key order and canvas position, but detects array reordering and added/removed attributes. Values are rendered as JSON-style literals; nested values stay compact.
- `formatPlanText()` renders Terraform-style output (`+`, `~`, `-` blocks plus the `Plan: X to add, Y to change, Z to destroy.` line); `formatPlanMarkdown()` renders a compact table for pull request comments.

Limitations: the SPA has no provider plugins or credentials, so no provider calls are made and replacement/force-new semantics, computed attributes, and drift against real cloud state are not evaluated. The preview is a design-vs-baseline diff, not a substitute for `terraform plan` in CI.

### Plan Preview → GitHub Actions export (`src/utils/githubActionsExport.ts`)

- `generatePlanWorkflow(options)` renders a plan-only pull-request workflow for Terraform or OpenTofu. The workflow runs `fmt -check`, `init`, `validate`, and `plan`; writes a summary to `$GITHUB_STEP_SUMMARY`; updates a sticky PR comment with `gh pr comment --edit-last --create-if-none`; uploads `plan.txt` and `plan-summary.md`; and fails the job when the plan fails. It never runs `apply`, never uploads the binary `tfplan`, and never embeds credentials.
- All actions are pinned to commit SHAs (`actions/checkout`, `hashicorp/setup-terraform` or `opentofu/setup-opentofu`, `actions/upload-artifact`). Options (`tool`, `version`, `workingDirectory`, `workflowPath`) are validated before interpolation so they cannot inject YAML or shell content.
- `generatePlanPrSummary(diff, options)` combines `formatPlanMarkdown()` with workflow instructions and a note that the browser preview is static while the live plan is authoritative.
- `generatePlanExportFiles(diff, options)` returns the workflow plus `plan-summary.md`; `PlanPreview.tsx` downloads them as a ZIP bundle and can copy the workflow or PR summary to the clipboard.
- Fork PRs are planned but skipped for comments because the `pull_request` token is read-only. Provider/backend credentials must be supplied as repository secrets.

### Security Scanner (`src/utils/securityScanner.ts`)

Static analysis on `Resource[]` returning `SecurityFinding[]`:
- Checks for public S3 buckets, open SSH/HTTP security groups, hardcoded secrets
- Severity levels: `low`, `medium`, `high`, `critical`
- Used by `SecurityReport.tsx` component
- SARIF export via `sarifExport.ts`

### AI Copilot (`src/components/AICopilot.tsx`)

Natural language → resource creation via DeepSeek-V3 or OpenAI GPT-4o:
- User describes infrastructure in plain text
- AI returns resource definitions matching provider schemas
- API key stored only in session (not persisted)
- All prompts and responses pass through `copilotGuardrails.ts` before leaving the browser or changing the design

### AI Copilot Guardrails (`src/utils/copilotGuardrails.ts`)

Client-side, provider-agnostic checks (no backend required):

- **Secret redaction** (`redactSecrets`): scans prompts, chat history, model responses, and HCL for AWS access key IDs, GitHub tokens, API keys, Slack tokens, JWTs, bearer/basic credentials, URL credentials, PEM private keys, sensitive heredocs, and literal credential assignments. Values are replaced with `[REDACTED:<kind>]`; findings expose only rule kind and count. Variable references (`var.*`, `local.*`), functions (`env(...)`), `${...}` interpolations, booleans, numbers, placeholders, and already-redacted values are preserved.
- **Prompt injection** (`detectPromptInjection`, `evaluateUserPrompt`): high-risk patterns (instruction overrides, system-prompt or credential extraction, role/jailbreak attempts, injected chat delimiters) block the request before any provider call; medium-risk shell-command requests warn but proceed. Secret redaction runs first, so blocked prompts still store only redacted text. Blocked prompts are excluded from provider history, prior user messages are wrapped in `<user_request>` data blocks, and the system prompt appends explicit guardrail instructions (`COPILOT_GUARDRAIL_ADDENDUM`).
- **HCL validation** (`validateHcl`): a comment/string/heredoc-aware masker plus structural scanner checks balanced `{}`/`[]`/`()`, block labels, allowed resource types (`COPILOT_HCL_RESOURCE_TYPES`), top-level expressions, hardcoded credentials, `local-exec`/`remote-exec` provisioners, and suspicious shell payloads (download-and-execute pipes, destructive `rm`, world-writable `chmod`, reverse shells, `eval`/base64 pipes). Unknown top-level blocks are warnings; high-severity findings reject the block.
- **Response acceptance** (`evaluateAssistantResponse`): validates fenced `hcl`/`terraform`/`tf` blocks (and bare Terraform-looking fences), replaces rejected blocks with a readable notice, strips and allow-lists `[ACTION:ADD_RESOURCE:<type>]` tags against `COPILOT_RESOURCE_TYPES`, redacts secrets in the remaining prose, and returns `action: null` whenever validation fails. The UI never executes model output.
- **UI**: `AICopilot.tsx` shows a Guardrails badge, styles guardrail notices separately, displays only redacted prompts, and uses the returned `action` to add at most one allow-listed resource.

Limitations: the validator is not a complete HCL parser and does not evaluate expressions, provider schemas, or remote modules. Regex redaction can miss novel secret formats or redact an unusual non-secret assignment. Guardrails reduce risk but are not a boundary against a malicious provider; review generated configuration and use variables/secret managers for credentials.

### Visual Designer (`src/components/VisualDesigner.tsx`)

React Flow canvas:
- Nodes represent `Resource` objects
- Drag from palette to add; click to select
- Position updates flow back to store via `updateResourcePosition()`
- Edge connections represent dependencies (future)

## Data Flow

```
User adds resource (sidebar drag / AI / template)
  ↓
store.addResource(type) → create Resource with default properties
  ↓
Visual Designer renders node; Configuration Form shows fields
  ↓
User edits properties → store.updateResource(id, updates)
  ↓
CodePreview re-runs generator → HCL / Pulumi / Helm
  ↓
Security Scanner analyzes → findings displayed in SecurityReport modal
  ↓
Plan Preview compares current resources with baselineResources → create/update/delete list + plan output
  ↓
Plan Preview exports GitHub Actions workflow + PR summary (workflow runs a live plan in CI, never applies)
  ↓
User downloads code or exports as ZIP (jszip)
```

```
AI prompt → redactSecrets + evaluateUserPrompt → (blocked? stop) → provider request
  → evaluateAssistantResponse (HCL validation + redaction + action allow-list)
  → optional single addResource(action) → guarded chat message
```

## Interfaces

### UI Components (`src/components/`)

- `Header.tsx` — app header, theme toggle, global actions
- `Sidebar.tsx` — resource palette grouped by provider
- `VisualDesigner.tsx` — React Flow canvas
- `ConfigurationForm.tsx` — property editor for selected resource
- `CodePreview.tsx` — tabbed code viewer with syntax highlighting (react-syntax-highlighter)
- `SecurityReport.tsx` — scanner findings modal
- `PlanPreview.tsx` — baseline capture, change summary, plan output, copy/download
- `AICopilot.tsx` — chat interface for AI-assisted design
- `TemplateGallery.tsx` — pre-built infrastructure blueprints
- `BackendSettings.tsx` — remote state backend config
- `DevOpsSettings.tsx` — CI/CD integration settings
- `ProviderSettings.tsx` — per-provider configuration
- `About.tsx` — project info

### Export Formats

1. **Single HCL file**: Concatenated `versions.tf` + `provider.tf` + `variables.tf` + `main.tf` + `outputs.tf`
2. **Multiple files**: `generateTerraformFiles()` returns `TerraformFile[]`
3. **ZIP download**: jszip bundles all files for download
4. **Pulumi TypeScript**: `index.ts` + `Pulumi.yaml`
5. **Helm Chart**: `Chart.yaml` + `values.yaml` + `templates/`

## Local Development

```bash
# Install dependencies
npm ci

# Dev server with hot reload
npm run dev          # http://localhost:5173

# Type checking
npm run build        # tsc -b && vite build

# Linting
npm run lint         # eslint .

# Testing (Vitest)
npm run test         # vitest run
npm run test:watch   # vitest watch
npm run coverage     # vitest run --coverage

# Preview production build
npm run preview      # http://localhost:4173

# Docker
docker compose up -d --build   # http://localhost:8088
```

Coverage thresholds (70% statements/lines/functions, 60% branches) enforced in `vitest.config.ts`.

## Extension Points

1. **Add a resource type**: Define `ResourceSchema` in `src/data/providers.ts` under the appropriate provider, add `ResourceType` union member
2. **Add a provider**: Extend `ProviderType`, add provider config to `PROVIDERS` array, implement any provider-specific fields
3. **Add IaC generator**: Create new generator in `src/utils/`, integrate into `CodePreview.tsx` switch on `iacTool`
4. **Add security rule**: Extend `scanResources()` in `securityScanner.ts` with new check returning `SecurityFinding`
5. **Add template**: Define in `src/data/templates.ts:ARCHITECTURE_TEMPLATES` with resource list
6. **Add AI provider**: Extend `AIProvider` type, add API integration in `AICopilot.tsx`
7. **Add plan output format**: Extend `src/utils/planDiff.ts` alongside `formatPlanText()` / `formatPlanMarkdown()`

## Security Notes

- Sensitive fields (passwords, tokens, API keys) are never persisted to localStorage
- The Plan Preview baseline snapshot is persisted with the rest of the design in localStorage; it holds no provider credentials or AI keys
- AI Copilot prompts are redacted and injection-checked before external calls; responses are redacted and HCL-validated before they can add a resource
- Exported GitHub Actions workflows are plan-only, pin actions to commit SHAs, do not upload the binary plan file, and never embed credentials
- CSP headers configured in `nginx.conf` restrict external resources
- Docker container runs as non-root user (`appuser:appgroup`)
- Healthcheck on `:8080` every 30s
- No backend API calls for core functionality (AI features require user-provided API key)
