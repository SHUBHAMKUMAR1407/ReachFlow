# ReachFlow

**Smarter Outreach. Meaningful Connections.**

ReachFlow is a professional email campaign management and automation platform built with Next.js, a four-step sending wizard, SMTP or Amazon SES delivery, signed tracking, and optional reply scanning and AI follow-ups. PostgreSQL mode now includes verified user authentication, workspace membership and persistent delivery infrastructure. Legacy Google Sheets operation remains isolated behind operator authentication. Deployment and security limitations are recorded in [Authentication report](AUTHENTICATION_REPORT.md); this is not a production-readiness certification.

## Frontend and backend

ReachFlow runs as two Next.js services in one repository. Run npm commands from the repository root. Both builds use the root lockfile, shared TypeScript modules in `src/lib` and generated Prisma types. The frontend serves pages and static assets. The backend owns the database, provider integrations, jobs, sessions and API routes. Frontend server components request authenticated page data over HTTP from the backend's `/ui/` routes. Browser requests to `/api/` go through the frontend to the backend, including OAuth callbacks.

| Service | Development | Build | Start | Local address |
| --- | --- | --- | --- | --- |
| Frontend | `npm run dev:frontend` | `npm run build:frontend` | `npm run start:frontend` | http://localhost:3000 |
| Backend | `npm run dev:backend` | `npm run build:backend` | `npm run start:backend` | http://127.0.0.1:3001 |

For local use, `npm run dev` starts both. The backend reads the existing repository-root `.env.local` in development. For split hosting, set `BACKEND_URL` on the frontend server to the backend HTTPS origin. Set `AUTH_URL` and `NEXT_PUBLIC_BASE_URL` on the backend to the public frontend origin. Keep database credentials, provider keys and application secrets on the backend. Use the public frontend domain for both Google callback URLs. See [Deployment](VERCEL_DEPLOYMENT.md).

## Getting started

The public landing page is at `/`. The protected dashboard is at `/app`, with workspace-scoped PostgreSQL analytics and records. The existing campaign wizard lives at `/app/campaigns/new`; workspace settings are integrated at `/app/settings` (existing `/onboarding` and `/settings` remain available). The public landing-page preview remains illustrative. See [Dashboard report](DASHBOARD_REPORT.md) for implemented modules, metric definitions and mode limitations.

1. Follow [Environment setup](ENVIRONMENT_SETUP.md). Copy `.env.example` only if `.env.local` does not already exist; replace placeholders privately.
2. For user authentication, configure `AUTH_MODE=users`, `PERSISTENCE_MODE=postgres`, a dedicated local database, `AUTH_SECRET`, `AUTH_URL` and development-only authentication email capture. Run `npm ci` and `npm run db:migrate` against that local database.
3. Run `npm run dev`, register at `/register`, verify the captured email, then sign in at `/login`. Workspace and security settings are at `/settings`. Configure mail host allowlists and deliberate scheduler operation before campaign sending.
4. Existing legacy installations instead explicitly use `AUTH_MODE=operator` with `APP_AUTH_USER`/`APP_AUTH_PASSWORD` and their selected storage mode. User sessions cannot access shared legacy Sheets/configuration routes. Follow [Google Sheets setup](GOOGLE_SHEETS_SETUP.md) only for an intentionally configured operator integration.

Use Node 22.12+ in the tested Node 22 line. The project uses Next.js 16, React 19 and Prisma 7. Install/build generate the client but never migrate a database. No populated local credentials are committed.

## Existing versus planned

| Area | Implemented in source | Remaining work |
| --- | --- | --- |
| Campaign wizard | Provider settings, CSV/legacy Sheets recipients, visual/HTML editor, review and send; persisted PostgreSQL campaigns/accounts | Reusable assigned sender management and draft-management UI |
| Delivery | SMTP/SES adapters; PostgreSQL durable jobs, fenced leases, bounded retries and ID-only SQS dispatch; legacy Sheets sending retained | Provider reconciliation for UNCERTAIN outcomes and operational UI; no exactly-once claim |
| Tracking | HMAC-signed pixels/clicks, replies, verified SNS/SES and deduplicated PostgreSQL event ledger | Signing-key rotation/retention and historical migration |
| Sheets | Isolated operator integration, explicit contact-import/report-export adapters | Ownership-aware registered-user integration and reviewed history migration |
| Automation | IMAP scanning, scheduled/template/Gemini follow-ups | Unified sequence policy and human approval inbox |
| Access | Verified user/password registration, reset, database sessions, optional Google OAuth, workspaces/roles/invitations and audit infrastructure; isolated legacy Basic Auth | Independent staging security review, RLS, trusted-ingress abuse protection, MFA and operational controls |

`vercel.json` currently has an empty `crons` array. Automation is not enabled by the presence of scheduler examples. Reply checking records mailbox state; scheduled follow-ups can still send after recorded replies. Read [AI behavior](AI_FOLLOWUP_GUIDE.md) before scheduling.

## Project map

| Path | Responsibility |
| --- | --- |
| `frontend/src/app/page.tsx`, `frontend/src/app/layout.tsx` | App entry, layout and branding |
| `backend/src/proxy.ts`, `src/lib/auth/` | Mutually exclusive user/operator access, sessions, email, workspace services and durable auth limits |
| `frontend/src/components/wizard/01-StepSmtpConfig.tsx` | Provider and mailbox configuration |
| `frontend/src/components/wizard/02-StepRecipients.tsx` | Recipient import |
| `frontend/src/components/wizard/03-StepEmailDesigner.tsx` | Design step |
| `frontend/src/components/wizard/04-StepReviewSend.tsx` | Review, submission and job progress |
| `frontend/src/components/wizard/EmailBuilder.tsx`, `CodeEditor.tsx` | Block and HTML editors |
| `frontend/src/store/wizardStore.ts` | Zustand state and starter content |
| `src/lib/blockToHtml.ts` | Block-to-email conversion |
| `backend/src/app/api/send/route.ts` | Campaign creation, synchronous send or enqueue |
| `src/lib/email-providers/` | SMTP/SES adapters and common message types |
| `src/lib/sqs.ts` | Queue submission |
| `src/lib/sheets.ts` | Primary Sheets client, recipients, tracking and job status |
| `src/lib/sheetsClient.ts` | Separate legacy client with different credential names |
| `src/lib/input-validation.ts` | Spreadsheet ID validation and suppression helpers |
| `backend/src/app/api/trk/` | Open, click and reply tracking |
| `backend/src/app/api/ses/`, `src/lib/sns-validator.ts` | SES event processing and SNS trust checks |
| `backend/src/app/api/cron/` | Reply scanner and follow-up processor |
| `backend/src/app/api/campaign/[id]/status/` | Sheets-backed job status |
| `backend/src/app/api/fetch-recipients/`, `fetch-master-campaigns/`, `sheets/meta/` | Import and metadata routes |
| `backend/src/app/api/smtp-config/`, `imap-config/`, `health/status/` | Configuration and health information |
| `backend/src/app/api/test-*/`, `generate-html/` | Diagnostics and HTML generation; inspect side effects before invocation |
| `email-campaign/` | Separate TypeScript SAM email workers and tests |
| `aws-lambda/` | TypeScript scheduler bridge, SAM and AWS documentation |
| `.github/workflows/cron-jobs.yml` | Optional GitHub scheduler integration |
| `run-imap-checker-local.ts`, `monitor-sqs.sh` | Local mailbox and queue utilities |
| `test-sheet-name.ts`, `test-smtp.ts` | Live checks via `npx tsx test-sheet-name.ts` and `npx tsx test-smtp.ts` |
| `tests/security.test.ts` | Offline operator/SNS/suppression checks |
| `exampleMail.html` | Inert ReachFlow template using reserved example links |

## Commands and verification

```sh
npm ci
npm run dev
npm test
npm run typecheck
npm run lint
npm run build
npm start
```

`npm start` requires a successful build. `npm run imap-checker` is a live mailbox utility, not a unit test. The offline suite includes the TypeScript Lambda tests. Run `npm run build:workers` to bundle all three handlers for Node.js 22. See [Project review](PROJECT_REVIEW.md#validation-record) for the recorded validation results and limitations; do not infer production readiness from a build.

## Guides

- [Code quality and stability report](CODE_QUALITY_REPORT.md)
- [Persistent architecture hardening plan](docs/ARCHITECTURE_HARDENING_PLAN.md)

- [Environment setup](ENVIRONMENT_SETUP.md)
- [Vercel deployment](VERCEL_DEPLOYMENT.md)
- [Google Sheets setup](GOOGLE_SHEETS_SETUP.md)
- [AI follow-up guide](AI_FOLLOWUP_GUIDE.md)
- [Cron examples](examples/cron-setup-examples.md)
- [Security](SECURITY.md)
- [Project review](PROJECT_REVIEW.md)
- [AWS scheduler documentation](aws-lambda/README.md) and [email worker documentation](email-campaign/README.md)

## Attribution and license evidence

The original root README identified the project as **QuickMail - Email Campaign Management Platform**, and the original package name was `smtp_mail`. ReachFlow is the current rebrand. These historical names are provenance, not proof of authorship or ownership. The previous `exampleMail.html` advertised HireZapp; its marketing names and testimonial claims are not project attribution evidence.

The original README license section contained only `[Add your license here]`. No license grant is inferred from that placeholder, and this rebrand does not introduce one. Preserve existing notices and obtain an explicit license from the rights holder before treating this repository as licensed for redistribution. No upstream repository or author is asserted without evidence.
