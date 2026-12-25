# ReachFlow Phase 10 — Email templates library and management

## Summary

The authenticated Templates page at `/app/templates` now opens a responsive, searchable email gallery. It shares Phase 9 editor data, the campaign snapshot model and the existing management API. Source changes are local. The user's existing working tree and staged edits were preserved.

## Library

- The library includes seven new, original, editable starter emails across Welcome, Newsletter, Onboarding, Promotional, Follow-up, Announcement and Transactional. The six earlier starter designs remain available, bringing the built-in collection to 13. Copy and links are examples. Replace sample destinations, brand details, dates and any fictional offers before use.
- Cards show a sandboxed thumbnail rendered from the email, its category, source, name, subject and favourite state. Search matches names, subjects and categories. Filters include Workspace, Favourites, Starters, Saved elements and Trash. Category filtering supports the seven standard categories and existing custom labels. Sort options include recent updates, oldest first and name in either direction. Results are paged in groups of 12.
- The gallery uses the existing dashboard shell and shares its typography, indigo actions and focus treatments. Container queries adjust column count and controls. Search requests are debounced and superseded requests are cancelled. Empty views include a recovery action. Load failures include retry controls. Errors, progress and success messages use accessible status regions.
- Desktop and mobile preview, HTML inspection and download are available from a design. Thumbnails and previews use sandboxed documents with no referrer and a restrictive content security policy. Scripts, tracking calls and remote assets are blocked in preview.

## Editing and reuse

- Create a template, customise a starter, edit, rename, recategorise, duplicate, favourite, export, archive, delete and restore. Starters are immutable. Customising one saves a separate workspace copy. Deleting moves an item to Trash and removes its favourite marks. Restoration keeps its design and identifier and increments its revision. Existing campaign copies and historical references remain intact.
- Workspace template edits use explicit Save and optimistic revisions. Stale edits fail with a refresh message. Unsaved edits trigger a confirmation when dismissing the designer. Campaign designs retain Phase 9 autosave.
- The visual editor is shared by Templates and the campaign Design step. Campaign details still support saving the current design as a template. The gallery’s Use in campaign action loads a verified copy into campaign creation. The builder also has an in-place gallery picker with the same filters. Applying a complete template preserves its subject, preheader, visual blocks, responsive layout, variables and footer. Undo restores the previous design.
- The inspector saves a reusable block, header, footer or brand element. The picker inserts copies with new block IDs. Headers go at the start, footers go at the end and carry the footer settings, and other elements append to the design. Personalisation variables remain editable. Active campaign snapshots stay independent when someone edits the original.
- Import accepts a pasted email or a local HTML file up to 180 KB. The server cleans and validates the fragment and wraps it in an editable HTML block. It checks visible content, removes unsafe tags, handlers, URL schemes and remote CSS directives, and regenerates the HTML from validated design JSON. Raw styles use a whole-element filter, since the HTML parser bypasses ordinary text filtering inside style tags. Responsive media rules survive the round trip.
- The marketing footer contains the Phase 9 reserved unsubscribe anchor. Managed delivery resolves it per recipient through the existing unsubscribe service. When using exported HTML externally, replace the reserved anchor with the external provider's unsubscribe URL. Native visual editing is preserved by workspace copies. Standalone HTML exports contain rendered email markup. Re-import preserves a sanitised source block rather than reconstructing native blocks.
- The existing workspace CSV action exports up to 25 workspace records using its management filters. Export HTML downloads the individual email design.

## Database, permissions and deployment boundary

The existing EmailTemplate model holds the subject, HTML, visual JSON, name, category, revision and archive timestamp. New template metadata uses those columns. Favourites use the additive TemplateStar migration under `prisma/migrations/202612240001_template_stars`. Its composite keys link each favourite to an authorised workspace membership and, for saved designs, a matching workspace template. Removing a member clears that membership's marks. Built-in stars use validated catalogue keys. The migration creates a new table and index without changing existing email rows.

Library reads and favourites recheck workspace membership. Template content and campaign operations use the existing campaign permission. Owners and admins have a dedicated delete permission. The earlier archive operation remains available to members with campaign rights and can be reversed in Trash. Existing records, campaigns, stars and block copies are resolved in the verified workspace. Transactions enforce revision checks and record management actions. The template API retains the management request size limit, user origin checks, rate limits and private cache controls.

**Database prerequisite:** the new migration was validated only in disposable clusters. The application database needs this migration before opening the new library. The existing deployment environment, credentials, delivery services and provider configuration were left alone.

## Validation

I read AGENTS.md, reviewed the previous reports and checked the installed Next.js guidance before implementation. The Phase 8/9 baseline passed 31 unit tests, 48 PostgreSQL tests, 101 authenticated HTTP/rendering checks, eight operator dashboard checks and TypeScript.

| Final check | Result |
| --- | --- |
| ESLint with zero warnings allowed | Passed |
| TypeScript, no emit | Passed |
| Production build including Prisma generation | Passed, 34 static pages |
| Node unit/security tests | 31 passed |
| Isolated PostgreSQL integration suite | 53 passed |
| Authenticated HTTP and server-rendering suite | 120 checks passed |
| Isolated operator dashboard suite | 8 checks passed |
| Prisma validation, all four migrations, repeat deployment, migration status, schema drift and two offline seed passes | Passed |
| Git whitespace validation | Passed with existing line-ending conversion notices |

Five new database tests cover all seven visual categories, rendering, protected copies, campaign and template round trips, per-member stars, revoked memberships, cross-workspace denial, trash and restore, stale revisions, sorting, paging, safe HTML, reusable elements and unsubscribe handling. HTTP tests include the authenticated gallery and sandboxed thumbnails, search, copying, a new campaign from a template, invalid origin, stale rename, import, favourite, delete, restore and workspace switch.

An intermediate lint run flagged a page rendering inside a try block. The page now catches only the data request. The HTML round-trip regression test also exposed CSS imports in raw style elements. Both issues were corrected and the full checks passed. All campaign tests used fictional inputs, an isolated loopback PostgreSQL cluster and offline capture. No real emails were sent. No credentials were overwritten. No deployment, commit or push was made.

## Remaining limitations

- The browser access host was unavailable. Desktop and mobile screenshot comparison, touch interactions, focus movement and live dialog behaviour still require visual verification. HTTP checks cover rendered routes and API behaviour. Gmail, Outlook, Apple Mail and provider delivery remain unverified.
- Trash is a recoverable soft deletion with no permanent purge or automatic expiry. Workspace templates are shared. Favourite marks are private to the active membership.
- The inline editor library retains its 200-record shortcut list. The paginated gallery and picker provide access beyond that list. Imported email client extensions, scripts, remote CSS, forms and some uncommon markup may be lost during sanitisation. Review the exported HTML and run the existing offline audience test before using an imported design.
