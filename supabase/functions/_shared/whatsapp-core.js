// Shared WhatsApp logic used by the Supabase Edge Functions and the test
// suite. Pure functions only: no network, no secrets, no platform APIs.

export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_AUTOMATION_RULES = [
  {
    name: "Opt out",
    match_type: "exact",
    keywords: ["stop", "unsubscribe", "opt out"],
    reply: "You have been opted out of Texas Ranch Meat WhatsApp updates. Reply START to opt back in.",
    action: "opt_out",
    priority: 1,
    enabled: true
  },
  {
    name: "Opt in",
    match_type: "exact",
    keywords: ["start", "subscribe", "opt in"],
    reply: "Welcome back to Texas Ranch Meat on WhatsApp. Reply MENU for prices, ORDER to place an order, or AGENT to talk to our team.",
    action: "opt_in",
    priority: 2,
    enabled: true
  },
  {
    name: "Human handoff",
    match_type: "contains",
    keywords: ["agent", "human", "person", "call me", "representative"],
    reply: "Thanks, {{name}}. A member of the Texas Ranch Meat team will reply here shortly. For urgent help, call us at 949-295-4650.",
    action: "handoff",
    priority: 3,
    enabled: true
  },
  {
    name: "Menu and prices",
    match_type: "contains",
    keywords: ["menu", "price", "prices", "catalog", "catalogue", "cuts", "goat", "chicken"],
    reply: "Here is today's ranch collection with live prices and stock: https://texasranchmeat.com/#shop\nReply ORDER when you are ready, or AGENT if you want help choosing a cut.",
    action: "reply",
    priority: 10,
    enabled: true
  },
  {
    name: "Place an order",
    match_type: "contains",
    keywords: ["order", "buy", "purchase", "checkout", "basket"],
    reply: "You can place your Sunday delivery order here: https://texasranchmeat.com/#shop\nAdd your cuts to the basket, confirm your delivery address, and we will message you order updates on WhatsApp.",
    action: "reply",
    priority: 11,
    enabled: true
  },
  {
    name: "Delivery",
    match_type: "contains",
    keywords: ["delivery", "deliver", "shipping", "sunday", "area", "zip"],
    reply: "We deliver on Sundays across our Dallas-area service zone. Add your delivery address and ZIP code to your profile at https://texasranchmeat.com/profile/ before checkout so we can confirm your area.",
    action: "reply",
    priority: 12,
    enabled: true
  },
  {
    name: "Order status",
    match_type: "contains",
    keywords: ["status", "tracking", "track", "where is my"],
    reply: "You can see your latest order and its stage here: https://texasranchmeat.com/orders/\nIf anything looks wrong, reply AGENT and our team will check it for you.",
    action: "reply",
    priority: 13,
    enabled: true
  },
  {
    name: "Payment",
    match_type: "contains",
    keywords: ["pay", "payment", "zelle", "venmo", "cash", "card"],
    reply: "We accept Zelle, Venmo, card, and cash on Sunday. Choose your payment method at checkout; reply AGENT if you need help completing payment.",
    action: "reply",
    priority: 14,
    enabled: true
  },
  {
    name: "Welcome",
    match_type: "contains",
    keywords: ["hi", "hello", "hey", "namaste"],
    reply: "Hello {{name}}, welcome to Texas Ranch Meat. Reply MENU for today's cuts and prices, ORDER to place a Sunday delivery order, DELIVERY for delivery details, or AGENT to talk to our team.",
    action: "reply",
    priority: 20,
    enabled: true
  },
  {
    name: "Fallback",
    match_type: "fallback",
    keywords: [],
    reply: "Thanks for messaging Texas Ranch Meat. Reply MENU for prices, ORDER to place an order, DELIVERY for Sunday delivery details, or AGENT to talk to our team.",
    action: "reply",
    priority: 99,
    enabled: true
  }
];

export function normalizeWhatsAppId(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 10) return "1" + digits;
  if (digits.length >= 11 && digits.length <= 15) return digits;
  return "";
}

export function normalizeMessageText(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function messageBody(message) {
  const type = message?.type || "unknown";
  if (type === "text") return message.text?.body || "";
  if (type === "button") return message.button?.text || "";
  if (type === "interactive") {
    return message.interactive?.button_reply?.title ||
      message.interactive?.list_reply?.title || "";
  }
  if (type === "image" || type === "video" || type === "document") {
    return message[type]?.caption || `[${type}]`;
  }
  if (type === "location") {
    const loc = message.location || {};
    return loc.name || loc.address || "[location]";
  }
  return `[${type}]`;
}

export function extractWebhookEvents(payload) {
  const messages = [];
  const statuses = [];
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const metadata = value.metadata || {};
      const contacts = new Map(
        (Array.isArray(value.contacts) ? value.contacts : [])
          .map(contact => [normalizeWhatsAppId(contact?.wa_id), contact?.profile?.name || ""])
      );
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const waId = normalizeWhatsAppId(message?.from);
        if (!waId || !message?.id) continue;
        messages.push({
          waId,
          profileName: contacts.get(waId) || "",
          messageId: message.id,
          type: message.type || "unknown",
          body: messageBody(message),
          timestamp: Number(message.timestamp) * 1000 || Date.now(),
          phoneNumberId: metadata.phone_number_id || "",
          displayPhoneNumber: metadata.display_phone_number || "",
          raw: message
        });
      }
      for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
        if (!status?.id || !status?.status) continue;
        statuses.push({
          messageId: status.id,
          status: status.status,
          recipientId: normalizeWhatsAppId(status.recipient_id),
          timestamp: Number(status.timestamp) * 1000 || Date.now(),
          error: Array.isArray(status.errors) && status.errors.length
            ? (status.errors[0].message || status.errors[0].title || "WhatsApp delivery error")
            : null,
          raw: status
        });
      }
    }
  }
  return { messages, statuses };
}

function ruleMatches(rule, normalizedText) {
  const keywords = (Array.isArray(rule.keywords) ? rule.keywords : [])
    .map(normalizeMessageText)
    .filter(Boolean);
  if (rule.match_type === "fallback") return true;
  if (rule.match_type === "exact") return keywords.includes(normalizedText);
  if (rule.match_type === "starts_with") {
    return keywords.some(keyword => normalizedText.startsWith(keyword));
  }
  // Whole-word/phrase matching so "hi" does not fire inside "something"
  // and "pay" does not fire inside "payment plan" style false positives
  // beyond the intended keyword itself.
  const padded = ` ${normalizedText} `;
  return keywords.some(keyword => padded.includes(` ${keyword} `));
}

export function matchAutomationRule(text, rules) {
  const normalizedText = normalizeMessageText(text);
  const candidates = (Array.isArray(rules) ? rules : [])
    .filter(rule => rule && rule.enabled !== false)
    .slice()
    .sort((a, b) => (Number(a.priority) || 0) - (Number(b.priority) || 0));
  return candidates.find(rule => ruleMatches(rule, normalizedText)) || null;
}

export function renderAutomationReply(rule, context = {}) {
  const name = String(context.name || "there").trim() || "there";
  const order = String(context.order || "").trim();
  return String(rule?.reply || "")
    .replaceAll("{{name}}", name)
    .replaceAll("{{order}}", order);
}

export function isCustomerServiceWindowOpen(lastInboundAt, now = Date.now()) {
  const last = typeof lastInboundAt === "number"
    ? lastInboundAt
    : Date.parse(lastInboundAt || "");
  if (!Number.isFinite(last)) return false;
  const current = typeof now === "number" ? now : Date.parse(now || "");
  if (!Number.isFinite(current)) return false;
  return current - last >= 0 && current - last < WHATSAPP_WINDOW_MS;
}

export function buildTextMessage(to, body) {
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: normalizeWhatsAppId(to),
    type: "text",
    text: { preview_url: true, body: String(body ?? "").slice(0, 4096) }
  };
}

export function buildTemplateMessage(to, templateName, languageCode = "en_US", parameters = []) {
  const params = (Array.isArray(parameters) ? parameters : [])
    .map(value => ({ type: "text", text: String(value ?? "") }));
  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: normalizeWhatsAppId(to),
    type: "template",
    template: {
      name: String(templateName ?? ""),
      language: { code: languageCode || "en_US" },
      components: params.length
        ? [{ type: "body", parameters: params }]
        : []
    }
  };
}
