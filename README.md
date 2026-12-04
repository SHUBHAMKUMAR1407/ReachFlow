# ReachFlow

**Smarter Outreach. Meaningful Connections.**

ReachFlow is a professional email campaign management and automation platform built with Next.js with a four-step sending wizard, SMTP or Amazon SES delivery, Google Sheets tracking, and optional reply scanning and AI follow-ups. It is an evolving single-operator application, not a completed multi-tenant service.

## Getting started

1. Follow [Environment setup](ENVIRONMENT_SETUP.md) and copy `.env.example` to `.env.local`, replacing placeholders privately.
2. Set `APP_AUTH_USER` and `APP_AUTH_PASSWORD`. Temporary HTTP Basic Auth in `src/proxy.ts` fails closed in every environment when either is missing.
3. Run `npm ci`, then `npm run dev`, and open `http://localhost:3000` using the operator credentials.
4. Follow [Google Sheets setup](GOOGLE_SHEETS_SETUP.md) before a Sheets-backed campaign. Use controlled recipients for delivery tests.

Use a runtime compatible with the installed Next.js 16 release; Node 22 LTS is the setup baseline. The manifest uses React 19. Older README references to Next.js 15 and Node 18 are obsolete.

## Existing versus planned

| Area | Implemented in source | Remaining work |
| --- | --- | --- |
| Campaign wizard | Provider settings, CSV/Sheets recipients, visual/HTML editor, review and send | Persistent drafts and tenant accounts |
| Delivery | Nodemailer SMTP, SES adapter, synchronous send or SQS enqueue | Durable idempotency and unified retry policy |
| Tracking | Pixels, click redirects, reply marking, SNS/SES events | Signed tracking links and reliable event ledger |
| Sheets | Recipient import, event state, CampaignJobs and optional master registry | Schema migration and transactional storage |
| Automation | IMAP scanning, scheduled/template/Gemini follow-ups | Unified sequence policy and human approval inbox |
| Access | Temporary single-operator Basic Auth | Tenant isolation, roles, sessions and audit history |

`vercel.json` currently has an empty `crons` array. Automation is not enabled by the presence of scheduler examples. Reply checking records mailbox state; scheduled follow-ups can still send after recorded replies. Read [AI behavior](AI_FOLLOWUP_GUIDE.md) before scheduling.

## Project map

| Path | Responsibility |
| --- | --- |
| `src/app/page.tsx`, `src/app/layout.tsx` | App entry, layout and branding |
| `src/proxy.ts` | Operator gate and explicit public route exceptions |
| `src/components/wizard/01-StepSmtpConfig.tsx` | Provider and mailbox configuration |
| `src/components/wizard/02-StepRecipients.tsx` | Recipient import |
| `src/components/wizard/03-StepEmailDesigner.tsx` | Design step |
| `src/components/wizard/04-StepReviewSend.tsx` | Review, submission and job progress |
| `src/components/wizard/EmailBuilder.tsx`, `CodeEditor.tsx` | Block and HTML editors |
| `src/store/wizardStore.ts` | Zustand state and starter content |
| `src/lib/blockToHtml.ts` | Block-to-email conversion |
| `src/app/api/send/route.ts` | Campaign creation, synchronous send or enqueue |
| `src/lib/email-providers/` | SMTP/SES adapters and common message types |
| `src/lib/sqs.ts` | Queue submission |
| `src/lib/sheets.ts` | Primary Sheets client, recipients, tracking and job status |
| `src/lib/sheetsClient.ts` | Separate legacy client with different credential names |
| `src/lib/input-validation.ts` | Spreadsheet ID validation and suppression helpers |
| `src/app/api/trk/` | Open, click and reply tracking |
| `src/app/api/ses/`, `src/lib/sns-validator.ts` | SES event processing and SNS trust checks |
| `src/app/api/cron/` | Reply scanner and follow-up processor |
| `src/app/api/campaign/[id]/status/` | Sheets-backed job status |
| `src/app/api/fetch-recipients/`, `fetch-master-campaigns/`, `sheets/meta/` | Import and metadata routes |
| `src/app/api/smtp-config/`, `imap-config/`, `health/status/` | Configuration and health information |
| `src/app/api/test-*/`, `generate-html/` | Diagnostics and HTML generation; inspect side effects before invocation |
| `email-campaign/` | Separate Python SAM email worker applications and tests |
| `aws-lambda/` | Python scheduler bridge, SAM and AWS documentation |
| `.github/workflows/cron-jobs.yml` | Optional GitHub scheduler integration |
| `run-imap-checker-local.js`, `monitor-sqs.sh` | Local mailbox and queue utilities |
| `tests/security.test.cjs` | Offline operator/SNS/suppression checks |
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

`npm start` requires a successful build. `npm run imap-checker` is a live mailbox utility, not a unit test. Python worker tests are separate. See [Project review](PROJECT_REVIEW.md#validation-record) for the recorded validation results and limitations; do not infer production readiness from a build.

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
