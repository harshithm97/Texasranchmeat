# Texas Ranch Meat — hosting and production rollout

## Hosting architecture

- **Domain:** GoDaddy manages `texasranchmeat.com` only. No GoDaddy hosting plan is needed.
- **Frontend hosting:** GitHub Pages.
- **Database and authentication:** Supabase (Postgres, Auth, and Row Level Security).
- **Source control and deployment:** this GitHub repository.

## Current rollout status

The frontend now uses the Supabase project configured in `js/supabase.js` for catalogue, customer profile, order and admin data. Guest checkout, payment-gated order acceptance, and manual Zelle/Venmo confirmation are implemented in the repository. Stripe/card payments are intentionally deferred. Guest checkout is **not production-ready until the guest-checkout SQL migration, Supabase Edge Functions, and Google address-validation secret are deployed and end-to-end tested**. Customer accounts and email verification are optional and must not gate guest checkout. GitHub Pages publishes only static frontend files; it does not deploy Supabase resources. Do not accept real customer orders until those backend steps and end-to-end tests pass.

1. Audit the 1.3 MB `data/ranch-state.json` file and public Git history. Determine whether it contains customer, order, phone, address, inventory, or other private business records. Preserve an authorized private backup before removing any sensitive data. Removing the current file alone does not remove it from Git history.
2. Deploy and validate email-confirmed Supabase Auth with phone + PIN sign-in. WhatsApp verification remains deferred until the complete application dry run passes.
3. Move customer, order, inventory, and admin data into Supabase. Enforce access with Row Level Security and server-side/Edge Function checks. Never put a Supabase service-role key in browser code.
4. Remove browser-side admin authorization and public raw-GitHub state synchronization.
5. Verify order creation, status changes, inventory updates, and admin permissions using separate customer/admin accounts.
6. Deploy guest checkout. Manual Zelle/Venmo orders must be confirmed by an administrator before fulfillment. Stripe is deferred and is not part of this rollout.
7. Restore or replace the referenced `assets/logo.jpg` asset; the current repository tree does not contain an `assets` directory.
8. Add automated tests, monitoring, backups, and a tested recovery procedure.

## GitHub Pages

The Pages workflow runs automatically on pushes to `main` after the unit-test step succeeds. It publishes the HTML, CSS, JavaScript, assets and customer-facing page folders—not the repository's `data/` directory or deployment documents. A successful Pages deployment does not mean Supabase migrations, SMTP or Edge Functions have been deployed.

After the blockers are resolved:
1. In GitHub, open **Settings → Pages** for this repository.
2. Select **GitHub Actions** as the build and deployment source.
3. Set the custom domain to `texasranchmeat.com` and complete GitHub's domain verification.
4. Confirm the Pages custom domain is configured before changing DNS.
5. Run the Pages workflow manually and verify the site and HTTPS before directing customers to it.

## GoDaddy DNS

Only after GitHub Pages accepts the custom domain and verification is complete, manage DNS in GoDaddy (provided the domain uses GoDaddy nameservers):

- Apex `@` A records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`.
- `www` CNAME: `harshithm97.github.io`.

Do not delete or alter MX, TXT, or other existing records; they may support email or domain verification. DNS propagation can take time. Enable HTTPS in GitHub Pages after DNS is verified.

## Supabase setup still required

Create a Supabase project, then configure the schema, Auth providers, Row Level Security policies, and any Edge Functions. Store only the public anon/publishable key in the frontend; keep service-role credentials server-side. The Supabase project URL and publishable key are wired into `js/supabase.js`. Apply the migrations, configure Auth SMTP and URL settings, deploy the Edge Functions, and verify RLS before production. Do not commit any service-role key or WhatsApp provider token.

## WhatsApp Business

The WhatsApp inbox, automation, webhook, and sending functions are part of this same `main` branch. Follow `WHATSAPP.md` to apply the WhatsApp migration, deploy the Edge Functions, set Meta secrets in Supabase, connect the webhook, and enable the storefront chat button.


## Customer registration, phone + PIN login, and email verification (optional account feature)

The application separates Supabase authentication from Texas Ranch Meat's order-eligibility email verification.

### Required Supabase configuration

1. Set the Site URL to `https://texasranchmeat.com` in **Authentication → URL Configuration**.
2. Configure the Resend sender domain `texasranchmeat.com`. Add the exact DKIM record and merge Resend's SPF include into the existing SPF TXT record if one already exists; do not publish multiple SPF records for the same hostname. Preserve Microsoft 365 MX records and existing mail-routing records.
3. Apply `supabase/migrations/202612190001_separate_auth_and_email_verification.sql` after checking the current migration history. This migration preserves existing non-null `profiles.email_verified_at` values and existing orders.
4. Only after the migration succeeds, open Supabase **Authentication → Sign In / Providers → Email**, keep Email enabled and turn **Confirm Email OFF**. This allows new customers to authenticate immediately after signup. The application-level verification timestamp remains unset until a customer redeems a Texas Ranch Meat verification link.
5. Set Supabase Edge Function secrets:
   ```sh
   supabase secrets set RESEND_API_KEY=re_your_key
   supabase secrets set RESEND_FROM_EMAIL=orders@texasranchmeat.com
   supabase secrets set APP_BASE_URL=https://texasranchmeat.com
   ```
6. Deploy the functions:
   ```sh
   supabase functions deploy phone-pin-login
   supabase functions deploy send-email-verification
   supabase functions deploy verify-email
   ```
7. `phone-pin-login` and `verify-email` are public invocation endpoints and have JWT verification disabled in `supabase/config.toml`. Phone/PIN credentials are checked server-side with Supabase Auth and rate-limited. `send-email-verification` requires a valid customer JWT.
8. Test with a new dedicated customer account. Confirm signup returns a session, the customer can sign in using phone/PIN before email verification, Resend delivers the link, the link can only be used once within 24 hours, and the profile's application verification timestamp changes only after successful redemption.
9. Confirm that guest orders work without a user session or email verification. The legacy account-based order path remains separate; guest delivery and payment checks are enforced server-side.
10. Do not disable the database verification trigger, expose the Resend API key, or put a service-role key in frontend code.

### Customer experience

- Registration immediately establishes an authenticated session and retains phone/PIN sign-in.
- A verification message is sent from **Texas Ranch Meat <orders@texasranchmeat.com>** using Resend.
- Customers can sign in, browse, view orders and manage their profile while email verification is pending.
- The account dock and My Profile expose a resend action. Sending is limited to five requests per user per hour.
- The verification link expires after 24 hours and is single-use.
- Email verification is optional for account features and is never required for guest checkout. The legacy account-based order flow remains separate.

**Email operations:** Microsoft 365 remains the mailbox provider for ordinary business email. Resend sends the application's transactional verification messages. Do not replace or delete Microsoft 365 MX records.

**Deployment boundary:** GitHub Pages deploys only the frontend. Apply the SQL migration, configure Supabase Auth, set Resend secrets and deploy Edge Functions separately. Do not treat a successful GitHub Pages workflow as proof that email delivery or Supabase backend deployment is complete.


## Google Address Validation — US rollout

1. In Google Cloud, select the project for Texas Ranch Meat, enable **Address Validation API** (`addressvalidation.googleapis.com`), attach billing, and create a restricted server-side API key. Restrict the key to the Address Validation API and do not expose it in frontend code.
2. In Supabase Edge Function secrets, set `GOOGLE_MAPS_API_KEY` to that key. Supabase provides the project URL, anon key, and service-role key to Edge Functions; never add the service-role key or Google key to GitHub or browser JavaScript.
3. Apply `supabase/migrations/202612170002_google_address_validation.sql` in the Supabase SQL Editor after the existing foundational migrations.
4. Deploy `supabase functions deploy google-address-validation`. The function requires an authenticated customer JWT and performs Google validation server-side with USPS CASS enabled for US addresses.
5. Test a known deliverable residential address, a corrected address, a missing apartment/unit, an invalid street, a rural/newly developed address, and an address outside the US. The storefront must not allow order creation until the customer confirms a complete premise-level result; the database independently enforces this gate.
6. Address validation confirms the standardized postal address and premise-level match; it does not prove who lives there or guarantee that Texas Ranch Meat can deliver there. Delivery-zone eligibility remains a separate business rule.

Google's official request and response guidance: https://developers.google.com/maps/documentation/address-validation/requests-validate-address and https://developers.google.com/maps/architecture/choose-an-address-validation-solution


## 35-mile Irving 75063 delivery zone and driver routing

The delivery boundary is a **35-mile straight-line radius** from an approximate ZIP 75063 (Irving, TX) centroid reference point (32.917, -96.972). ZIP 75063 identifies the hub area; it is not a street address. The database compares each Google-validated customer premise coordinate to this fixed reference point. The ZIP centroid is approximate, so replace it with the exact dispatch-address coordinates before production if the ranch is not at the centroid.

1. Apply `supabase/migrations/202612170004_irving_75063_delivery_radius.sql` after the Google address validation migration.
2. Enable **Routes API** in the same Google Cloud project. Ensure the server-side API key is restricted to Address Validation API and Routes API, with billing enabled. Keep `GOOGLE_MAPS_API_KEY` in Supabase Edge Function secrets only.
3. Deploy `supabase functions deploy driver-route`.
4. In Admin → Delivery Operations, select up to nine open orders. The server rechecks admin permission, verified addresses and the 35-mile radius, then asks Google Routes API to optimize a driving loop from the 75063 Irving hub reference point and back.
5. The admin route map displays the optimized path and numbered stops; Google Maps opens the same stop sequence for driver navigation. The route's drive-time estimate excludes unloading and customer handoff time.

The 35-mile test is straight-line radial distance, not driving distance. Road travel can be longer. The database trigger runs on new order inserts only; it does not revalidate existing orders or later updates. No new Edge Function is needed for this enforcement. The existing driver-route function remains solely for admin route optimization and uses the same approximate 75063 reference point.


## Guest checkout and manual payment confirmation (December 22, 2026)

Guest checkout is the default storefront order path. A customer can browse, add items, enter contact and delivery details, and place an order without a Supabase Auth account, phone/PIN login, or email verification. Customer accounts remain optional for profile and order-history features. The initial payment rollout supports **Zelle and Venmo only**. Stripe/card payments are intentionally deferred.

### Required Supabase deployment

1. Confirm the foundational customer/orders migrations and the Irving 75063 delivery-radius migration are already applied. Then apply `supabase/migrations/202612220001_guest_checkout.sql` in the Supabase SQL Editor. This migration makes `orders.customer_id` nullable, adds guest contact/address fields, stores verified coordinates, introduces the `Awaiting Payment` state, and prevents unpaid orders from moving into fulfillment.
2. Set the Google Address Validation API key as a server-only Supabase secret:
   ```sh
   supabase secrets set GOOGLE_MAPS_API_KEY=your_google_server_key
   ```
   Do not commit this value or expose it in browser code.
3. Deploy the Edge Functions:
   ```sh
   supabase functions deploy create-guest-order --no-verify-jwt
   supabase functions deploy driver-route
   ```
4. Confirm `create-guest-order` is configured with JWT verification disabled in `supabase/config.toml`. The guest endpoint validates delivery addresses with Google server-side and creates the order through a service-role-only database function.
5. Zelle and Venmo guest orders are created as `Awaiting Payment` / `Pending`. An authorized admin must manually mark payment as Paid in Admin → Payments. The database blocks fulfillment status changes until payment is Paid.
6. Add the official Zelle recipient and Venmo business handle to the customer-facing payment instructions before accepting manual-payment orders. They have not been configured in this repository.
7. Test guest checkout in staging for Zelle, Venmo, invalid address, outside-radius address, out-of-stock item, duplicate submissions, and manual payment confirmation. Confirm that a guest order cannot move to Received/Packaged until payment is confirmed.
8. Test a paid guest order in Admin → Delivery Operations. Guest orders use the server-validated address coordinates and should appear in routing only after payment is confirmed.

### Payment security and limits

- Prices, pack weights, inventory and totals are recalculated server-side from the live catalogue.
- Delivery address and coordinates are revalidated by Google Address Validation before the order RPC runs; the database independently enforces the 35-mile Irving delivery boundary.
- Guest orders are never tied to a fake customer account. Customer account creation is optional.
- Zelle/Venmo remain pending until an authorized admin manually confirms funds received.
- Stripe/card checkout, Stripe secrets, and Stripe webhook configuration are deferred. They are not required for this initial rollout.
- GitHub Pages deployment does not apply the Supabase migration or deploy Edge Functions. Guest checkout will not work in production until the backend steps above are completed.


### Zelle payment page and administrator-managed QR

The guest checkout redirects to `/payment/?order=<order-id>` after the server reserves the order. The payment page retrieves the order total and payment instructions through the public `guest-payment-details` Edge Function. The order UUID is the lookup token; the function returns only the payment summary for an `Awaiting Payment` order and never exposes guest contact or delivery details.

Administrators can configure the Zelle payment link and upload a PNG, JPG, or WebP QR image (maximum 5 MB) in Admin → Zelle payment page. The QR image is stored in the public-read `payment-assets` Supabase Storage bucket. Public read is required so customers can load the QR image; uploads and payment-settings changes are restricted by policies to users listed in `public.admin_users`.

Apply the new migration `supabase/migrations/202612220002_zelle_payment_page.sql`, then deploy both public guest functions:

```sh
supabase functions deploy create-guest-order --no-verify-jwt
supabase functions deploy guest-payment-details --no-verify-jwt
```

Configure the official Zelle link and QR image from the authenticated Admin workspace. The payment page displays the order number, exact amount, QR code and link. Customers can report that they have sent payment, but this does not mark the order paid; an administrator must verify receipt in Admin → Payment tracking. The order remains blocked from fulfillment until the admin confirms payment.
