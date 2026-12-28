# EMBER Website Builder — Product and technical specification

## Goal

Allow a non-technical business owner to create, edit, preview, and publish a polished website or online storefront with minimal effort. AI accelerates the first draft and offers suggestions; the owner remains in control.

## Core user journey

1. **Start with the business:** ask for business name, category, audience, location if relevant, products/services, main goal, and preferred visual references. Allow skipping non-essential fields.
2. **Choose a direction:** offer a small set of genuinely distinct art directions with previews, not dozens of near-identical templates.
3. **Generate a draft:** create pages, navigation, section order, starter copy, image placeholders/asset selections, and a responsive theme.
4. **Edit visually:** click any text to edit inline; select a section to change its layout, spacing, background, or content; drag/reorder sections; add/remove sections from a clear library; replace images; adjust typography and colours.
5. **Preview:** switch between desktop, tablet, and mobile. Flag overflow, unreadable text, missing images, broken links, and accessibility issues.
6. **Publish:** show a checklist and a clear confirmation. Publishing is an explicit user action.
7. **Improve:** use analytics and commerce data to suggest changes, each with a reason and preview. Never alter the live site without approval.

## Editor UX

- Canvas is the main focus; use a compact left panel for pages/sections and a contextual right panel for the selected element.
- Keep common tasks one or two clicks away. Prefer direct manipulation and plain-language controls over technical properties.
- Autosave drafts with visible saved/saving/error states; provide undo/redo and version history.
- Provide sensible defaults and progressive disclosure. Advanced controls remain optional.
- On mobile, use a simplified editing flow with clear panels and large touch targets; never squeeze the desktop editor into a phone screen.
- Provide keyboard navigation, focus states, and accessible labels.
- Include a useful empty state and a guided first project that can be skipped.

## Visual quality bar

- Every generated site needs its own art direction based on the business: typography, colour, image treatment, spacing, section composition, and tone of voice.
- Avoid repetitive AI tropes: giant gradient blobs, excessive glassmorphism, glowing borders, identical card grids, generic stock-photo hero sections, and copy that says nothing.
- Prefer strong editorial composition, real product imagery, balanced whitespace, clear hierarchy, and purposeful calls to action.
- Animations should clarify hierarchy or interaction: short page/section entrances, subtle hover/focus feedback, restrained menu transitions, and calm loading skeletons. No constant motion or distracting parallax by default.
- Respect prefers-reduced-motion and provide a reduced-motion option.
- Generated content must be editable and should never pretend placeholder copy or imagery is verified business information.

## Initial section types

- Header/navigation
- Hero
- Text and image split
- Benefits/features
- Product grid and product highlight
- Service list
- Testimonials (only when owner supplies real testimonials)
- Gallery
- FAQ
- Contact/location/hours
- Lead form
- Footer
- Announcement bar

Each section is structured data with a validated type and schema. Do not store arbitrary executable HTML/JavaScript as the source of truth.

## Suggested domain model

- Site: id, tenantId, name, status, primaryDomain, createdAt, updatedAt
- SiteVersion: id, siteId, version, status (draft/published/archived), snapshot, createdAt, createdBy
- Page: id, siteId, slug, title, seo metadata, sectionOrder
- Section: id, pageId, type, schemaVersion, props, position
- Theme: id, siteId, tokens (colour, typography, spacing, radius, motion)
- Asset: id, tenantId, storageKey, mimeType, size, altText, metadata
- PublishRecord: id, siteId, versionId, domain, status, publishedAt, rollbackTarget

Treat this as a proposal to reconcile with the actual database schema before migrations. Tenant ownership must be enforced server-side for every object and asset.

## Rendering and security boundaries

- Render only allowlisted section types and validated properties.
- Never evaluate generated or customer-provided JavaScript on the EMBER application origin.
- Sanitize rich text and validate URLs, media types, dimensions, and upload sizes.
- Isolate customer sites by tenant and origin/domain; do not allow cross-tenant asset access.
- Use a content security policy appropriate to the publishing architecture.
- Publishing must use an immutable version snapshot; edits after publication remain drafts until republished.
- Keep publish, unpublish, domain changes, and rollback auditable.
- Do not introduce a production database migration until the existing Drizzle/SQL history is reconciled.

## MVP acceptance criteria

- A new user can create a first draft from a short business brief without coding.
- The draft contains at least a home page and useful navigation, with editable sections.
- User can edit text, replace images, add/remove/reorder sections, and change theme tokens.
- Desktop/tablet/mobile previews are available and the page has no horizontal overflow at supported widths.
- Draft autosave has clear success/error feedback; undo/redo works for editor changes.
- Preview checks identify missing alt text, empty links, and obvious contrast/responsive problems.
- Publishing requires explicit confirmation and creates a version record.
- A previous published version can be restored without deleting history.
- Tests cover tenant isolation, section validation, draft persistence, publishing, and rollback.
- The editor remains usable with keyboard navigation and reduced motion.

## Not in the first release

- Arbitrary custom code injection.
- Full marketplace of plugins/themes.
- Autonomous live-site changes.
- Complex multi-language workflows.
- A promise of guaranteed SEO rankings or conversion improvements.
