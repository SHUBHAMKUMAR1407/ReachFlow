# ReachFlow · Phase 14 team management and workspace access

## Scope

This change extends Better Auth sessions, PostgreSQL workspace memberships, invitations, the dashboard shell and existing management services. It targets authenticated user mode. The fixed operator binding and legacy Sheets mode retain their respective entry points. Validation used fictional users, disposable loopback PostgreSQL and local invitation capture. No provider delivery, deployment, production data changes or Git push occurred.

## Workspace and team

- **Settings** uses the existing create, switch and rename flow. Workspace preferences store the IANA time zone, brand label, accent and optional inline PNG. Only allowlisted preferences reach the client. The switcher shows branding and the current role.
- **Team members** at `/app/team` is available to owners and admins. It provides member search, role and status filters, join dates, invitation management, a permission table and audit search. Team mutations use the authenticated workspace endpoint and a confirmation dialog. Password accounts reauthenticate for access changes. OAuth-only accounts need a recent sign-in.
- **Invitations** use the existing authentication mail transport. The server stores a hash and enforces a verified, matching address, a 48-hour expiry, a live inviter and an undeleted workspace. Reinviting rotates the link. Revocation, acceptance and decline close it. Open the invite from the intended verified account to accept or decline, then select the workspace.
- **Membership** changes use a per-workspace transaction lock. Admins manage subordinate roles. Only owners can appoint or change admins, transfer ownership to another active verified member, or delete the workspace. A transfer demotes the former owner to admin. Members cannot change their own access. Removal retains historical audit attribution. Deactivation retains the membership for reactivation.
- **Deletion** requires owner access, reauthentication, the current workspace ID and exact name. The transaction timestamps deletion, pauses sending, clears active workspace selections, revokes pending invitations and records an audit entry. Workspace lookup and cron enumeration exclude deleted workspaces. This is logical deletion. Records, queued jobs and historical provider configuration remain stored. In-flight provider requests cannot be recalled.
- **Audit** records the actor, action, time and affected entity. Role changes also record the prior role and requested change. Administrators can search the latest 100 matching entries by action, entity type or current actor email. Team projections exclude event metadata, invitation hashes, passwords and provider secrets.

## Permission matrix

`src/lib/auth/permissions.ts` supplies both server checks and the UI matrix. The database authorization layer re-reads membership and checks member identity on each protected operation. Resources are scoped by the authenticated workspace. The management API, repositories, dashboard navigation, page entry points and action controls use the same permission names. Existing `MEMBER` rows and outstanding invitations resolve to Manager for compatibility.

| Resource | Owner | Admin | Manager | Editor | Analyst | Viewer |
| --- | --- | --- | --- | --- | --- | --- |
| Workspace overview and campaign summaries | Read | Read | Read | Read | Read | Read |
| Campaigns and visual email design | Manage/send | Manage/send | Manage/send | Draft content | Read | Read |
| Contacts, lists, replies | Manage/export | Manage/export | Manage/export | — | — | — |
| Templates | Manage/delete | Manage/delete | Edit | Edit | — | Read |
| Automation | Manage | Manage | Manage | — | — | List |
| Analytics | Read/export | Read/export | Read | — | Read/export | — |
| Recipient delivery details | Read | Read | — | — | — | — |
| Sending accounts, domains, integrations, suppression | Manage | Manage | — | — | — | — |
| Workspace identity, members, invitations, audit | Manage | Manage subordinate roles | — | — | — | — |
| Transfer or delete workspace | Yes | — | — | — | — | — |
| Future billing | Manage | Read | — | — | — | — |

Editor saves preserve the prior audience, sender and follow-up rules. The server rejects editor attempts to set recipients, select a sender, run a campaign test or queue delivery. Analyst exports are aggregate. The dedicated delivery report and recipient CSV require elevated access. Campaign detail masks recipient email addresses for other roles. Future billing grants reserve access decisions only.

## Schema

`prisma/migrations/202612270001_team/migration.sql` adds four role values, `Workspace.deletedAt`, `WorkspaceMember.deactivatedAt` and `WorkspaceInvitation.declinedAt`. Preferences, session bindings, hashed invitations and existing audit tables are reused. The migration is additive and was exercised on isolated databases only. The running application requires the migration and regenerated Prisma client together.

## Validation

The pre-change regression pass covered the existing Phase 8–13 implementation. ESLint and TypeScript passed, with 31 unit tests, 88 database tests, 146 authenticated HTTP/render checks and eight operator checks. The Phase 14 run used a fresh production build.

- `npm run lint` passed with zero warnings. The lint pass caught a clock read during rendering and a client navigation warning. Invitation status now uses a server snapshot, and deletion uses the existing router.
- `node node_modules/typescript/bin/tsc --noEmit --pretty false` passed. `npm run build` regenerated Prisma, compiled the production application and passed the final Next.js type check. The build includes the dynamic team route.
- `npm test` passed all 31 tests.
- The isolated PostgreSQL harness applied all eight migrations, checked repeat application and schema drift, and verified idempotent synthetic seed runs. All 91 database tests passed. The new team suite exercises six roles against 26 grants, explicit expected role sets for sensitive operations, foreign workspace access, invitation rotation/expiry/decline/revocation, ownership transfer, member deactivation/reactivation/removal, stale access, audit filtering, branding and deletion.
- The first invitation fixture lacked an authentication origin. Giving this isolated fixture a localhost URL fixed the test. An expanded HTTP assertion then caught an editor audience denial returning 400. Audience changes and test requests now go through the campaign send permission check, giving a 403 denial.

The final offline run of `scripts/test-database.mjs` with `REACHFLOW_TEST_HTTP=true` exited successfully. All 173 authentication HTTP/rendering checks and eight operator HTTP checks passed. The checks include the rendered team page, invitation capture and revocation, stale session role changes across all six roles, denial of team data to a viewer, editor saves and restricted audience actions, analyst summary export and delivery denial, manager account restrictions and blocked admin promotion. The harness stopped its temporary servers and retained the disposable database directory under the ignored local test folder.

## Operating boundaries

- Workspace deletion retains historical data. Physical erasure, recovery tooling, custom roles, subscription checkout, organisation SSO and SCIM are outside this implementation.
- The brand image is a small inline PNG. The brand label and colour affect the workspace switcher. Existing email designs retain their own settings. The workspace timezone is a preference and existing workflow schedules retain their configured time zones.
- The roster and pending invitations load in full. Audit search returns at most 100 matches and does not include a full-history export. Search by current actor email cannot find removed members through that relation.
- Workspace authorization runs in application services and tenant-scoped Prisma queries. PostgreSQL does not independently apply tenant row-level security. New code must request its permission and scope its own queries. The selected workspace comes from the live session. Refresh other tabs after a switch.
- Validation covers offline provider behavior, API requests and server-rendered pages. Browser interaction, keyboard focus, mobile screenshots, OAuth-provider reauthentication and actual external invitation delivery remain unverified.
