# ReachFlow public landing page

Date: 2026-12-04. Implemented directly in the existing Next.js application. No credentials, schemas, provider accounts or live resources were changed. No real emails, production campaigns, infrastructure deployment, commits or pushes were performed.

## 1. Design overview

The landing page extends the redesigned auth interface: deep navy surfaces, indigo actions, violet accents, restrained lighting, rounded panels and the existing Inter/Plus Jakarta Sans-compatible font stack. The hero uses the requested “Better Emails. Stronger Connections.” headline with an original local SVG envelope, curved geometry and illustrative message cards. No hosted images, stock photos, paid assets, additional animation dependencies or invented testimonials/pricing are used.

The page contains sticky navigation, hero, illustrative dashboard, six-feature bento grid, four-step workflow, six integrations, security explanation, seven-question FAQ, closing CTA and footer. Dark hero/security/CTA sections alternate with light content sections. Existing ReachFlow branding and the tagline are preserved.

The dashboard is labelled “Illustrative product concept · fictional data,” “Demo preview,” and explicitly described as a possible unified dashboard rather than the current campaign workspace. Preview figures, campaign names and trends are fictional; scheduled campaigns do not show an open-rate result. The static preview is not an interactive dashboard or a claim that aggregate reporting is implemented. Feature miniatures are also labelled illustrative.

## 2. Files created and modified

Created:

- `src/components/landing/Navigation.tsx`
- `src/components/landing/Hero.tsx`
- `src/components/landing/DashboardPreview.tsx`
- `src/components/landing/Features.tsx`
- `src/components/landing/Workflow.tsx`
- `src/components/landing/Integrations.tsx`
- `src/components/landing/Security.tsx`
- `src/components/landing/FAQ.tsx`
- `src/components/landing/Closing.tsx`
- `src/components/landing/Reveal.tsx`
- `src/app/landing.css`
- `src/app/app/page.tsx` — relocated original campaign wizard page.
- This report.

Modified:

- `src/app/page.tsx` — public landing composition.
- `src/app/globals.css` — imports scoped landing styles.
- `src/app/layout.tsx` — accurate product metadata description.
- `src/proxy.ts` — read-only public marketing/icon exceptions; application/API protection retained.
- `src/components/auth/AuthShell.tsx` — shared wordmark links to the public home.
- `src/components/auth/WorkspaceSettings.tsx` — campaign-editor navigation points to `/app`.
- `scripts/test-auth-http.mjs` — public/protected route, landing content, anchor and icon checks.
- `tests/security.test.cjs` — regression checks for public reads, protected app and root POST denial.
- `README.md`, `SECURITY.md` — new route locations and public boundary documented.
- `design-qa.md` — landing visual-QA blocker recorded alongside the earlier auth record.

No package manifest, lockfile, migration, database service, auth handler or campaign provider logic was changed in this phase.

## 3. Component architecture

The root server component assembles all sections. Static content, original illustrations, feature miniatures, chart preview, native FAQ and footer are server-rendered components. Only Navigation (session-aware presentation and mobile menu enhancement) and Reveal (IntersectionObserver enhancement) are client components.

The existing AuthWordmark is reused. Landing selectors use an `rf-` namespace and a `.rf-landing` scope to avoid redesigning authenticated screens. Public configuration passes only an auth-mode boolean to navigation, never credentials. The root does not query campaign/customer data or depend on a database response to render its marketing content. The client checks the existing get-session endpoint to show a verified user's workspace links; this is presentation only, not authorization.

## 4. Animations

- CSS opacity/translate entrance for hero copy and headline.
- Gentle seven-second transform loop for the original envelope.
- Low-intensity opacity variation for background lighting.
- IntersectionObserver reveals for offscreen sections and the dashboard preview; content is visible in server HTML and without JavaScript.
- Subtle bento elevation, border and button hover states.
- Native details/summary FAQ disclosure with a short opening animation and rotating indicator.
- Smooth section navigation scoped to pages containing the landing root.

Reduced-motion styles disable movement, transitions and smooth scrolling and keep reveal content visible. Effects avoid animating layout dimensions. Illustration containers reserve space, and navigation actions reserve width for session-aware text. No external animation library was added.

## 5. Responsive design

| Width | Implemented layout approach |
| --- | --- |
| 360 / 390px | Single-column hero, contained illustration, native hamburger menu, stacked bento/integration cards, two-column workflow and compact footer |
| 768px | Two-column hero, mobile navigation, intermediate grids and scaled preview |
| 1024px | Full desktop navigation/hero, three-column intermediate bento and integration grid |
| 1440px | Content capped at 1180px, asymmetric four-column bento, full sidebar preview and spacious sections |
| 1920px | Same readable content cap with a larger hero composition and additional outer whitespace |

Grid tracks use minmax(0, 1fr), cards allow shrinking, decorative layers are clipped and the demo table can scroll within its preview. Header navigation switches below 900px, main content stacks below 768px, and phone adjustments apply below 480px. CSS is designed to prevent page-wide overflow; actual rendered viewport measurements could not be performed because browser access is unavailable.

HTTP requests were made with all six requested viewport-width headers to check page delivery. Those headers do not emulate layout and are not represented as responsive browser validation.

## 6. Authentication and routing

- `GET`/`HEAD /` serves public marketing content; exact ReachFlow SVG and Apple icon paths are public for reads too.
- The existing wizard was moved intact to `/app`. It still requires the selected user-session or legacy Basic authentication gate.
- Root mutations are not exempted. Unknown application subpaths and all existing protected APIs retain their previous guards.
- In user mode, sign-in/start links go to `/login` and `/register`. The verified-session nav can open `/app` or workspace settings.
- In operator mode, start/sign-in links go to `/app` so they use the actual Basic-auth workflow instead of advertising disabled user registration. Footer settings links are mode-aware.
- Workspace settings now link to the campaign editor at `/app`; auth and brand wordmarks link to `/`.
- Public auth endpoints in user mode, signed tracking, unsubscribe, SNS, cron and the separately authenticated worker endpoint retain their independent contracts.

The marketing page does not expose shared Sheets data or operator mail configuration. Existing sending, editors, CSV import, persistence, HMAC tracking and workspace services remain in the protected application. No authenticated dashboard redesign occurred.

## 7. Accessibility and factual content

The page has a skip link to a focusable main region, one primary headline, hierarchical section headings, named navigation landmarks and visible focus indicators. Mobile navigation and FAQ use native details/summary semantics and work without a custom disclosure library. Escape closes the enhanced mobile menu and restores focus to its summary. Decorative artwork is hidden from assistive technology; the chart has an illustrative description, and the preview table retains real headers.

Integration cards accurately explain SMTP, SES, SQS, Google Sheets, Gemini and IMAP and explicitly require configuration. Copy distinguishes operator-only shared Sheets, administrator-provisioned SES identities, optional Gemini, the single-workspace mailbox binding, configured follow-up rules and the incomplete self-service sequence/dashboard interfaces. Workspace role and Member-sending limitations are stated in the FAQ. Security copy describes implemented safeguards without certification, compliance, production-readiness or exactly-once claims.

The footer preserves project attribution/licence context without inventing copyright ownership, an upstream URL, a licence grant, support addresses or social accounts. The original repository notices remain unchanged.

## 8. Build and tests

| Check | Actual result |
| --- | --- |
| TypeScript | `npm run typecheck` passed; production build type check passed |
| ESLint | Zero errors/warnings with `--max-warnings=0` |
| Node tests | 31/31 passed, including public-root/protected-app/root-POST boundaries |
| PostgreSQL tests | 28/28 passed against real isolated PostgreSQL 17.7 |
| Migration/seed regression | Fresh existing migrations, status/redeploy/drift checks and two job-free fictional seeds passed |
| Auth/landing HTTP checks | 65 passed against compiled app + isolated database + loopback SMTP capture |
| Navigation/rendering | Landing headline/demo labels present; every rendered section-anchor target exists; root contains no wizard; requested-width HTTP delivery checked; public icons resolve; `/app` redirects anonymously and renders for the verified session |
| Existing auth/security flows | Registration, duplicate-account response, verification, login, reset, logout, session revocation, remember-me cookies, rate limiting, workspace actions, unauthorized legacy/API/CSRF rejection passed |
| Production build | `npm run build` passed with `/` and protected `/app` |
| Browser visual/responsive tests | Blocked: browser access host unavailable |
| Whitespace | `git diff --check` passed; only Windows line-ending notices |

Test mail went only to an in-process loopback capture server; no external recipients or providers were contacted. No production cron/campaign/cloud operation was executed. Tests stop their temporary servers/database afterward.

## 9. Known limitations

Browser initialization was attempted and returned “The browser access host is unavailable.” Consequently no screenshots, measured overflow at the requested widths, keyboard/assistive-technology run, live hamburger/accordion/scroll animation inspection, performance profiling or visual comparison pass is claimed. HTTP/type/build tests do not substitute for those checks. Complete that review when browser access becomes available.

The product dashboard is deliberately illustrative. Aggregate dashboard reporting, reusable assigned sender UI, tenant-managed Sheets, per-workspace mailbox provisioning and self-service sequence configuration are not newly implemented. They are not advertised as completed workflows. Native FAQ closing animation may be immediate on browsers without animated details support; disclosure remains functional. Fonts use existing local/system fallbacks, so exact typography varies with available fonts.

Deployment/auth/provider configuration and the previously documented security/operational limitations still apply. No production readiness is inferred from a polished public site.

## 10. Recommended dashboard phase

Build the actual authenticated workspace incrementally at `/app` using live, membership-scoped repository queries. Start with campaign lists/details/status, contact import/list management and reusable sender assignment before adding aggregate metrics. Define event semantics and denominators, suppression/reply policies, time ranges and uncertainty handling before presenting analytical rates. Implement accessible loading/empty/error states, pagination and cross-tenant HTTP tests. Add operational delivery reconciliation and a reviewed scheduler/sender control plane. Validate the real UI and public site at all requested widths with authorized fictional accounts before rollout.
