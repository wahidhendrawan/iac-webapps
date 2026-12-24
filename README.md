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
| **Plan Preview** | Capture a baseline and preview create/update/delete changes with Terraform-style plan output — then export a plan-only GitHub Actions workflow |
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
- ✅ **GitHub Actions plan workflow export** — plan-only PR workflow with a sticky plan summary and job summary, exported from Plan Preview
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
5. Download the **GitHub Actions CI bundle** (plan-only PR workflow + summary) or copy the generated workflow YAML.

The diff runs entirely in the browser. Resources are matched by Terraform address (`type.name` or `module.name`), so renaming a resource is reported as a destroy plus a create; canvas position is ignored, attribute values are compared semantically (object key order is ignored, array order is not), and resource IDs are used only to pair duplicates. No cloud providers are called and `terraform plan` is not executed, so provider-computed values and replacement/force-new decisions are not evaluated.

### GitHub Actions export

From Plan Preview, export a plan-only workflow plus a Markdown summary:

- **Download CI bundle (.zip)** contains `.github/workflows/terraform-plan.yml` and `plan-summary.md`.
- **Copy workflow** copies the generated YAML; **Copy PR summary** copies the preview diff plus CI instructions.

The workflow runs on pull requests that touch Terraform files and executes `fmt -check`, `init`, `validate`, and `plan` (Terraform or OpenTofu). It writes the live plan summary to the job summary, updates a sticky PR comment, uploads `plan.txt`/`plan-summary.md` as artifacts, and **never runs `apply`**. The binary `tfplan` file is not uploaded, cloud credentials are never embedded, and all actions are pinned to commit SHAs. Pull requests from forks are planned but do not receive a comment because their token is read-only. Cloud credentials required by your provider or backend must be added as repository secrets.

UI export pins Terraform `1.17.3` or OpenTofu `1.13.13` by default; edit the generated YAML to use another version. Both tools use `.github/workflows/terraform-plan.yml` unless a different path is passed to the generator.

The client-side preview is a static design-vs-baseline diff; the workflow's live plan is authoritative for provider-computed values and drift.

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
| GitHub Actions | ✅ Available | Plan-only PR workflow + sticky plan summary, exported from Plan Preview |
| GitLab CI | ⬜ Planned | IaC pipeline templates |
| Terraform Cloud | ⬜ Planned | Remote state + API-driven runs |
| Pulumi Cloud | ⬜ Planned | Deployment tokens + stack management |

## 📦 Getting Started

### Prerequisites

*   **Docker** and **Docker Compose**.
*   Alternatively, **Node.js (v20+)** and **npm**.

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

## Security

AI Copilot prompts and responses pass through the client-side guardrails described above, and exported GitHub Actions workflows are plan-only with SHA-pinned actions. The Plan Preview baseline lives in browser storage and contains no provider credentials or AI keys.

Please report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

## 📜 License

This project is licensed under the **GNU General Public License v3.0**. See the [LICENSE](LICENSE) file for the full text.

---

**IaC WebApps** - Created with ❤️ by [Wahid Hendrawan](https://wahidhendrawan.onrender.com/)
