// Storefront WhatsApp entry point. Set WHATSAPP_BUSINESS_NUMBER to the
// WhatsApp Business number in international digits (for example
// "19495551234") once the number is connected in Meta WhatsApp Manager.
// While it is empty no button is shown, so customers are never sent to a
// number that is not yet answering through the inbox.
export const WHATSAPP_BUSINESS_NUMBER = "";

export function whatsappChatUrl(number, message) {
  const digits = String(number ?? "").replace(/\D/g, "");
  if (digits.length < 11 || digits.length > 15) return "";
  const text = encodeURIComponent(
    message || "Hello Texas Ranch Meat, I have a question about an order."
  );
  return `https://wa.me/${digits}?text=${text}`;
}

export function mountWhatsAppChatButton() {
  const url = whatsappChatUrl(WHATSAPP_BUSINESS_NUMBER);
  if (!url || document.getElementById("whatsappChatButton")) return;
  const link = document.createElement("a");
  link.id = "whatsappChatButton";
  link.className = "whatsapp-chat-button";
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener";
  link.setAttribute("aria-label", "Chat with Texas Ranch Meat on WhatsApp");
  link.innerHTML = "<span aria-hidden='true'>✆</span> WhatsApp us";
  document.body.appendChild(link);
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountWhatsAppChatButton);
  } else {
    mountWhatsAppChatButton();
  }
}
