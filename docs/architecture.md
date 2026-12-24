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
  ├─ Plan Preview (baseline diff)
  ├─ AI Copilot (DeepSeek / OpenAI)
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

All generators accept `Resource[]` + provider settings + optional backend/devops config and return `TerraformFile[]` (filename + content pairs).

### Plan Preview (`src/utils/planDiff.ts`)

Client-side diff between a captured baseline (the "state") and the current design:

- `cloneResources()` deep-copies resources so later edits do not mutate the baseline.
- `computePlanDiff(baseline, current)` matches resources by Terraform address (`type.name`, or `module.name` for modules). Resources only in the current design are `create`; only in the baseline are `delete`; resources present in both with different properties are `update` with per-attribute `before`/`after` values.
- Matching is Terraform-shaped: renaming a resource reports a destroy plus a create, while re-imported designs (new resource IDs, same address) still diff as updates. When several resources share an address, stable IDs pair first and the rest pair in order.
- Attribute comparison ignores object key order and canvas position, but detects array reordering and added/removed attributes. Values are rendered as JSON-style literals; nested values stay compact.
- `formatPlanText()` renders Terraform-style output (`+`, `~`, `-` blocks plus the `Plan: X to add, Y to change, Z to destroy.` line); `formatPlanMarkdown()` renders a compact table for pull request comments.

Limitations: the SPA has no provider plugins or credentials, so no provider calls are made and replacement/force-new semantics, computed attributes, and drift against real cloud state are not evaluated. The preview is a design-vs-baseline diff, not a substitute for `terraform plan` in CI.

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
User downloads code or exports as ZIP (jszip)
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
- CSP headers configured in `nginx.conf` restrict external resources
- Docker container runs as non-root user (`appuser:appgroup`)
- Healthcheck on `:8080` every 30s
- No backend API calls for core functionality (AI features require user-provided API key)
