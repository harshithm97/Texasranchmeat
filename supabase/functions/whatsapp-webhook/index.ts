// Meta WhatsApp webhook: receives customer messages and delivery statuses,
// stores them in the admin inbox, and runs keyword automation replies.
// Deploy with verify_jwt = false (see supabase/config.toml); authenticity is
// enforced by Meta's X-Hub-Signature-256 signature instead.
import {
  DEFAULT_AUTOMATION_RULES,
  buildTextMessage,
  extractWebhookEvents,
  matchAutomationRule,
  renderAutomationReply
} from "../_shared/whatsapp-core.js";
import {
  corsHeaders,
  jsonResponse,
  sendWhatsAppPayload,
  serviceClient,
  verifyMetaSignature,
  whatsappConfig
} from "../_shared/whatsapp-server.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

async function upsertContactAndConversation(db: Db, event: {
  waId: string;
  profileName: string;
  body: string;
  timestamp: number;
}) {
  const inboundAt = new Date(event.timestamp).toISOString();
  const { data: existingContact } = await db
    .from("whatsapp_contacts")
    .select("*")
    .eq("wa_id", event.waId)
    .maybeSingle();

  let contact = existingContact;
  if (contact) {
    const updates: Record<string, unknown> = { last_inbound_at: inboundAt };
    if (event.profileName) updates.profile_name = event.profileName;
    const { data, error } = await db
      .from("whatsapp_contacts")
      .update(updates)
      .eq("id", contact.id)
      .select("*")
      .single();
    if (error) throw error;
    contact = data;
  } else {
    // Link to an existing storefront profile with the same phone, if any.
    const { data: profile } = await db
      .from("profiles")
      .select("id")
      .eq("phone", `+${event.waId}`)
      .maybeSingle();
    const { data, error } = await db
      .from("whatsapp_contacts")
      .insert({
        wa_id: event.waId,
        profile_name: event.profileName,
        profile_id: profile?.id || null,
        last_inbound_at: inboundAt
      })
      .select("*")
      .single();
    if (error) throw error;
    contact = data;
  }

  const { data: existingConversation } = await db
    .from("whatsapp_conversations")
    .select("*")
    .eq("contact_id", contact.id)
    .maybeSingle();

  let conversation = existingConversation;
  if (conversation) {
    const { data, error } = await db
      .from("whatsapp_conversations")
      .update({
        status: conversation.status === "closed" ? "open" : conversation.status,
        unread_count: (conversation.unread_count || 0) + 1,
        last_message_at: inboundAt,
        last_message_preview: event.body.slice(0, 160)
      })
      .eq("id", conversation.id)
      .select("*")
      .single();
    if (error) throw error;
    conversation = data;
  } else {
    const { data, error } = await db
      .from("whatsapp_conversations")
      .insert({
        contact_id: contact.id,
        unread_count: 1,
        last_message_at: inboundAt,
        last_message_preview: event.body.slice(0, 160)
      })
      .select("*")
      .single();
    if (error) throw error;
    conversation = data;
  }
  return { contact, conversation };
}

async function runAutomation(
  db: Db,
  contact: Record<string, unknown>,
  conversation: Record<string, unknown>,
  body: string
) {
  if (!conversation.automation_enabled) return;
  if (conversation.status === "needs_human") return;

  const { data: rules } = await db
    .from("whatsapp_automation_rules")
    .select("*")
    .eq("enabled", true)
    .order("priority", { ascending: true });
  const rule = matchAutomationRule(
    body,
    rules && rules.length ? rules : DEFAULT_AUTOMATION_RULES
  );
  if (!rule) return;

  // An opted-out contact only gets the opt-in confirmation, nothing else.
  if (contact.opted_out && rule.action !== "opt_in") return;

  const reply = renderAutomationReply(rule, {
    name: String(contact.profile_name || "").split(" ")[0]
  });

  if (rule.action === "opt_out" || rule.action === "opt_in") {
    await db
      .from("whatsapp_contacts")
      .update({ opted_out: rule.action === "opt_out" })
      .eq("id", contact.id);
  }
  if (rule.action === "handoff") {
    await db
      .from("whatsapp_conversations")
      .update({ status: "needs_human" })
      .eq("id", conversation.id);
  }
  if (!reply) return;

  let whatsappMessageId: string | null = null;
  let status = "sent";
  let error: string | null = null;
  try {
    const result = await sendWhatsAppPayload(
      buildTextMessage(String(contact.wa_id), reply)
    );
    whatsappMessageId = result.messages?.[0]?.id || null;
  } catch (sendError) {
    status = "failed";
    error = sendError instanceof Error ? sendError.message : String(sendError);
  }
  const now = new Date().toISOString();
  await db.from("whatsapp_messages").insert({
    conversation_id: conversation.id,
    contact_id: contact.id,
    whatsapp_message_id: whatsappMessageId,
    direction: "outbound",
    source: "automation",
    message_type: "text",
    body: reply,
    status,
    error
  });
  await db
    .from("whatsapp_conversations")
    .update({ last_message_at: now, last_message_preview: reply.slice(0, 160) })
    .eq("id", conversation.id);
  await db
    .from("whatsapp_contacts")
    .update({ last_outbound_at: now })
    .eq("id", contact.id);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const config = whatsappConfig();

  // Meta webhook verification handshake.
  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token && config.verifyToken && token === config.verifyToken) {
      return new Response(challenge || "", {
        status: 200,
        headers: { "Content-Type": "text/plain" }
      });
    }
    return jsonResponse({ error: "Webhook verification failed." }, 403);
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const rawBody = await req.text();
  const valid = await verifyMetaSignature(
    rawBody,
    req.headers.get("x-hub-signature-256"),
    config.appSecret
  );
  if (!valid) {
    return jsonResponse({ error: "Invalid webhook signature." }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid JSON payload." }, 400);
  }

  const db = serviceClient();
  const { messages, statuses } = extractWebhookEvents(payload);

  for (const event of messages) {
    const { contact, conversation } = await upsertContactAndConversation(db, event);
    // Idempotent insert: Meta retries deliveries, and whatsapp_message_id is
    // unique, so a duplicate delivery must not duplicate the inbox message
    // or re-run automation.
    const { data: inserted, error } = await db
      .from("whatsapp_messages")
      .upsert(
        {
          conversation_id: conversation.id,
          contact_id: contact.id,
          whatsapp_message_id: event.messageId,
          direction: "inbound",
          source: "customer",
          message_type: event.type,
          body: event.body,
          status: "received",
          raw: event.raw,
          created_at: new Date(event.timestamp).toISOString()
        },
        { onConflict: "whatsapp_message_id", ignoreDuplicates: true }
      )
      .select("id");
    if (error) throw error;
    if (inserted && inserted.length) {
      await runAutomation(db, contact, conversation, event.body);
    }
  }

  for (const status of statuses) {
    await db
      .from("whatsapp_messages")
      .update({ status: status.status, error: status.error })
      .eq("whatsapp_message_id", status.messageId);
  }

  return jsonResponse({ received: true, messages: messages.length, statuses: statuses.length });
});
