# EMBER Business — Product Direction and Delivery Plan

## Product decision

EMBER is pivoting from the original gaming/community chat concept into an AI-assisted operating platform for online businesses and ecommerce stores. The product is not a generic website builder and must not present itself as a Wix clone.

The initial customer is a small online business owner who needs help understanding sales, deciding what to do next, and carrying out practical growth work without needing an analyst or technical team.

## Product promise

**Turn store data into clear decisions and useful actions.**

EMBER should:
1. Connect to or import store data.
2. Explain what is happening in plain language.
3. Identify the highest-impact opportunities and risks.
4. Propose concrete actions with evidence and expected outcomes.
5. Let the business owner approve, reject, edit, or schedule actions.
6. Track outcomes so future recommendations improve.

## MVP — first usable release

### 1. Onboarding and workspace
- Create an account and a business workspace.
- Collect business name, store URL (optional), business type, currency, and timezone.
- Explain clearly which data is demo data and which data is real.
- Provide a guided first-run path with no empty-dashboard dead end.

### 2. Commerce data import
- CSV upload for orders/sales as the first supported data source.
- Validate headers, dates, currency, numeric values, duplicate rows, and missing fields.
- Show a preview and import summary before saving.
- Store imported data per workspace and per user; never mix businesses.
- Include a downloadable sample CSV and a demo-data mode that is visibly labelled.

### 3. Analytics
- Revenue, orders, average order value, and order trend.
- Date-range comparison with clear definitions.
- Best-selling products where product data exists.
- Data-quality and coverage indicators.
- Empty, loading, error, and success states.

### 4. EMBER Intelligence
- Give the AI a privacy-safe commerce context with sales coverage dates, monthly trend, product ranking, data-quality warnings, and website order-status counts.
- Never aggregate mixed currencies or interpret website order status as proof of payment.
- Start with deterministic, testable recommendations from imported data; do not pretend rule-based output is a live AI model.
- Generate up to three prioritized weekly actions.
- Each action must show: observation, supporting figures, why it matters, recommended next step, confidence/limitations, and a draft execution.
- Let users approve, dismiss, or edit an action.
- Persist decisions and outcomes in business memory.
- Keep provider-backed AI behind a server-side adapter and environment variable; never expose API keys in the browser.

### 5. Website creation (next MVP slice)
- Guided brief: business, audience, offer, products/services, brand direction, pages, and contact details.
- Generate an editable first draft with real responsive layouts, not a static screenshot.
- Preview desktop/mobile, edit text/images/sections, and publish only after explicit user approval.
- Do not claim a site is published unless deployment succeeds.

## Main navigation

- Overview
- Intelligence
- Commerce
- Analytics
- Website Studio
- Automations
- Settings

Keep the interface premium, minimal, fast, and easy for non-technical owners. Use the approved EMBER identity: black/obsidian surfaces with restrained gold accents, clear typography, and strong hierarchy. Avoid generic AI-dashboard layouts and decorative clutter.

## Engineering architecture

- Preserve the existing repository until the business pivot is implemented and verified on this branch.
- Build a business domain separate from the legacy gaming domain; do not reuse Discord-specific models for orders, products, stores, recommendations, or workspaces.
- Use explicit workspace ownership and authorization on every business query and mutation.
- Validate all uploaded CSV data on the server and enforce file-size/type limits.
- Add database migrations and use PostgreSQL for persistent production business data; do not use browser localStorage as the source of truth.
- Keep AI calls server-side, bounded by timeouts and input/output limits, and return structured validated results.
- Add audit events for approvals, dismissals, imports, and automation execution.
- Never execute an external business action without a clear user approval step until a separately configurable automation permission exists.

## Delivery sequence

1. **Repository baseline:** verify branch, scripts, build, lint, tests, current authentication flow, and deployment configuration.
2. **Business foundation:** workspace, membership/ownership, schema/migrations, API validation, and account-to-workspace flow.
3. **Commerce import:** CSV parser, preview, validation, persistence, and tests.
4. **Analytics:** trustworthy calculations and empty/error/loading states.
5. **Intelligence:** deterministic insights, prioritization, explanations, approval/dismissal, and decision history.
6. **Website Studio:** brief, editable generated site, preview, and controlled publishing.
7. **Hardening:** authorization tests, tenant-isolation tests, accessibility, mobile QA, security review, production build, and deployment smoke tests.

## Definition of done

A feature is not complete because a screen exists. It is complete only when:
- the user can perform the real workflow end-to-end;
- server-side authorization and validation are present;
- data persists and remains isolated between workspaces;
- loading, empty, error, and success states work;
- tests cover normal and failure paths;
- lint, type-check, tests, and production build pass;
- deployment is verified with a real smoke test.

## Known baseline warning (2026-12-28)

The current `main` branch still contains the legacy gaming/community application. The latest visible commit is a stability/build/test update, not the business pivot. Do not describe EMBER Business features as implemented until the corresponding code, tests, and deployment have been verified.
