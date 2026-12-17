# Texas Ranch Meat — hosting and production rollout

## Hosting architecture

- **Domain:** GoDaddy manages `texasranchmeat.com` only. No GoDaddy hosting plan is needed.
- **Frontend hosting:** GitHub Pages.
- **Database and authentication:** Supabase (Postgres, Auth, and Row Level Security).
- **Source control and deployment:** this GitHub repository.

## Current rollout status

This repository is in **local test mode**. Unverified test profiles and orders are permitted for development only. Test data stays in the visitor’s browser and is not shared across devices or sent for fulfillment. Do not treat this flow as a live ordering system or accept real customer information/payments.

1. Audit the 1.3 MB `data/ranch-state.json` file and public Git history. Determine whether it contains customer, order, phone, address, inventory, or other private business records. Preserve an authorized private backup before removing any sensitive data. Removing the current file alone does not remove it from Git history.
2. Replace browser-only phone login with Supabase Auth before production. WhatsApp verification is deferred until the application is otherwise complete and ready for launch.
3. Move customer, order, inventory, and admin data into Supabase. Enforce access with Row Level Security and server-side/Edge Function checks. Never put a Supabase service-role key in browser code.
4. Remove browser-side admin authorization and public raw-GitHub state synchronization.
5. Verify order creation, status changes, inventory updates, and admin permissions using separate customer/admin accounts.
6. Add payment processing only through a provider integration with trusted server-side webhook verification. Existing payment labels are not payment processing.
7. Restore or replace the referenced `assets/logo.jpg` asset; the current repository tree does not contain an `assets` directory.
8. Add automated tests, monitoring, backups, and a tested recovery procedure.

## GitHub Pages

The static Pages workflow is intentionally **manual-only** while the privacy and backend blockers remain open. The current test-mode interface is for development review only and is not an approved public ordering release. It publishes only the HTML, CSS, JavaScript, and optional assets—not the repository's `data/` directory or deployment documents.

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

Create a Supabase project, then configure the schema, Auth providers, Row Level Security policies, and any Edge Functions. Store only the public anon/publishable key in the frontend; keep service-role credentials server-side. A Supabase project URL and publishable key have been supplied in the project conversation but are not yet wired into the application. Configure the client, schema, Auth, RLS, and Edge Functions before production. Do not commit any service-role key or WhatsApp provider token.

## WhatsApp Business

The WhatsApp inbox, automation, webhook, and sending functions are part of this same `main` branch. Follow `WHATSAPP.md` to apply the WhatsApp migration, deploy the Edge Functions, set Meta secrets in Supabase, connect the webhook, and enable the storefront chat button.


## Customer registration and phone + PIN access (December 2026)

The current implementation adds a Supabase Auth email-verification registration flow and a server-side phone + PIN login endpoint.

1. Apply the new migration:
   `supabase db push`
2. Deploy the login Edge Function:
   `supabase functions deploy phone-pin-login`
3. In Supabase **Authentication → URL Configuration**, set the Site URL to `https://texasranchmeat.com` and allow the confirmation redirect `https://texasranchmeat.com/**` (also add the www domain if it is used).
4. In Supabase **Authentication → SMTP Settings**, configure the verified mail provider for `orders@texasranchmeat.com`. If this mailbox is hosted on Google Workspace/Gmail, use its supported SMTP credentials or app password; never commit SMTP credentials to this repository.
5. Set the sender name to **Texas Ranch Meat** and sender address to **orders@texasranchmeat.com**. Customize the Confirm Signup template with the Supabase confirmation URL.
6. Keep email confirmations enabled. A new profile stores the phone number, email, name and optional delivery details; Supabase Auth stores the PIN as a password hash. The customer cannot sign in until the email is confirmed.
7. Returning customer login accepts phone + PIN. The public `phone-pin-login` Edge Function performs the lookup server-side, checks email verification, applies a five-attempt/15-minute throttle and returns a Supabase Auth session only after password verification. It must remain deployed with JWT verification disabled because unauthenticated customers need to invoke it; credential verification and throttling happen inside the function.
8. Never store PINs in `profiles`, browser storage, logs, or GitHub. The browser only submits the PIN over HTTPS to Supabase Auth through the Edge Function.
9. Existing anonymous/provisional accounts created before this migration are not automatically converted to email-verified phone/PIN accounts. Reconcile or re-register those accounts before production.

**Deployment boundary:** GitHub Pages publishes the frontend and does not deploy Supabase SQL migrations, Auth SMTP settings, or Edge Functions. Those Supabase steps must be completed in the Supabase project separately. Do not accept real customer orders until the migration, SMTP delivery, login function, RLS policies and end-to-end tests have passed.
