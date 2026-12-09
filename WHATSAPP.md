# WhatsApp Business inbox and automation

Texas Ranch Meat's WhatsApp system lives entirely in this repository's single
`main` branch, alongside the storefront, customer accounts, orders, and admin
dashboard:

- **Storefront entry point:** `js/whatsapp-chat.js` shows a floating
  "WhatsApp us" button once `WHATSAPP_BUSINESS_NUMBER` is set.
- **Admin inbox:** `js/whatsapp-admin.js` mounts inside both admin entry
  points (`/admin/` and `admin.html`) — conversations, unread counts, thread
  view, replies, template sending, automation toggles, and live updates.
- **Database:** `supabase/migrations/202612090001_whatsapp_inbox_automation.sql`
  creates contacts, conversations, messages, and automation rules with
  admin-only Row Level Security and seeded keyword automation
  (menu/prices, order, delivery, order status, payment, welcome, human
  handoff, STOP/START opt-out handling).
- **Webhook:** `supabase/functions/whatsapp-webhook` receives Meta customer
  messages and delivery statuses, verifies the `X-Hub-Signature-256`
  signature, stores everything in the inbox, and sends automation replies.
- **Sending:** `supabase/functions/whatsapp-send` is admin-only. It sends
  free-form replies inside WhatsApp's 24-hour customer service window,
  approved template messages outside it, and `order_status_update` template
  notifications when an admin changes an order's stage.

Meta credentials never enter this repository or the browser. They live only
in Supabase Edge Function secrets.

## Go-live checklist

### 1. Meta WhatsApp Business setup

1. In [Meta Business Suite](https://business.facebook.com/), confirm the
   Texas Ranch Meat business portfolio and WhatsApp Business Account (WABA).
2. In [Meta for Developers](https://developers.facebook.com/), create (or
   open) the app connected to that portfolio and add the **WhatsApp**
   product.
3. Add/verify the business phone number under WhatsApp → API Setup. Note:
   a number already used in the WhatsApp Business **app** may need Meta's
   coexistence flow or migration before it can send through the Cloud API;
   follow the prompts Meta shows for that number rather than deleting the
   app account first.
4. Create a **System User** in Business Settings with
   `whatsapp_business_messaging` and `whatsapp_business_management`
   permissions on the WABA, and generate its access token.
5. Collect these values (do not commit them anywhere):
   - WhatsApp phone number ID
   - WhatsApp Business Account ID
   - System user access token
   - Meta app secret (App Settings → Basic)
   - A verify token you invent (any long random string)

### 2. Supabase deployment

From a machine with the [Supabase CLI](https://supabase.com/docs/guides/cli)
logged in:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
supabase functions deploy whatsapp-webhook
supabase functions deploy whatsapp-send
supabase secrets set \
  WHATSAPP_ACCESS_TOKEN=<system-user-token> \
  WHATSAPP_PHONE_NUMBER_ID=<phone-number-id> \
  WHATSAPP_BUSINESS_ACCOUNT_ID=<waba-id> \
  WHATSAPP_VERIFY_TOKEN=<your-verify-token> \
  WHATSAPP_APP_SECRET=<meta-app-secret>
```

`supabase/config.toml` already disables JWT verification for the webhook
function only (Meta authenticates with its signature instead) and keeps it
on for `whatsapp-send`.

### 3. Connect Meta's webhook

In the Meta app dashboard under WhatsApp → Configuration:

- **Callback URL:**
  `https://<your-project-ref>.supabase.co/functions/v1/whatsapp-webhook`
- **Verify token:** the same `WHATSAPP_VERIFY_TOKEN` secret from step 2.
- Subscribe to the **`messages`** webhook field.

Meta immediately sends a verification request; the function answers it only
when the token matches.

### 4. Message templates

In WhatsApp Manager → Message templates, create and get approval for:

- **`order_status_update`** (Utility, English US) with body:
  `Hi {{1}}, your Texas Ranch Meat order #{{2}} is now: {{3}}. Reply here if you need anything.`
- **`customer_follow_up`** (Utility, English US) with body:
  `Hi {{1}}, this is Texas Ranch Meat following up on your message. Reply here and our team will help you.`

Template messages are required to start a conversation or reply after the
24-hour customer service window closes.

### 5. Turn on the storefront button

Set `WHATSAPP_BUSINESS_NUMBER` in `js/whatsapp-chat.js` to the business
number in international digits (for example `19495551234`) and deploy the
site. The floating WhatsApp button then appears on the storefront.

### 6. Test end to end

1. Message the business number from a personal phone: `MENU` should return
   the catalogue link, `AGENT` should mark the conversation "needs human"
   in the admin inbox, and `STOP` / `START` should toggle opt-out.
2. Open `/admin/` signed in as an admin: the WhatsApp inbox shows the
   conversation live, and a reply from the dashboard arrives on the phone.
3. Change an order's stage in the order pipeline: the customer receives the
   `order_status_update` template (once approved).
4. Confirm the connection badge in the inbox reads "WhatsApp connected".

## Operating notes

- Free-form replies are only allowed within 24 hours of the customer's last
  message; the inbox shows the window state and switches to template
  sending when it closes.
- Automation pauses automatically when a conversation is marked
  "needs human" or when an admin pauses it for that conversation.
- Opted-out customers receive no automation or order notifications until
  they reply `START`.
- Delivery/read/failed statuses from Meta update each message in the inbox.
