# Texas Ranch Meat — hosting and production rollout

## Hosting architecture

- **Domain:** GoDaddy manages `texasranchmeat.com` only. No GoDaddy hosting plan is needed.
- **Frontend hosting:** GitHub Pages.
- **Database and authentication:** Supabase (Postgres, Auth, and Row Level Security).
- **Source control and deployment:** this GitHub repository.

## Current rollout status

The frontend now uses the Supabase project configured in `js/supabase.js` for catalogue, customer profile, order and admin data. The email-confirmed phone + PIN flow is implemented in the repository but is **not production-ready until its SQL migration, SMTP configuration and Edge Function are deployed and tested**. GitHub Pages publishes only static frontend files; it does not deploy Supabase resources. Do not accept real customer orders until those backend steps and end-to-end tests pass.

1. Audit the 1.3 MB `data/ranch-state.json` file and public Git history. Determine whether it contains customer, order, phone, address, inventory, or other private business records. Preserve an authorized private backup before removing any sensitive data. Removing the current file alone does not remove it from Git history.
2. Deploy and validate email-confirmed Supabase Auth with phone + PIN sign-in. WhatsApp verification remains deferred until the complete application dry run passes.
3. Move customer, order, inventory, and admin data into Supabase. Enforce access with Row Level Security and server-side/Edge Function checks. Never put a Supabase service-role key in browser code.
4. Remove browser-side admin authorization and public raw-GitHub state synchronization.
5. Verify order creation, status changes, inventory updates, and admin permissions using separate customer/admin accounts.
6. Add payment processing only through a provider integration with trusted server-side webhook verification. Existing payment labels are not payment processing.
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


## Customer registration and phone + PIN access (December 2026)

The current implementation adds a Supabase Auth email-verification registration flow and a server-side phone + PIN login endpoint.

1. Check `supabase migration list` before applying database changes. Do **not** run a blanket `supabase db push` if `202612090001_whatsapp_inbox_automation.sql` is still pending; that would apply WhatsApp tables before the agreed WhatsApp phase. Apply any missing foundational migrations `202611150001` through `202611150007` in timestamp order, then apply `202612170001_email_verified_phone_pin_auth.sql` in the Supabase SQL Editor. Keep the WhatsApp migration deferred. Reconcile migration history with the CLI before a later blanket push.
2. Deploy the login Edge Function:
   `supabase functions deploy phone-pin-login`
3. In Supabase **Authentication → URL Configuration**, set the Site URL to `https://texasranchmeat.com` and allow the confirmation redirect `https://texasranchmeat.com/**` (also add the www domain if it is used).
4. In Supabase **Authentication → SMTP Settings**, configure the verified mail provider for `orders@texasranchmeat.com`. If this mailbox is hosted on Google Workspace/Gmail, use its supported SMTP credentials or app password; never commit SMTP credentials to this repository.
5. Set the sender name to **Texas Ranch Meat** and sender address to **orders@texasranchmeat.com**. Customize the Confirm Signup template with the Supabase confirmation URL.
6. Keep email confirmations enabled. A new profile stores the phone number, email, name and optional delivery details; Supabase Auth stores the PIN as a password hash. The customer cannot sign in until the email is confirmed.
7. Returning customer login accepts phone + PIN. The public `phone-pin-login` Edge Function performs the lookup server-side, checks email verification, applies a five-attempt/15-minute throttle and returns a Supabase Auth session only after password verification. It must remain deployed with JWT verification disabled because unauthenticated customers need to invoke it; credential verification and throttling happen inside the function.
8. Never store PINs in `profiles`, browser storage, logs, or GitHub. The browser only submits the PIN over HTTPS to Supabase Auth through the Edge Function.
9. Existing anonymous/provisional accounts created before this migration can be upgraded on the same browser/device if the customer still has that active session and registers using the same phone number. Accounts without that active session require an administrator-led reconciliation; do not create duplicate profiles or delete existing orders.

**Deployment boundary:** GitHub Pages publishes the frontend and does not deploy Supabase SQL migrations, Auth SMTP settings, or Edge Functions. Those Supabase steps must be completed in the Supabase project separately. Do not accept real customer orders until the migration, SMTP delivery, login function, RLS policies and end-to-end tests have passed.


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
