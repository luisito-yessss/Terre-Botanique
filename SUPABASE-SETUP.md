# Terre Botanique — backend launch guide (Netlify + Supabase)

This guide is for the redesigned storefront hosted at:

- Public site: https://terre-botanique-2.netlify.app
- Backend: Supabase (database, owner authentication, image/video storage and Edge Functions)
- Payments: Stripe Checkout
- Transactional email: Resend

The old GitHub Pages deployment is not changed by this backend setup. The frontend and backend are separate services.

## What is prepared in this repository

- Database migrations for the catalogue, homepage settings, inventory reservations, orders, stock handling and the redesigned product-story fields.
- Private owner authentication and admin-only database policies.
- Edge Functions for username/password owner login, checkout creation, Stripe webhook processing, newsletter consent and order-email retry.
- Stripe price validation on the server: the browser never chooses the amount charged.
- Inventory reservation before checkout, release after a failed/expired checkout and commitment after verified payment.
- Order confirmation email in French, Spanish or English, plus a detailed owner notification.
- A checklist for testing before real sales.

No Supabase, Stripe or Resend account has been created on the owner's behalf. The backend is not live until the owner creates those accounts, applies the migrations, adds secrets and deploys the functions.

## 1. Create the Supabase project

1. Open https://supabase.com/dashboard and sign in using the business owner's account.
2. Create a new project named `terre-botanique`.
3. Choose a database region suitable for the store's customers (Europe is a sensible starting point for a Spain-based store).
4. Save the database password in the owner's password manager. Do not send it in chat or commit it to GitHub.
5. Wait until the project has finished provisioning.
6. Open Project Settings → API and copy the **Project URL** and the **publishable / anon public key**. These two values are intended for the browser; the service-role/secret key is not.

## 2. Apply all database migrations in order

In the repository, open these files:

1. `supabase/migrations/202612120001_initial_schema.sql`
2. `supabase/migrations/202612120002_stock_reservations.sql`
3. `supabase/migrations/202612130003_launch_fields_and_order_locale.sql`

In Supabase, open SQL Editor → New query. Paste and run the complete contents of migration 001, then 002, then 003, in that exact order. Wait for each to finish successfully before running the next.

These migrations create the database tables, row-level security policies, storage buckets, first 15 catalogue placeholders, stock reservation logic and editorial fields for each product. They also store each customer's selected language on the order.

Do not run only migration 003. It depends on the earlier migrations.

## 3. Create and authorise the owner account

1. In Supabase, open Authentication → Users.
2. Create an owner user using the business email address and a new strong password.
3. Confirm the user if the dashboard offers an email-confirmation option.
4. In Authentication → Providers → Email, turn off public sign-ups. The public should not be able to create Atelier accounts.
5. In SQL Editor, run the following query after replacing the email with the exact owner account email:

```sql
insert into public.admin_users(user_id)
select id from auth.users
where lower(email) = lower('OWNER_EMAIL_HERE')
on conflict (user_id) do nothing;
```

Only users in `public.admin_users` can use the Atelier. Do not share the owner's password.

The public login will use a username and password. Supabase Auth itself stores the owner's account under the private email address; the `admin-login` Edge Function maps the chosen username to that email without exposing the email in the login form.

## 4. Configure Supabase Auth URLs

In Authentication → URL Configuration:

- Site URL: `https://terre-botanique-2.netlify.app`
- Add redirect URL: `https://terre-botanique-2.netlify.app/**`

Use the exact Netlify primary URL above. Do not add a preview deploy URL as the production Site URL.

## 5. Prepare Stripe in test mode

The business owner should create or use the company's Stripe account.

1. Open https://dashboard.stripe.com and switch to **test mode**.
2. Create a shipping rate for the shipping service and price the business has actually decided to offer. Do not assume shipping is free.
3. Copy the shipping rate ID (it begins with `shr_`).
4. Copy the Stripe **test secret key** (begins with `sk_test_`).

The backend currently allows shipping to Spain only by default (`SHIPPING_COUNTRIES=ES`). Expand this only after the owner has decided which countries the business can serve and has configured the correct shipping prices.

Do not use live Stripe keys yet.

## 6. Prepare transactional email in Resend

1. Open https://resend.com and create/use the business owner's account.
2. Add a domain the business owns and verify it by adding the DNS records Resend provides.
3. Create an API key with sending access.
4. Choose a sender address on the verified domain, such as `Terre Botanique <commandes@YOUR-VERIFIED-DOMAIN>`.

Resend requires a verified domain you own for production sending. The Netlify subdomain is not an owned email-sending domain. For a limited test, Resend may allow its onboarding sender to send only to the account's own verified recipient; do not treat that as production email setup.

## 7. Set Supabase Edge Function secrets

In Supabase → Edge Functions → Secrets, add these values:

| Secret | Value |
|---|---|
| `SITE_URL` | `https://terre-botanique-2.netlify.app` |
| `STRIPE_SECRET_KEY` | Stripe test secret key (`sk_test_...`) |
| `STRIPE_SHIPPING_RATE_ID` | Shipping rate ID created in Stripe test mode (`shr_...`) |
| `OWNER_EMAIL` | Email address that receives full order notifications |
| `OWNER_LOGIN_USERNAME` | Username Leo will type to enter the Atelier |
| `OWNER_LOGIN_EMAIL` | Same email address as the Supabase Auth owner user |
| `RESEND_API_KEY` | Resend API key |
| `EMAIL_FROM` | Sender name and address on the verified Resend domain |
| `SHIPPING_COUNTRIES` | `ES` |
| `STRIPE_AUTOMATIC_TAX` | `false` until the owner/accountant configures tax collection |

Supabase automatically provides its project URL and server-side service key to Edge Functions. Its legacy anon key is also available as `SUPABASE_ANON_KEY`. Never add the service-role/secret key to Netlify, `backend-config.js`, HTML, JavaScript or GitHub.

You can also configure these secrets from the CLI. Keep the filled `.env` file local; it is ignored by Git.

## 8. Deploy the database functions

The repository includes `supabase/config.toml`, which sets which functions require a user JWT. On a computer with the repository downloaded and Supabase CLI installed, open a terminal in the repository folder and run:

```bash
supabase login
supabase link --project-ref YOUR_SUPABASE_PROJECT_REF
supabase functions deploy
```

Deploying all functions reads the checked-in config:

- `create-checkout` — public checkout start; prices are fetched and validated from the database.
- `stripe-webhook` — verifies Stripe's signed event and confirms paid orders.
- `newsletter` — records an email only with explicit consent.
- `admin-login` — maps the Atelier username to the owner Auth email and returns an Auth session only after admin permission is verified.
- `resend-order-email` — requires an authenticated admin session.

The CLI command `supabase link` needs the project reference shown in the Supabase project URL/dashboard. Do not use the project database password as the project reference.

## 9. Add the Stripe webhook

In Stripe test mode, create a webhook endpoint with this URL:

```
https://YOUR_SUPABASE_PROJECT_REF.supabase.co/functions/v1/stripe-webhook
```

Subscribe only to:

- `checkout.session.completed`
- `checkout.session.expired`

Copy the endpoint's signing secret (begins with `whsec_`) into Supabase Edge Function Secrets as `STRIPE_WEBHOOK_SECRET`.

The webhook checks Stripe's signature against the unmodified request body. Each Stripe endpoint and environment has its own signing secret: the test-mode secret must be used with the test-mode Stripe key.

## 10. Connect the redesigned frontend

The frontend ZIP deliberately contains placeholders in `backend-config.js`. After the Supabase project exists:

1. Open `backend-config.js` in the frontend folder.
2. Set `supabaseUrl` to the Supabase Project URL.
3. Set `supabaseAnonKey` to the **public** publishable/anon key.
4. Save the file.
5. Deploy the updated frontend folder to the existing Netlify site's Deploys page.

The public key is safe to use in the browser only because the database tables have row-level security enabled. Never use a secret/service-role key here.

## 11. Test everything before real sales

Use Stripe test mode only and verify all of the following:

- Catalogue loads from Supabase instead of the static preview JSON.
- The owner can sign in to the Atelier with the configured username and password.
- A non-admin account is refused.
- Leo can edit a product name, description, price, category, stock and photograph.
- Product story, fragrance notes, ingredients, wearing guidance, volume, concentration, mood, occasion and tags are stored in the database.
- Leo can edit the home hero, story and announcement text; uploaded media is visible publicly.
- A saved edit is visible in a separate browser after refreshing.
- A multi-product basket creates a Stripe Checkout session with database prices, customer details and shipping.
- A successful test payment creates one paid order with an order number and reduces finite stock once.
- The customer receives an email in the selected language and the owner receives the full order details.
- A cancelled/expired checkout releases the reserved stock.
- The Atelier can resend an order email and update fulfilment status.
- A newsletter address is stored only after the visitor ticks the consent box.

Check Supabase Edge Function logs, Stripe webhook delivery logs and Resend's email logs when diagnosing a failed test. Do not switch to live Stripe mode until the owner has reviewed the results.

## 12. Business details required before launch

The owner must confirm the real perfume prices, stock quantities, product descriptions, fragrance notes, sizes, images, shipping prices, delivery countries, legal business details, privacy notice, terms of sale, returns/refund policy and tax setup. The website code intentionally does not invent these facts.

The owner should review the legal pages and tax/shipping configuration with the appropriate professional before accepting real payments.
