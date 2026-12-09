import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AUTOMATION_RULES,
  buildTemplateMessage,
  buildTextMessage,
  extractWebhookEvents,
  isCustomerServiceWindowOpen,
  matchAutomationRule,
  normalizeMessageText,
  normalizeWhatsAppId,
  renderAutomationReply
} from "../supabase/functions/_shared/whatsapp-core.js";
import { whatsappChatUrl } from "../js/whatsapp-chat.js";

test("normalizeWhatsAppId accepts US and international numbers", () => {
  assert.equal(normalizeWhatsAppId("949-295-4650"), "19492954650");
  assert.equal(normalizeWhatsAppId("+1 (949) 295-4650"), "19492954650");
  assert.equal(normalizeWhatsAppId("919876543210"), "919876543210");
  assert.equal(normalizeWhatsAppId("12345"), "");
  assert.equal(normalizeWhatsAppId(null), "");
  assert.equal(normalizeWhatsAppId("1234567890123456"), "");
});

test("normalizeMessageText lowercases and strips punctuation", () => {
  assert.equal(normalizeMessageText("  MENU, please!! "), "menu please");
  assert.equal(normalizeMessageText(null), "");
});

test("extractWebhookEvents parses messages, media, interactive replies and statuses", () => {
  const payload = {
    entry: [{
      changes: [{
        value: {
          metadata: { phone_number_id: "123", display_phone_number: "19495551234" },
          contacts: [{ wa_id: "19492954650", profile: { name: "Harshith" } }],
          messages: [
            { id: "wamid.1", from: "19492954650", timestamp: "1765000000", type: "text", text: { body: "Menu please" } },
            { id: "wamid.2", from: "19492954650", timestamp: "1765000060", type: "image", image: { caption: "This cut" } },
            { id: "wamid.3", from: "19492954650", timestamp: "bad", type: "interactive", interactive: { button_reply: { title: "Order" } } },
            { id: "wamid.4", from: "19492954650", type: "location", location: { name: "Dallas" } },
            { id: "wamid.5", from: "19492954650", type: "sticker", sticker: {} },
            { from: "19492954650", type: "text", text: { body: "missing id" } },
            { id: "wamid.6", from: "123", type: "text", text: { body: "bad sender" } }
          ],
          statuses: [
            { id: "wamid.0", status: "delivered", recipient_id: "19492954650", timestamp: "1765000100" },
            { id: "wamid.9", status: "failed", recipient_id: "19492954650", errors: [{ message: "Outside window" }] },
            { status: "sent" }
          ]
        }
      }]
    }]
  };
  const { messages, statuses } = extractWebhookEvents(payload);
  assert.equal(messages.length, 5);
  assert.equal(messages[0].body, "Menu please");
  assert.equal(messages[0].profileName, "Harshith");
  assert.equal(messages[0].phoneNumberId, "123");
  assert.equal(messages[0].timestamp, 1765000000000);
  assert.equal(messages[1].body, "This cut");
  assert.equal(messages[2].body, "Order");
  assert.equal(messages[3].body, "Dallas");
  assert.equal(messages[4].body, "[sticker]");
  assert.equal(statuses.length, 2);
  assert.equal(statuses[0].error, null);
  assert.equal(statuses[1].error, "Outside window");
});

test("extractWebhookEvents handles empty and malformed payloads", () => {
  assert.deepEqual(extractWebhookEvents(null), { messages: [], statuses: [] });
  assert.deepEqual(extractWebhookEvents({ entry: [{}] }), { messages: [], statuses: [] });
  const { messages } = extractWebhookEvents({
    entry: [{ changes: [{ value: { messages: [{ id: "wamid.x", from: "19492954650", type: "button", button: { text: "Yes" } }] } }] }]
  });
  assert.equal(messages[0].body, "Yes");
  assert.equal(messages[0].profileName, "");
});

test("automation matches menu, order, handoff, opt-out and fallback rules", () => {
  assert.equal(matchAutomationRule("Show me the menu", DEFAULT_AUTOMATION_RULES).name, "Menu and prices");
  assert.equal(matchAutomationRule("I want to order", DEFAULT_AUTOMATION_RULES).name, "Place an order");
  assert.equal(matchAutomationRule("talk to an agent", DEFAULT_AUTOMATION_RULES).action, "handoff");
  assert.equal(matchAutomationRule("STOP", DEFAULT_AUTOMATION_RULES).action, "opt_out");
  assert.equal(matchAutomationRule("start", DEFAULT_AUTOMATION_RULES).action, "opt_in");
  assert.equal(matchAutomationRule("hello", DEFAULT_AUTOMATION_RULES).name, "Welcome");
  assert.equal(matchAutomationRule("something unrelated entirely", DEFAULT_AUTOMATION_RULES).name, "Fallback");
});

test("automation respects priority, disabled rules and match types", () => {
  const rules = [
    { name: "later", match_type: "contains", keywords: ["order"], reply: "b", priority: 5, enabled: true },
    { name: "first", match_type: "starts_with", keywords: ["order"], reply: "a", priority: 1, enabled: true },
    { name: "off", match_type: "exact", keywords: ["order now"], reply: "c", priority: 0, enabled: false }
  ];
  assert.equal(matchAutomationRule("order now", rules).name, "first");
  assert.equal(matchAutomationRule("please order", rules).name, "later");
  assert.equal(matchAutomationRule("nothing", rules), null);
  assert.equal(matchAutomationRule("nothing", null), null);
});

test("renderAutomationReply fills name and order placeholders", () => {
  assert.equal(
    renderAutomationReply({ reply: "Hi {{name}}, order {{order}}" }, { name: "Harshith", order: "ABC123" }),
    "Hi Harshith, order ABC123"
  );
  assert.equal(renderAutomationReply({ reply: "Hi {{name}}" }), "Hi there");
  assert.equal(renderAutomationReply(null), "");
});

test("customer service window opens for 24 hours after last inbound message", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  assert.equal(isCustomerServiceWindowOpen("2026-12-09T11:00:00Z", now), true);
  assert.equal(isCustomerServiceWindowOpen("2026-12-08T11:59:59Z", now), false);
  assert.equal(isCustomerServiceWindowOpen(now - 1000, now), true);
  assert.equal(isCustomerServiceWindowOpen(null, now), false);
  assert.equal(isCustomerServiceWindowOpen("2026-12-09T11:00:00Z", "bad"), false);
});

test("buildTextMessage and buildTemplateMessage produce Cloud API payloads", () => {
  assert.deepEqual(buildTextMessage("949-295-4650", "Hello"), {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: "19492954650",
    type: "text",
    text: { preview_url: true, body: "Hello" }
  });
  const template = buildTemplateMessage("+19492954650", "order_status_update", "en_US", ["Harshith", "ABC123", "Packaged"]);
  assert.equal(template.template.name, "order_status_update");
  assert.deepEqual(template.template.components[0].parameters.map(p => p.text), ["Harshith", "ABC123", "Packaged"]);
  assert.deepEqual(buildTemplateMessage("19492954650", "hello_world").template.components, []);
});

test("whatsappChatUrl only builds links for valid business numbers", () => {
  assert.equal(whatsappChatUrl(""), "");
  assert.equal(whatsappChatUrl("12345"), "");
  assert.equal(
    whatsappChatUrl("+1 949 555 1234", "Hi there"),
    "https://wa.me/19495551234?text=Hi%20there"
  );
});
