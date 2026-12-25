# ReachFlow Phase 9 — Advanced email builder

## Where to use it

Open **Campaigns → Design** on an editable draft, or start a new campaign and open the Design step. The Templates dialog uses the same editor. The original wizard, sender setup, follow-up editor, safe audience test, launch confirmation and delivery integrations remain available.

## Implementation

- The visual editor has a content palette on the left, a 600 px email canvas in the centre and contextual properties on the right. Narrow containers switch between Blocks, Canvas and Properties. The toolbar includes undo, redo, preview sizes, source, export and save status.
- Drag blocks from the palette into insertion slots, click to add, drag the handle to reorder, or use the move buttons. Selection exposes duplicate and delete actions. History retains up to 50 local edits per editing session. Keyboard shortcuts include Ctrl/Cmd+Z, redo and Ctrl/Cmd+S.
- Content includes headings, paragraphs, images, linked buttons, two-column sections, dividers, spacers, social links and editable HTML. The inspector controls font, size, emphasis, alignment, padding, colours, corner radius and block-specific properties. The email settings include language, page and paper colours, preheader and footer.
- The subject and inbox preheader are editable alongside the design. The field picker includes standard personalisation tokens and names found in workspace contact attributes. Authors can enter a custom key directly. Only field names are projected from the extra contact metadata. The Phase 8 safe test checks missing values and renders a personalised sample from the selected audience.
- A selected block can be named and saved to the shared workspace library. Inserting it makes a new editable copy. Library entries use the existing EmailTemplate model, with a dedicated category. They can be managed from Templates. Full templates, starter templates, campaign-to-template copies and campaign duplication retain their design data.
- The design JSON is versioned and includes settings plus ordered blocks. Server validation checks block types, keys, IDs, lengths, colours, typography, dimensions, images and link destinations. The server regenerates the email HTML from validated state. It sanitises imported markup and the final document. Earlier HTML and classic drafts open as editable source blocks to preserve their original markup.
- The renderer produces a complete document with a language attribute, escaped text, hidden preheader, inline styles, presentation tables, heading levels, image descriptions and responsive column rules. HTML can be imported from a file or pasted into a source block and copied or downloaded from the HTML view.

## Persistence and isolation

Campaign design changes trigger a PostgreSQL save after 1.6 seconds of inactivity. Saves are serialised. A response updates the ID and revision without overwriting keystrokes made in flight. The first save on the new campaign page updates the browser URL so reloading opens the persisted design. Dirty edits trigger a browser unload warning. The toolbar shows pending, saving, saved and error states. Conflicting revisions fail instead of overwriting concurrent changes. Incomplete blocks may be saved in drafts. Templates, test mode and launch require valid visual content.

The managed editor uses component-local state. The existing authenticated campaign and template APIs recheck workspace membership, permissions, ownership and revision. Existing campaign and template JSON fields store the design, so no new Prisma migration, dependency, provider configuration or credential was necessary. Draft recipient snapshots use a bulk insert and a workspace suppression lookup.

## Preview and delivery boundaries

Desktop and 375 px mobile previews use sandboxed frames, a restrictive content security policy and no referrer. Remote assets stay blocked to avoid tracking requests. Image blocks accept HTTP(S) locations and small inline raster files. The preview, export and draft-save paths perform no delivery.

The generated footer carries a reserved unsubscribe anchor. During managed delivery the existing worker resolves it to the unique recipient URL after tracking, retaining the original fallback footer for older content. External HTML exports require a destination for that marker. Offline tests exercise the inliner, link replacement and fallback on fictional content. No live email, deployment, push or credential change was performed.

## Validation

The Phase 8 baseline passed before editing, including 31 unit/security tests, 46 PostgreSQL tests, 99 authenticated HTTP checks and 8 operator-mode checks.

| Phase 9 check | Result |
| --- | --- |
| ESLint with zero warnings allowed | Passed |
| TypeScript with no emit | Passed |
| Production build with Prisma generation and Next.js | Passed, 34 static pages |
| Node unit and security tests | 31 passed |
| Disposable PostgreSQL tests | 48 passed |
| User authentication, management API and server-rendered editor checks | 101 passed |
| Isolated operator-mode dashboard checks | 8 passed |
| Migration deploy and repeat deploy, schema drift, two fictional seed runs | Passed |

Tests exercise draft save, revision conflict, reopen, partial design recovery, duplication, permission isolation, personalised samples, zero queued jobs, reusable templates, all block kinds, HTML sanitisation, image and link validation, responsive rules, legacy fallback and unsubscribe replacement. The HTTP harness checks the protected Design route, palette, canvas, subject controls, preview toolbar and malformed input. The harness uses an isolated loopback database and offline authentication mail capture.

## Remaining limitations

- The browser automation host was unavailable and the Chrome window remained minimised. Interactive pointer, touch, keyboard, focus and responsive visual checks remain pending. The HTTP tests verify server-rendered markup. Gmail, Outlook and Apple Mail rendering and live provider behaviour are unverified.
- Campaign drafts autosave. Shared templates and reusable blocks require explicit saves. Undo history lasts for the mounted editing session. Wait for the saved state before leaving. An interrupted connection or stale revision requires review and retry.
- Imported HTML stays in a source block. Converting arbitrary markup to native visual blocks and lossless editing of third-party CSS remain outside this version.
- The designer supports up to 99 blocks and the existing 200,000-character design and HTML limits. Inline raster uploads use a 90 KB per-file cap. Embedded image support varies by client. External assets show placeholders in network-isolated previews.
- The picker loads the 200 most recently updated active templates, including saved blocks. Field suggestions use up to 200 field names from the composer’s first 1,000 contacts. The manual field input supports other valid names. Automatic inbox placement, provider connectivity and delivery are outside the preview checks.
