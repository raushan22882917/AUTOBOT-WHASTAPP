# India: Razorpay, GST and DPDP

## Razorpay setup (about 10 minutes)
1. In the Razorpay dashboard create two **Plans** (monthly): Standard and Pro. Set each plan's amount to the **GST-inclusive** price (list price ×1.18; defaults: Standard ₹3,999 → ₹4,718.82, Pro ₹11,999 → ₹14,158.82). Prices live in `packages/core/src/india.ts` (`PLAN_PRICES_INR`, `CREDIT_PACKS`); edit them to your commercial terms and keep the Razorpay plan amounts in sync.
2. Create a **webhook** pointing to `https://YOUR-API/billing/razorpay-webhook`, with a secret, and subscribe to: `subscription.activated`, `subscription.charged`, `subscription.halted`, `subscription.pending`, `subscription.cancelled`, `subscription.completed`, `payment.failed`, `payment_link.paid`.
3. Set on the **api** service: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_STANDARD`, `RAZORPAY_PLAN_PRO`, and your seller details for invoices: `SELLER_NAME`, `SELLER_GSTIN`, `SELLER_STATE_CODE` (two digits, e.g. 29), `SELLER_ADDRESS`.
4. **Live keys are inert by default**: with a `rzp_live_…` key the API stays disabled until you also set `RAZORPAY_ALLOW_LIVE=1`, so real payments cannot start before the webhook, plans and seller details exist.
5. Use test keys first (`rzp_test_…`) and Razorpay's test UPI/cards.

## Flow
- Settings → Billing: save **legal name, address, GSTIN or state** (GSTIN checksum is validated).
- **Subscribe** creates a Razorpay Subscription and redirects to Razorpay's hosted page (UPI, cards, netbanking, wallets).
- **Buy credits** creates a Payment Link; credits are non-expiring and are spent only after the monthly allowance is used.
- The webhook (HMAC-SHA256 verified, event-id de-duplicated) upgrades/downgrades the plan, flags `past_due`, grants credits, and issues a **GST tax invoice** (CGST+SGST if buyer state = seller state, else IGST) numbered `AB/<FY>/<seq>`. View or print it from Billing → Invoices.

## Caveats (read before going live)
- **Not run against live Razorpay**: implemented from Razorpay's documented API and tested against a local mock plus signature checks. Do a test-mode end-to-end payment before launch.
- Invoice layout, SAC code (998314) and numbering must be reviewed by your CA; the output is a convenience, not tax advice. E-invoicing (IRN/QR) for turnover above the notified threshold is **not** implemented.
- Razorpay plan amounts are GST-inclusive; the invoice backs out the base (`total/1.18`). If you set exclusive amounts in Razorpay, adjust `baseFromInclusive`.
- Razorpay Subscriptions have no proration here; plan changes mean cancelling and re-subscribing.

## Localization
Widget UI: Hindi, Bengali, Tamil, Telugu, Marathi, Gujarati (translations were machine-written: have native speakers review before launch). Dashboard UI is English. Dates/numbers use en-IN formats where shown; default business-hours timezone is Asia/Kolkata.

## DPDP Act
See `/legal/dpdp` in the web app. The platform provides tooling (consent copy hooks, access/erasure with receipts, retention, PII redaction incl. Aadhaar/PAN/GSTIN/UPI/IFSC/+91) but compliance also needs your notices, grievance officer, processor agreements and cross-border assessment. Data residency: the default Railway deployment runs in Singapore; choose an India region with your host if residency matters.
