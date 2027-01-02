# PayPal subscriptions for EMBER

This integration is intentionally disabled until the merchant has created and activated both monthly EUR plans and configured the server secrets.

## 1. Create the plans in PayPal Sandbox

Use the Sandbox business account in the PayPal Developer dashboard.

1. Open **Subscriptions** and create a product named **EMBER Business Software**.
2. Create and activate a monthly plan named **EMBER Pro** at **9.99 EUR**.
3. Create and activate a monthly plan named **EMBER Business** at **24.99 EUR**.
4. Copy the two plan IDs (they start with `P-`).

The plans must use EUR and monthly recurring billing. Do not copy production plan IDs into Sandbox or vice versa.

## 2. Configure server environment variables

Set these as private environment variables on the hosting service. Never put the secret in frontend code, GitHub, chat, or a public file.

- `PAYPAL_ENV=sandbox`
- `PAYPAL_CLIENT_ID`
- `PAYPAL_CLIENT_SECRET`
- `PAYPAL_PRO_PLAN_ID`
- `PAYPAL_BUSINESS_PLAN_ID`

Use the Client ID and Secret from the same Sandbox app that owns the subscription plans. The server exposes only the Client ID and plan IDs needed by the PayPal JavaScript SDK.

For production, first complete PayPal account/business verification and confirm that Subscriptions are enabled for the merchant account. Then create matching live plans and configure the live credentials and IDs with `PAYPAL_ENV=live`.

## 3. Configure the subscription webhook

Create a webhook in the same PayPal app/environment used by the server and point it to:

`https://YOUR-EMBER-DOMAIN/api/billing/paypal/webhook`

Subscribe to these events:

- `BILLING.SUBSCRIPTION.ACTIVATED`
- `BILLING.SUBSCRIPTION.UPDATED`
- `BILLING.SUBSCRIPTION.CANCELLED`
- `BILLING.SUBSCRIPTION.SUSPENDED`
- `BILLING.SUBSCRIPTION.EXPIRED`

Copy the webhook ID into the private server environment variable `PAYPAL_WEBHOOK_ID`. Use a different webhook ID for Sandbox and Live. The endpoint asks PayPal to verify each notification's signature before it changes a subscription. It then fetches the subscription directly from PayPal and checks its workspace/user binding and plan.

## 4. Test safely

1. Keep `PAYPAL_ENV=sandbox` while testing.
2. Sign in to EMBER with an owner account and open **Planos e Premium**.
3. Use a PayPal Sandbox personal test account as the buyer.
4. Complete a Pro or Business subscription.
5. Confirm that the PayPal subscription is `ACTIVE` and that EMBER shows the selected plan.
6. Confirm that a non-owner workspace member cannot activate a subscription, and that a forged subscription ID or wrong plan is rejected.
7. Cancel the subscription from the EMBER Premium page and confirm that PayPal and EMBER both show it as cancelled.

The server checks the subscription directly with PayPal, verifies its plan, active status, and a custom identifier bound to the signed-in user and workspace before saving an entitlement. The browser approval callback alone never grants paid access.

## Current limitations

- This first step handles EMBER's own monthly subscriptions only. It does not collect the 3% commission from sellers' store sales or split marketplace funds.
- The current plan status is refreshed against PayPal when the Premium page is opened. A verified webhook keeps the stored status synchronized, and the workspace owner can cancel from the Premium page. Plan changes are done by cancelling the current plan and starting the new one; there is no proration or automatic migration.
- The paid plan limits shown in the UI are not yet enforced across all application features.
- Sandbox testing does not prove that the live PayPal account is eligible for subscriptions or card checkout. PayPal controls availability and payment methods.
