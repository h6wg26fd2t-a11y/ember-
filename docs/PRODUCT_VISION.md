# EMBER — Product vision

## Product definition

EMBER is a business platform that helps digital businesses understand performance, create their online presence, sell, and improve. It combines practical business intelligence with tools that help owners take action.

It is not a generic chatbot, a generic dashboard, or a template marketplace. The experience should feel like capable business software: calm, clear, crafted, and easy to operate.

## Initial audience

Start with small online businesses, ecommerce operators, and digital entrepreneurs. Keep the first release focused while designing the foundations so other business types can be supported later.

## Product pillars

- **AI Intelligence:** analysis, prioritization, explanations, and decision support.
- **Website Builder:** create, publish, and maintain professional websites and storefronts without needing to code.
- **Commerce:** products, catalogues, orders, customers, payments integrations, and store operations.
- **Analytics:** trustworthy metrics, trends, comparisons, and reporting.
- **Automation:** approved workflows with permissions, logs, retries, and rollback paths where practical.

## First valuable workflows

### Business intelligence
1. Import sales data from CSV.
2. Validate the file and explain missing or inconsistent fields.
3. Summarize sales, orders, average order value, product performance, and trends.
4. Identify a small number of high-impact opportunities or risks.
5. Present up to three prioritized actions for the coming week.
6. Explain the evidence and expected trade-offs behind each action.
7. Let the owner approve, reject, or edit an action.
8. Keep an auditable record of the decision and its outcome.

### Website creation
1. Ask a short, plain-language brief about the business, audience, offer, and desired outcome.
2. Generate a complete first draft: page structure, navigation, copy suggestions, visual direction, and responsive layouts.
3. Let the owner choose a direction and refine it through a visual editor.
4. Make common changes direct and simple: click text to edit, replace images, reorder sections, change colours and fonts, and add/remove sections.
5. Preview desktop, tablet, and mobile layouts before publishing.
6. Run basic accessibility, content, responsive, metadata, and link checks.
7. Publish only after explicit owner confirmation.
8. Continue suggesting improvements using real performance data, never silently changing a live site.

## Website Builder product requirements

- **Brief-to-site:** translate a short business brief into a coherent, multi-page website rather than a single generic landing page.
- **Distinct art direction:** choose a visual system appropriate to the business category and brand. Avoid the same AI-generated layout, gradients, cards, and stock imagery for every customer.
- **Visual editing:** support direct text editing, image replacement, section insertion/removal/reordering, theme controls, and clear undo/redo.
- **Beginner-first UX:** use plain language, visible save/publish states, helpful empty states, sensible defaults, and progressive disclosure. Do not expose technical settings unless needed.
- **Responsive by default:** desktop, tablet, and mobile previews; layouts must adapt rather than simply shrink.
- **Commerce-aware:** allow product and collection sections, product detail pages, cart/checkout integration points, and consistent store navigation when enabled.
- **SEO and sharing:** editable page titles, descriptions, social previews, semantic headings, and clean URLs.
- **Accessibility:** keyboard support, visible focus, semantic structure, contrast checks, alt text prompts, and reduced-motion support.
- **Trust and control:** draft/published separation, explicit publish confirmation, version history, rollback, and clear ownership of domain/content.
- **Performance:** optimized images, lazy loading where appropriate, limited animation, and fast mobile experiences.

## Experience principles

- Premium, restrained, and human; avoid the generic "AI app" look.
- Obsidian/near-black and graphite surfaces with antique gold used sparingly for the EMBER application. Customer websites must have their own brand palettes, not inherit EMBER's colours.
- Strong typography, clear hierarchy, useful whitespace, and dense information only when it helps decisions.
- Motion should feel tactile and intentional: short entrances, subtle hover feedback, calm loading states, and no constant pulsing or gratuitous glow.
- Respect reduced-motion preferences and keep interactions responsive on mobile.
- Use natural product language. Do not label every feature "AI"; show the actual business value.
- Keep the interface learnable: one obvious primary action per screen, helpful labels, and no unnecessary setup.

## Engineering and safety principles

The existing repository is the starting point, not disposable scaffolding.

- Preserve working functionality and existing user data.
- Prefer small, reviewable migrations over rewrites.
- Keep domain logic separate from UI and provider-specific AI code.
- Treat generated websites as structured, validated content and layout data, not arbitrary executable code.
- Never execute customer-provided scripts or generated code on the application origin.
- Isolate published customer sites from the EMBER app and from each other; enforce tenant boundaries on every read/write.
- Validate and authorize every server-side operation.
- Treat imported files, images, and external integrations as untrusted input.
- Add unit, integration, and end-to-end tests for meaningful behavior.
- Run lint/type checks, tests, and production builds before merging.
- Make integrations optional and fail safely when credentials are absent.
- Do not connect production databases, run destructive migrations, or enable background workers without an explicit deployment plan.

## Required delivery skills

Software engineering and architecture; debugging; defensive cybersecurity; applied AI; business strategy and monetization; premium UI/UX; web development; databases and APIs; testing and QA; data analysis; marketing and growth.

## Delivery sequence

1. Reconcile the latest implementation and migration history before changing product architecture.
2. Establish the business-oriented shell and navigation while preserving shared infrastructure.
3. Define a safe multi-tenant website/page schema and rendering boundary.
4. Build the visual website editor and responsive preview using structured sections and design tokens.
5. Add brief-to-site generation with editable drafts, not direct code execution.
6. Add publish/version/rollback and domain workflows.
7. Build CSV import, data-quality checks, and transparent sales analysis.
8. Add approval history, business memory, store integrations, and conversion recommendations.
9. Introduce specialist AI and automation only after core workflows are reliable.

## Current repository note

The latest inspected main commit still contains the original real-time community application. The business pivot is being delivered incrementally on a dedicated branch. Reports of later database/upload stages must be reconciled with Git history before they are treated as merged code.
