# IaC WebApps

[![CI](https://github.com/wahidhendrawan/iac-webapps/actions/workflows/ci.yml/badge.svg)](https://github.com/wahidhendrawan/iac-webapps/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/wahidhendrawan/iac-webapps?sort=semver)](https://github.com/wahidhendrawan/iac-webapps/releases/latest)
[![License](https://img.shields.io/github/license/wahidhendrawan/iac-webapps)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/wahidhendrawan/iac-webapps/badge)](https://scorecard.dev/viewer/?uri=github.com/wahidhendrawan/iac-webapps)
[![Coverage threshold](https://img.shields.io/badge/coverage%20threshold-70%25-brightgreen)](vitest.config.ts)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript)](tsconfig.json)
[![React](https://img.shields.io/badge/React%2019-61DAFB?logo=react)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite)](vite.config.ts)
[![Tailwind](https://img.shields.io/badge/Tailwind%20CSS-06B6D4?logo=tailwindcss)](tailwind.config.js)
[![Docker](https://img.shields.io/badge/docker-compose%20ready-2496ED?logo=docker&logoColor=white)](docker-compose.yml)
[![Creator](https://img.shields.io/badge/created%20by-Wahid%20Hendrawan-indigo.svg)](https://wahidhendrawan.onrender.com/)
[![GitHub last commit](https://img.shields.io/github/last-commit/wahidhendrawan/iac-webapps)](https://github.com/wahidhendrawan/iac-webapps/commits/main)

A powerful, multi-tool visual platform for generating and managing Infrastructure as Code (IaC) configurations. Design your infrastructure visually and instantly generate production-ready code for **Terraform, OpenTofu, Pulumi, or Helm Charts**.

## 🖼️ Screenshots

| Screen | Description |
|--------|-------------|
| **Visual Designer** | Drag-and-drop canvas with React Flow — add AWS, Azure, GCP, K8s, On-Prem resources visually |
| **AI Copilot** | Describe infrastructure in natural language — DeepSeek-V3 / GPT-4o generates resources behind secret-redaction, prompt-injection, and HCL-validation guardrails |
| **Cost Estimator** | Real-time cost breakdown with USD ↔ IDR conversion and per-resource pricing |
| **Security Scanner** | DevSecOps static analysis — find public S3, open SSH, hardcoded secrets before deploy |
| **Plan Preview** | Capture a baseline and preview create/update/delete changes with Terraform-style plan output — then export a plan-only GitHub Actions workflow with a policy gate |
| **Policy Check** | PagerWesi-style controls flag public S3, open SSH/RDP, wildcard IAM, unencrypted volumes, privileged containers and destructive changes |
| **Template Library** | Pre-configured blueprints: 3-Tier Network, Hybrid Cloud, Kubernetes Stack |

## 🚀 Key Features

| Feature | Description |
|---|---|
| 🎨 **Visual Designer** | Interactive drag-and-drop canvas with React Flow — synchronized code/view/edit |
| 🔧 **Multi-IaC Export** | Generate Terraform, OpenTofu, Pulumi (TypeScript), or Helm Charts from one design |
| 🤖 **AI Copilot** | DeepSeek-V3 / GPT-4o integration with guardrails — secret redaction, prompt-injection blocking, and HCL validation before output is accepted |
| 💰 **Cost Estimator** | Real-time pricing with hourly/daily/monthly breakdown + USD ↔ IDR conversion |
| 📚 **Template Library** | Start fast with 3-Tier Network, Hybrid Cloud, K8s Stack blueprints |
| 🔄 **HCL Importer** | Reverse-engineer existing `.tf` files into visual diagrams |
| 🔒 **DevSecOps Scanner** | Real-time static analysis — public S3, open SSH, secrets detection |
| 🧭 **Plan Preview** | Capture a baseline and preview resource changes (create / update / delete), then export a plan-only GitHub Actions workflow and PR summary |
| 🛡️ **Policy Check** | PagerWesi-style policy-as-code runs on planned changes in the browser and against the live CI plan JSON — `fail_on` findings block the pull request |
| 🧩 **Advanced Logic** | Modules, Remote State Backends, Resource Dependencies |
| ☁️ **Multi-Cloud** | AWS, Azure, GCP, Alibaba, Huawei, K8s, VMware vSphere, Proxmox VE, Sangfor HCI |

## 🛠 Supported Providers

*   **Public Cloud**: AWS, Azure, Google Cloud, Alibaba Cloud, Huawei Cloud.
*   **Container/K8s**: Kubernetes (Deployments, Services, Helm).
*   **On-Premise/Hybrid**: VMware vSphere, Proxmox VE, Sangfor HCI.
*   **Local**: Local File System management.

## 🗺️ Roadmap

- ✅ Drag-and-drop visual designer with React Flow
- ✅ Multi-IaC export (Terraform, OpenTofu, Pulumi, Helm)
- ✅ AI Copilot (DeepSeek-V3 / GPT-4o)
- ✅ Real-time cost estimator
- ✅ HCL reverse-engineering importer
- ✅ DevSecOps security scanner
- ✅ **Plan Preview** — resource-level diff against a captured baseline (client-side, no cloud calls)
- ✅ **AI Copilot guardrails** — secret redaction, prompt-injection protection, and HCL validation before AI output is accepted
- ✅ **GitHub Actions plan workflow export** — plan-only PR workflow with a sticky plan summary, job summary, and live policy gate, exported from Plan Preview
- ✅ **PagerWesi-style IaC policy check** — 11 controls, policy config (`fail_on`, exclusions, control overrides), Markdown/text/JSON reports, browser preview and CI CLI
- ⬜ **GitLab CI / Bitbucket Pipelines export**
- ⬜ **Terraform Cloud API integration** — remote state + runs
- ⬜ **Multi-user collaboration** — shared workspaces with real-time sync
- ⬜ **Export to CDK (AWS CDK, CDKTF)**

## ⚙️ Architecture

```text
Browser ──▶ Nginx :8088 ──▶ Vite Dev Server / Static SPA
                │
                └── /api proxy ──▶ (Future: IaC generation API)
```

Built entirely as a client-side SPA: no backend dependencies for core functionality.
IaC generation, cost estimation, and security scanning run in-browser.

## 🧭 Plan Preview

Plan Preview shows what changed between a captured baseline and your current design before you export or apply:

1. Open **Plan** in the header and choose **Capture Current Design as Baseline**.
2. Add, edit, or remove resources on the canvas.
3. Reopen **Plan** to see resources marked **create**, **update**, or **delete**, with attribute-level before/after values.
4. Copy the Terraform-style plan text, copy a Markdown PR summary, or download the plan output.
5. Review the **Policy check** section for design-time findings; see [IaC Policy Check](#-iac-policy-check-pagerwesi-style).
6. Download the **GitHub Actions CI bundle** (plan-only PR workflow, summary, policy script, and policy config) or copy the generated workflow YAML.

The diff runs entirely in the browser. Resources are matched by Terraform address (`type.name` or `module.name`), so renaming a resource is reported as a destroy plus a create; canvas position is ignored, attribute values are compared semantically (object key order is ignored, array order is not), and resource IDs are used only to pair duplicates. No cloud providers are called and `terraform plan` is not executed, so provider-computed values and replacement/force-new decisions are not evaluated.

### GitHub Actions export

From Plan Preview, export a plan-only workflow plus a Markdown summary:

- **Download CI bundle (.zip)** contains `.github/workflows/terraform-plan.yml`, `plan-summary.md`, `scripts/iac-policy-check.mts`, and `iac-policy.json`.
- **Copy workflow** copies the generated YAML; **Copy PR summary** copies the preview diff plus CI instructions.

The workflow runs on pull requests that touch Terraform files or the policy files and executes `fmt -check`, `init`, `validate`, and `plan` (Terraform or OpenTofu). It then renders the binary plan as JSON (`terraform show -json tfplan > plan.json`) and runs the bundled policy check against `iac-policy.json`. It writes the live plan and policy reports to the job summary, updates a sticky PR comment, uploads `plan.txt`/`plan-summary.md`/`policy-report.md` as artifacts, fails the job when the plan fails or a policy finding matches `fail_on`, and **never runs `apply`**. The binary `tfplan` and `plan.json` are not uploaded, cloud credentials are never embedded, and all actions are pinned to commit SHAs. Pull requests from forks are planned but do not receive a comment because their token is read-only. Cloud credentials required by your provider or backend must be added as repository secrets.

UI export pins Terraform `1.17.3` or OpenTofu `1.13.13` by default; edit the generated YAML to use another version. Both tools use `.github/workflows/terraform-plan.yml` unless a different path is passed to the generator.

The client-side preview is a static design-vs-baseline diff; the workflow's live plan is authoritative for provider-computed values and drift.

## 🛡️ IaC Policy Check (PagerWesi-style)

Policy-as-code runs against the same planned changes shown in Plan Preview and against the live CI plan JSON. Controls are heuristic checks inspired by [PagerWesi](https://github.com/wahidhendrawan/PagerWesi)'s Terraform plan audit; the policy engine is dependency-free and has no cloud access.

| Control | What it checks | Default severity |
|---|---|---|
| `TF-SEC-001` | Security group / NSG / firewall allows public ingress to administrative ports (22, 3389) or all ports | critical |
| `TF-SEC-002` | S3 bucket (`aws_s3_bucket` or `aws_s3_bucket_acl`) has a `public-read` / `public-read-write` ACL | critical |
| `TF-SEC-003` | IAM policy allows wildcard `Action: "*"` in an `Allow` statement | critical |
| `TF-SEC-004` | EBS volume, RDS instance/cluster, EFS file system, or S3 bucket lacks encryption at rest | high |
| `TF-SEC-005` | Public ingress is open to non-administrative ports | high |
| `TF-SEC-006` | EC2 instance/launch template explicitly sets `metadata_options.http_tokens = "optional"` (IMDSv1) | high |
| `TF-SEC-007` | Kubernetes container runs with `privileged: true` | critical |
| `TF-SEC-008` | Plan destroys or replaces a resource | high |
| `TF-SEC-009` | GCP compute instance has a public IP (`network_interface.access_config`) | medium |
| `TF-SEC-010` | Kubernetes service is `LoadBalancer` or `NodePort` | high |
| `TF-SEC-011` | Kubernetes pod spec enables `host_network`, `host_pid`, or `host_ipc` | high |

The default policy blocks only critical findings; everything else is still reported. Tune `iac-policy.json`:

```json
{
  "version": 1,
  "fail_on": ["critical", "high"],
  "exclude_resources": ["aws_s3_bucket.approved_public_*"],
  "controls": {
    "TF-SEC-004": { "severity": "medium" },
    "TF-SEC-010": { "enabled": false }
  }
}
```

- `fail_on` — severities that make the gate fail; `[]` makes the check report-only. Default: `["critical"]`.
- `exclude_resources` — glob patterns matched against the resource address or type (`*` and `?` wildcards).
- `controls` — enable/disable an individual control or override its severity. Unknown control ids and unknown policy fields are rejected.

Run the CLI locally (Node.js 24+; no npm install needed for the standalone bundle script):

```bash
terraform plan -out=tfplan
terraform show -json tfplan > plan.json
node scripts/policy-check.mjs \
  --plan plan.json \
  --policy iac-policy.json \
  --format markdown \
  --output policy-report.md
```

Exit codes: `0` pass, `1` at least one finding matches `fail_on`, `2` usage or input error (including malformed plan/policy JSON or size limits). The report is also available as `--format text` or `--format json`, and is printed to stdout in every case. Limits mirror PagerWesi's defensive bounds: plan JSON ≤ 50 MiB, policy ≤ 1 MiB, ≤ 10,000 resource changes, ≤ 100 exclusion patterns.

The repository's own self-test workflow (`.github/workflows/iac-policy.yml`) runs a live Terraform **and** OpenTofu plan on a provider-free `terraform_data` demo, converts it to plan JSON, and evaluates the policy CLI; a second job asserts that a non-compliant fixture exits `1` and a compliant fixture exits `0`. Like the Plan Preview export, it only runs `plan`/`show` — never `apply` — and needs no credentials.

Limitations: the controls are plan/config heuristics, not a full HCL or provider-semantics evaluator. They do not resolve modules, computed values, provider defaults, account-level defaults (for example account-wide S3 encryption), or policy documents generated by expressions. S3 encryption is recognised when configured inline or through a companion `aws_s3_bucket_server_side_encryption_configuration` resource; other equivalent patterns may be reported. Destructive changes are reported as high by default and only block when `fail_on` includes `high` or the control is escalated. The client-side preview checks the diff against the default policy; the live CI plan JSON and `iac-policy.json` are authoritative.

## 🛡️ AI Copilot Guardrails

The Copilot reduces the trust it places in an external LLM without adding a backend:

- **Secrets never leave the browser raw.** Prompts, prior chat history, and model responses are scanned and redacted for AWS access key IDs, GitHub tokens, API keys, Slack tokens, JWTs, bearer/basic credentials, credentials in URLs, PEM private keys, sensitive heredocs, and literal credential assignments. Findings report only the kind and count, never the value.
- **Prompt injection is blocked or flagged.** High-risk instructions (overriding rules, revealing the system prompt, extracting credentials, jailbreak roles, injected chat delimiters) stop the request before it is sent; medium-risk requests (for example asking the Copilot to execute shell commands) get a warning. User text is wrapped as untrusted data, prior blocked prompts are excluded from history, and the system prompt carries explicit guardrail instructions.
- **HCL is validated before acceptance.** Fenced `hcl`/`terraform`/`tf` blocks (and bare Terraform-looking blocks) are checked for balanced delimiters, valid block labels, allow-listed resource types, hardcoded secrets, shell provisioners (`local-exec`/`remote-exec`), and suspicious shell payloads. Rejected blocks are replaced with a readable notice and any attached resource action is discarded.
- **Only allow-listed actions can change the design.** `[ACTION:ADD_RESOURCE:<type>]` tags are parsed, validated against the supported resource list, and stripped from the displayed text in every case. Model output is never executed.
- **Defense in depth.** Secrets are redacted once when input is stored and again when history is sent; every response passes output validation regardless of provider.

Limitations: these are client-side heuristics, not a full HCL parser or a security boundary against a malicious model/provider. Regex secret detection can miss unusual formats or occasionally redact a non-secret assignment, and the HCL checks focus on top-level structure and dangerous constructs rather than every expression. Review generated HCL, keep credentials in variables/secret managers, and use the Security Scanner and CI plan before applying.

## 🔌 Integration Roadmap

| Integration | Status | Description |
|---|---|---|
| GitHub Actions | ✅ Available | Plan-only PR workflow + policy gate + sticky plan summary, exported from Plan Preview |
| GitLab CI | ⬜ Planned | IaC pipeline templates |
| Terraform Cloud | ⬜ Planned | Remote state + API-driven runs |
| Pulumi Cloud | ⬜ Planned | Deployment tokens + stack management |

## 📦 Getting Started

### Prerequisites

*   **Docker** and **Docker Compose**.
*   Alternatively, **Node.js (v20+)** and **npm** for the app. The policy CLI and self-test workflow use **Node.js 24+** (built-in TypeScript type stripping); the exported workflow installs Node.js 24 itself.

### Running with Docker

1.  **Clone & Enter**:
    ```bash
    git clone https://github.com/wahidhendrawan/iac-webapps.git
    cd iac-webapps
    ```

2.  **Launch**:
    ```bash
    docker compose up -d --build
    ```

3.  **Access**: Open [http://localhost:8088](http://localhost:8088) in your browser.

## 🎨 Technology Stack

*   **Framework**: React 19, TypeScript
*   **Diagramming**: @xyflow/react (React Flow)
*   **State Management**: Zustand (with Persistence)
*   **AI Integration**: DeepSeek API & OpenAI API
*   **Styling**: Tailwind CSS (Dark Mode supported)
*   **Currency API**: Open Exchange Rates
*   **Policy CLI**: Node.js 24+ with built-in TypeScript type stripping (no runtime dependencies)

## Security

AI Copilot prompts and responses pass through the client-side guardrails described above, and exported GitHub Actions workflows are plan-only with SHA-pinned actions and a policy gate. The Plan Preview baseline lives in browser storage and contains no provider credentials or AI keys. The policy CLI reads plan JSON and policy JSON locally, contains no network code, and never runs `apply`; `plan.json` is not uploaded as an artifact.

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

## 📜 License

This project is licensed under the **GNU General Public License v3.0**. See the [LICENSE](LICENSE) file for the full text.

---

**IaC WebApps** - Created with ❤️ by [Wahid Hendrawan](https://wahidhendrawan.onrender.com/)
