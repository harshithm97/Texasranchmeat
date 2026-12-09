// Admin-only WhatsApp sending: inbox replies, template messages outside the
// 24-hour customer service window, and order-status notifications.
// The caller must be a signed-in Texas Ranch Meat admin (public.admin_users).
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  buildTemplateMessage,
  buildTextMessage,
  isCustomerServiceWindowOpen,
  normalizeWhatsAppId
} from "../_shared/whatsapp-core.js";
import {
  corsHeaders,
  isWhatsAppConfigured,
  jsonResponse,
  sendWhatsAppPayload,
  serviceClient,
  whatsappConfig
} from "../_shared/whatsapp-server.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

async function requireAdmin(req: Request): Promise<{ id: string } | Response> {
  const authHeader = req.headers.get("Authorization") || "";
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) return jsonResponse({ error: "Supabase auth is not configured." }, 500);
  const client = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false }
  });
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return jsonResponse({ error: "Sign in required." }, 401);
  const db = serviceClient();
  const { data: admin } = await db
    .from("admin_users")
    .select("user_id")
    .eq("user_id", data.user.id)
    .maybeSingle();
  if (!admin) return jsonResponse({ error: "Administrator access required." }, 403);
  return { id: data.user.id };
}

async function resolveContactAndConversation(
  db: Db,
  body: Record<string, unknown>
) {
  if (body.conversationId) {
    const { data: conversation } = await db
      .from("whatsapp_conversations")
      .select("*, whatsapp_contacts(*)")
      .eq("id", body.conversationId)
      .maybeSingle();
    if (!conversation) throw new Error("Conversation not found.");
    return { conversation, contact: conversation.whatsapp_contacts };
  }
  const waId = normalizeWhatsAppId(body.to);
  if (!waId) throw new Error("A valid WhatsApp number is required.");
  let { data: contact } = await db
    .from("whatsapp_contacts")
    .select("*")
    .eq("wa_id", waId)
    .maybeSingle();
  if (!contact) {
    const inserted = await db
      .from("whatsapp_contacts")
      .insert({ wa_id: waId, profile_name: String(body.name || "") })
      .select("*")
      .single();
    if (inserted.error) throw inserted.error;
    contact = inserted.data;
  }
  let { data: conversation } = await db
    .from("whatsapp_conversations")
    .select("*")
    .eq("contact_id", contact.id)
    .maybeSingle();
  if (!conversation) {
    const inserted = await db
      .from("whatsapp_conversations")
      .insert({ contact_id: contact.id })
      .select("*")
      .single();
    if (inserted.error) throw inserted.error;
    conversation = inserted.data;
  }
  return { conversation, contact };
}

async function deliver(
  db: Db,
  adminId: string,
  conversation: Record<string, unknown>,
  contact: Record<string, unknown>,
  payload: Record<string, unknown>,
  displayBody: string,
  messageType: string
) {
  let whatsappMessageId: string | null = null;
  let status = "sent";
  let error: string | null = null;
  try {
    const result = await sendWhatsAppPayload(payload);
    whatsappMessageId = result.messages?.[0]?.id || null;
  } catch (sendError) {
    status = "failed";
    error = sendError instanceof Error ? sendError.message : String(sendError);
  }
  const now = new Date().toISOString();
  const { data: message, error: insertError } = await db
    .from("whatsapp_messages")
    .insert({
      conversation_id: conversation.id,
      contact_id: contact.id,
      whatsapp_message_id: whatsappMessageId,
      direction: "outbound",
      source: "admin",
      message_type: messageType,
      body: displayBody,
      status,
      error,
      sent_by: adminId
    })
    .select("*")
    .single();
  if (insertError) throw insertError;
  await db
    .from("whatsapp_conversations")
    .update({
      unread_count: 0,
      last_message_at: now,
      last_message_preview: displayBody.slice(0, 160)
    })
    .eq("id", conversation.id);
  await db
    .from("whatsapp_contacts")
    .update({ last_outbound_at: now })
    .eq("id", contact.id);
  if (status === "failed") {
    return jsonResponse({ error, message }, 502);
  }
  return jsonResponse({ message });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const db = serviceClient();

  try {
    if (body.action === "status") {
      const config = whatsappConfig();
      return jsonResponse({
        configured: isWhatsAppConfigured(),
        phoneNumberIdSet: Boolean(config.phoneNumberId),
        businessAccountIdSet: Boolean(config.businessAccountId),
        verifyTokenSet: Boolean(config.verifyToken),
        appSecretSet: Boolean(config.appSecret)
      });
    }

    if (body.action === "order_status") {
      const { data: order } = await db
        .from("orders")
        .select("id,status,total,profiles(full_name,phone)")
        .eq("id", body.orderId)
        .maybeSingle();
      if (!order) return jsonResponse({ error: "Order not found." }, 404);
      const phone = order.profiles?.phone || "";
      if (!normalizeWhatsAppId(phone)) {
        return jsonResponse({ error: "Customer has no WhatsApp number on file." }, 422);
      }
      const { conversation, contact } = await resolveContactAndConversation(db, {
        to: phone,
        name: order.profiles?.full_name || ""
      });
      if (contact.opted_out) {
        return jsonResponse({ error: "Customer has opted out of WhatsApp updates." }, 422);
      }
      const shortId = String(order.id).slice(0, 8).toUpperCase();
      const firstName = String(order.profiles?.full_name || "there").split(" ")[0];
      // Template messages are required outside the 24-hour window and are
      // safe inside it too. Create `order_status_update` in Meta WhatsApp
      // Manager with body parameters {{1}} name, {{2}} order, {{3}} status.
      return await deliver(
        db,
        admin.id,
        conversation,
        contact,
        buildTemplateMessage(contact.wa_id, "order_status_update", "en_US", [
          firstName,
          shortId,
          order.status
        ]),
        `Order #${shortId} update: ${order.status}`,
        "template"
      );
    }

    const { conversation, contact } = await resolveContactAndConversation(db, body);
    if (contact.opted_out) {
      return jsonResponse({ error: "Customer has opted out of WhatsApp updates." }, 422);
    }

    if (body.templateName) {
      const params = Array.isArray(body.templateParams) ? body.templateParams : [];
      return await deliver(
        db,
        admin.id,
        conversation,
        contact,
        buildTemplateMessage(
          contact.wa_id,
          String(body.templateName),
          String(body.languageCode || "en_US"),
          params
        ),
        `[template: ${body.templateName}] ${params.join(" · ")}`,
        "template"
      );
    }

    const text = String(body.text || "").trim();
    if (!text) return jsonResponse({ error: "Message text is required." }, 400);
    if (!isCustomerServiceWindowOpen(contact.last_inbound_at)) {
      return jsonResponse({
        error: "The 24-hour WhatsApp customer service window is closed. Send an approved template message instead."
      }, 422);
    }
    return await deliver(
      db,
      admin.id,
      conversation,
      contact,
      buildTextMessage(contact.wa_id, text),
      text,
      "text"
    );
  } catch (error) {
    return jsonResponse(
      { error: error instanceof Error ? error.message : String(error) },
      400
    );
  }
});
