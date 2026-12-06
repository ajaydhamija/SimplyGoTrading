# Switching on accounts and paid plans

Everything is already built into the site. Until the settings below exist, the site stays fully free
with no sign-in. Once you add them, sign-up, login, saved preferences and Pro plans (₹199/month,
₹1,499/year) switch on, and paid data moves to a private store that only subscribers can read.

You need about 45 minutes, plus Razorpay's KYC approval time.

---

## 1. Supabase (logins + database) — free tier is enough

1. Create an account at <https://supabase.com> → **New project**.
   * Name: `simplygotrading` · Region: **South Asia (Mumbai)** · Choose a database password and save it.
2. **Project Settings → API**. Copy:
   * Project URL (looks like `https://abcd1234.supabase.co`) — the `abcd1234` part is the **project ref**
   * `anon` `public` key
   * `service_role` key (secret — never put it in the website)
3. **Authentication → URL Configuration**
   * Site URL: `https://ajaydhamija.github.io/SimplyGoTrading/`
   * Redirect URLs: add the same URL.
4. **Authentication → Emails → SMTP settings** (strongly recommended): Supabase's built-in mailer only sends a
   handful of sign-up emails per hour. Connect a free SMTP service such as Brevo or Resend so confirmation
   and password-reset emails always arrive. Set the sender to your support address.
5. Your avatar (top right) → **Access Tokens** → generate one for GitHub Actions.

## 2. Razorpay (payments)

1. Sign up at <https://razorpay.com> and complete KYC. Razorpay checks your website for Terms, Privacy,
   Refund & cancellation, Contact and pricing pages — these now exist at `#/terms`, `#/privacy`,
   `#/refunds`, `#/contact` and `#/pricing`.
2. Ask Razorpay support to enable **Subscriptions** on your account if it isn't on already.
3. Start in **Test mode** (toggle at the top of the dashboard).
4. **Subscriptions → Plans → Create plan**, twice:
   * "SimplyGo Pro Monthly" — billing every **1 month**, amount **₹199**
   * "SimplyGo Pro Yearly" — billing every **1 year**, amount **₹1,499**
   Copy both plan IDs (`plan_…`).
   * GST: if you're GST-registered, these amounts should include GST and your invoices must show it.
     If your turnover is below the GST threshold you won't be registered and charge no GST — check with
     your CA either way.
5. **Account & Settings → API keys** → generate a key. Copy the Key ID (`rzp_test_…`) and Key Secret.
6. Webhook — do this after step 4 below, once you know the URL:
   **Account & Settings → Webhooks → Add new**
   * URL: `https://<project-ref>.supabase.co/functions/v1/razorpay-webhook`
   * Secret: make up a long random string and save it as `RAZORPAY_WEBHOOK_SECRET`
   * Events: `subscription.activated`, `subscription.charged`, `subscription.pending`, `subscription.halted`,
     `subscription.cancelled`, `subscription.completed`, `subscription.updated`

## 3. GitHub settings

Repository → **Settings → Secrets and variables → Actions**.

**Variables** tab (these are public values the website needs):

| Name | Value |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | the anon public key |
| `SUPABASE_PROJECT_REF` | `<project-ref>` |
| `RAZORPAY_KEY_ID` | `rzp_test_…` (later `rzp_live_…`) |
| `RAZORPAY_PLAN_MONTHLY` | monthly plan ID |
| `RAZORPAY_PLAN_YEARLY` | yearly plan ID |
| `PRICE_MONTHLY` | `199` |
| `PRICE_YEARLY` | `1499` |
| `SUPPORT_EMAIL` | the email shown on Contact / Terms pages |

**Secrets** tab (never visible on the site):

| Name | Value |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | the access token from step 1.5 |
| `SUPABASE_DB_PASSWORD` | the database password from step 1.1 |
| `SUPABASE_SERVICE_ROLE_KEY` | the service_role key |
| `RAZORPAY_KEY_SECRET` | Razorpay key secret |
| `RAZORPAY_WEBHOOK_SECRET` | the webhook secret you made up |

## 4. Deploy

1. **Actions → Deploy accounts backend (Supabase) → Run workflow.** This creates the tables, security rules,
   the private `premium` storage bucket and the five account and payment functions. Its log prints the webhook URL —
   finish Razorpay step 6 with it.
2. **Actions → Update market data → Run workflow.** From this run on, paid data is uploaded privately and the
   site shows the sign-in button, plans and paywall.

## 5. Test, then go live

1. On the site: **Create an account** → confirm the email → **Plans → Subscribe monthly**.
2. In Razorpay test mode pay with UPI ID `success@razorpay` (or a test card from Razorpay's docs).
3. You should land on **Account** showing "Pro monthly — renews on …", and the screeners should open.
4. Try **Cancel auto-renewal** — access stays until the end date.
5. When everything works: switch Razorpay to **Live mode**, recreate the two plans and the webhook in live mode,
   and update `RAZORPAY_KEY_ID`, `RAZORPAY_PLAN_MONTHLY`, `RAZORPAY_PLAN_YEARLY`, `RAZORPAY_KEY_SECRET` and
   `RAZORPAY_WEBHOOK_SECRET`. Run the deploy workflow again.

## Useful extras

* **Give yourself (or a reviewer) Pro without paying** — Supabase → SQL editor:
  ```sql
  insert into subscriptions (user_id, plan, status, current_end)
  select id, 'yearly', 'active', now() + interval '1 year' from auth.users where email = 'you@example.com'
  on conflict (user_id) do update set status = 'active', current_end = excluded.current_end;
  ```
* **Change prices** — edit the plans in Razorpay (new plan IDs), then update the `RAZORPAY_PLAN_*` and
  `PRICE_*` variables.
* **See subscribers** — Supabase → Table editor → `subscriptions`.
* **Account deletion** — users can delete their own account from the Account page; any live renewal is
  cancelled at Razorpay first.

## How it fits together

```
Browser ──login──► Supabase Auth ──► profiles (prefs) · subscriptions
   │                                       ▲
   ├─Subscribe─► create-subscription ──► Razorpay ──webhook──► razorpay-webhook
   │             verify-payment ◄─ Checkout result
   └─premium data ◄─ Storage bucket "premium" (readable only when has_active_subscription())
GitHub Actions ──uploads paid JSON every run──► Storage bucket "premium"
```

Preferences (home page, heatmap universe, default screen, F&O-only filter, watchlist) are written to a
first-party cookie `sgt_prefs` while you're signed in, and mirrored to your profile so they follow you
across devices. Signing out removes the cookie.
