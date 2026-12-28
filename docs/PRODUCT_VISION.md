# EMBER — Product vision

## Product definition

EMBER is a business intelligence and execution platform for digital businesses. It turns operational and commercial data into clear priorities, explainable recommendations, and actions that an owner can review and approve.

It is not a generic chatbot, a website-builder clone, or a dashboard that only displays charts.

## Initial audience and wedge

Start with small online businesses, ecommerce operators, and digital entrepreneurs. Keep the first release narrow enough to deliver measurable value.

### First useful workflow

1. Import sales data from a CSV file.
2. Validate the file and explain any missing or inconsistent fields.
3. Summarize sales, orders, average order value, product performance, and trends.
4. Identify a small number of high-impact opportunities or risks.
5. Present up to three prioritized actions for the coming week.
6. Explain the evidence and expected trade-offs behind each action.
7. Let the business owner approve, reject, or edit an action.
8. Keep an auditable record of the decision and its outcome.

Never invent metrics, sources, or certainty. Clearly distinguish measured facts, estimates, and hypotheses. If data is insufficient, say so.

## Product pillars

- **AI Intelligence:** analysis, prioritization, explanations, and decision support.
- **Commerce:** sales, orders, products, customers, and store integrations.
- **Analytics:** trustworthy metrics, trends, comparisons, and reporting.
- **Automation:** approved workflows with permissions, logs, retries, and rollback paths where practical.

## Experience principles

- Premium, restrained, and human; avoid the generic "AI app" look.
- Obsidian/near-black and graphite surfaces with antique gold used sparingly.
- Strong typography, clear hierarchy, useful whitespace, and dense information only when it helps decisions.
- Motion should feel tactile and intentional: short entrances, subtle hover feedback, calm loading states, and no constant pulsing or gratuitous glow.
- Respect reduced-motion preferences and keep interactions responsive on mobile.
- Use natural product language. Do not label every feature "AI"; show the actual business value.

## Engineering principles

The existing repository is the starting point, not disposable scaffolding.

- Preserve working functionality and existing user data.
- Prefer small, reviewable migrations over rewrites.
- Keep domain logic separate from UI and provider-specific AI code.
- Validate and authorize every server-side operation.
- Treat imported files and external integrations as untrusted input.
- Add unit, integration, and end-to-end tests for meaningful behavior.
- Run lint/type checks, tests, and production builds before merging.
- Make integrations optional and fail safely when credentials are absent.
- Do not connect production databases, run destructive migrations, or enable background workers without an explicit deployment plan.

## Required delivery skills

Software engineering and architecture; debugging; defensive cybersecurity; applied AI; business strategy and monetization; premium UI/UX; web development; databases and APIs; testing and QA; data analysis; marketing and growth.

## Delivery sequence

1. Reconcile the latest implementation and migration history before changing the product architecture.
2. Establish the business-oriented shell and navigation while preserving shared infrastructure.
3. Build the CSV import and data-quality workflow.
4. Implement transparent sales analysis and the three-action weekly brief.
5. Add approval history and business memory with explicit user control.
6. Introduce store integrations and specialist AI capabilities only after the core workflow is reliable.

## Current repository note

The repository's latest inspected commit still contains the original real-time community application. The business pivot must therefore be delivered incrementally on a dedicated branch. Reports of later database/upload stages must be reconciled with the actual Git history before they are treated as merged code.
