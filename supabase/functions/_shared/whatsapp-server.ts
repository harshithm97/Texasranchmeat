// Server-side helpers for the WhatsApp Edge Functions. Secrets are read from
// Supabase Edge Function secrets only; nothing here is shipped to the browser.
import { createClient } from "npm:@supabase/supabase-js@2";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

export function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Supabase service credentials are not configured.");
  return createClient(url, key, { auth: { persistSession: false } });
}

export function whatsappConfig() {
  return {
    accessToken: Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "",
    phoneNumberId: Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "",
    businessAccountId: Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID") || "",
    verifyToken: Deno.env.get("WHATSAPP_VERIFY_TOKEN") || "",
    appSecret: Deno.env.get("WHATSAPP_APP_SECRET") || "",
    graphVersion: Deno.env.get("WHATSAPP_GRAPH_VERSION") || "v23.0"
  };
}

export function isWhatsAppConfigured(): boolean {
  const config = whatsappConfig();
  return Boolean(config.accessToken && config.phoneNumberId);
}

export async function sendWhatsAppPayload(payload: Record<string, unknown>) {
  const config = whatsappConfig();
  if (!config.accessToken || !config.phoneNumberId) {
    throw new Error(
      "WhatsApp is not connected yet. Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in Supabase Edge Function secrets."
    );
  }
  const response = await fetch(
    `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${config.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result?.error?.message || `WhatsApp API error (${response.status})`;
    throw new Error(message);
  }
  return result as { messages?: Array<{ id: string }> };
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Meta signs every webhook POST with X-Hub-Signature-256: an HMAC-SHA256 of
// the raw body keyed with the Meta app secret.
export async function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string
): Promise<boolean> {
  if (!signatureHeader || !appSecret) return false;
  const expected = signatureHeader.replace(/^sha256=/, "");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody)
  );
  const actual = [...new Uint8Array(digest)]
    .map(byte => byte.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqual(actual, expected.toLowerCase());
}
