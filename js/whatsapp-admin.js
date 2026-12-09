// WhatsApp inbox + automation panel for the ranch admin dashboard.
// Mounted by both admin entry points (/admin/ and admin.html) after the
// signed-in user is confirmed as an administrator. All sending goes through
// the whatsapp-send Edge Function; no Meta credential reaches the browser.

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[c]));

const WINDOW_MS = 24 * 60 * 60 * 1000;

function windowOpen(contact) {
  const last = Date.parse(contact?.last_inbound_at || "");
  return Number.isFinite(last) && Date.now() - last < WINDOW_MS;
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export async function notifyWhatsAppOrderStatus(supabase, orderId) {
  try {
    const { data, error } = await supabase.functions.invoke("whatsapp-send", {
      body: { action: "order_status", orderId }
    });
    if (error) throw error;
    return data;
  } catch (error) {
    // Order management must never break because WhatsApp is not connected yet.
    console.warn("WhatsApp order notification not sent:", error?.message || error);
    return null;
  }
}

export async function initWhatsAppInbox(supabase, mount) {
  if (!mount || mount.dataset.whatsappMounted) return;
  mount.dataset.whatsappMounted = "true";

  const section = document.createElement("section");
  section.className = "card whatsapp-card";
  section.innerHTML = `
    <div class="admin-section-head">
      <div>
        <h2>WhatsApp inbox</h2>
        <p>Customer conversations, automated replies, and order updates from your WhatsApp Business number.</p>
      </div>
      <span id="waConnectionBadge" class="badge">Checking connection…</span>
    </div>
    <div id="waSetupNotice" class="catalog-notice" hidden></div>
    <div class="wa-layout">
      <div class="wa-conversations">
        <div class="wa-list-head">
          <strong>Conversations</strong>
          <button id="waRefresh" class="btn btn-secondary btn-sm" type="button">Refresh</button>
        </div>
        <div id="waConversationList" class="wa-conversation-list">Loading conversations…</div>
      </div>
      <div class="wa-thread-panel">
        <div id="waThreadHead" class="wa-thread-head">Select a conversation</div>
        <div id="waThread" class="wa-thread"></div>
        <form id="waReplyForm" class="wa-reply" hidden>
          <textarea id="waReplyText" rows="3" maxlength="4096"
            placeholder="Reply on WhatsApp…"></textarea>
          <div class="wa-reply-actions">
            <span id="waWindowNote" class="form-hint"></span>
            <button class="btn btn-sage btn-sm" type="submit">Send reply</button>
          </div>
        </form>
        <form id="waTemplateForm" class="wa-template" hidden>
          <label>Approved template
            <input id="waTemplateName" value="customer_follow_up" maxlength="80">
          </label>
          <label>Parameters (comma separated)
            <input id="waTemplateParams" placeholder="First name">
          </label>
          <button class="btn btn-secondary btn-sm" type="submit">Send template</button>
        </form>
        <p id="waMessage" role="status" class="form-hint"></p>
      </div>
    </div>
    <div class="wa-automation">
      <h3>Automation rules</h3>
      <p class="form-hint">Keyword replies run automatically inside the 24-hour customer service window. A conversation marked “needs human” pauses automation until you reopen it.</p>
      <div id="waRuleList" class="wa-rule-list">Loading rules…</div>
    </div>`;
  mount.appendChild(section);

  const $ = id => section.querySelector("#" + id);
  let conversations = [];
  let selectedId = null;

  const selected = () => conversations.find(c => c.id === selectedId) || null;

  function renderConversations() {
    const list = $("waConversationList");
    if (!conversations.length) {
      list.innerHTML = "<p class='form-hint'>No WhatsApp conversations yet. Customer messages will appear here once the Meta webhook is connected.</p>";
      return;
    }
    list.innerHTML = conversations.map(conversation => {
      const contact = conversation.whatsapp_contacts || {};
      const name = contact.profile_name || contact.phone_e164 || contact.wa_id || "Customer";
      return `<button type="button" class="wa-conversation${conversation.id === selectedId ? " active" : ""}" data-conversation="${esc(conversation.id)}">
        <span class="wa-conversation-top"><strong>${esc(name)}</strong>
        ${conversation.unread_count ? `<span class="wa-unread">${conversation.unread_count}</span>` : ""}</span>
        <span class="wa-preview">${esc(conversation.last_message_preview || "")}</span>
        <span class="wa-meta">${esc(contact.phone_e164 || "")} · ${esc(conversation.status.replace("_", " "))} · ${esc(formatTime(conversation.last_message_at))}${contact.opted_out ? " · opted out" : ""}</span>
      </button>`;
    }).join("");
    list.querySelectorAll("[data-conversation]").forEach(button => {
      button.onclick = () => selectConversation(button.dataset.conversation);
    });
  }

  async function renderThread() {
    const conversation = selected();
    const head = $("waThreadHead");
    const thread = $("waThread");
    if (!conversation) {
      head.textContent = "Select a conversation";
      thread.innerHTML = "";
      $("waReplyForm").hidden = true;
      $("waTemplateForm").hidden = true;
      return;
    }
    const contact = conversation.whatsapp_contacts || {};
    const open = windowOpen(contact);
    head.innerHTML = `<strong>${esc(contact.profile_name || contact.phone_e164 || "Customer")}</strong>
      <span>${esc(contact.phone_e164 || "")} · ${open ? "24-hour window open" : "24-hour window closed — template required"}${contact.opted_out ? " · opted out" : ""}</span>
      <span class="wa-thread-actions">
        <button type="button" class="btn btn-secondary btn-sm" id="waToggleAutomation">${conversation.automation_enabled ? "Pause automation" : "Resume automation"}</button>
        <button type="button" class="btn btn-secondary btn-sm" id="waToggleStatus">${conversation.status === "needs_human" ? "Reopen conversation" : "Mark needs human"}</button>
      </span>`;
    $("waToggleAutomation").onclick = () => updateConversation({
      automation_enabled: !conversation.automation_enabled
    });
    $("waToggleStatus").onclick = () => updateConversation({
      status: conversation.status === "needs_human" ? "open" : "needs_human"
    });
    $("waReplyForm").hidden = !open || Boolean(contact.opted_out);
    $("waTemplateForm").hidden = open || Boolean(contact.opted_out);
    $("waWindowNote").textContent = open
      ? "Free-form replies are allowed until 24 hours after the customer's last message."
      : "";

    const { data, error } = await supabase
      .from("whatsapp_messages")
      .select("id,direction,source,message_type,body,status,error,created_at")
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) {
      thread.innerHTML = `<p class="form-hint">Messages could not load: ${esc(error.message)}</p>`;
      return;
    }
    thread.innerHTML = (data || []).map(message => `
      <div class="wa-bubble ${message.direction}">
        <p>${esc(message.body).replaceAll("\n", "<br>")}</p>
        <small>${esc(message.source)} · ${esc(message.status)} · ${esc(formatTime(message.created_at))}${message.error ? " · " + esc(message.error) : ""}</small>
      </div>`).join("") || "<p class='form-hint'>No messages yet.</p>";
    thread.scrollTop = thread.scrollHeight;
  }

  async function updateConversation(changes) {
    const conversation = selected();
    if (!conversation) return;
    const { error } = await supabase
      .from("whatsapp_conversations")
      .update(changes)
      .eq("id", conversation.id);
    if (error) {
      $("waMessage").textContent = error.message;
      return;
    }
    await loadConversations(false);
  }

  async function selectConversation(id) {
    selectedId = id;
    renderConversations();
    await renderThread();
    const conversation = selected();
    if (conversation?.unread_count) {
      await supabase
        .from("whatsapp_conversations")
        .update({ unread_count: 0 })
        .eq("id", id);
      conversation.unread_count = 0;
      renderConversations();
    }
  }

  async function loadConversations(rerenderThread = true) {
    const { data, error } = await supabase
      .from("whatsapp_conversations")
      .select("*, whatsapp_contacts(*)")
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(100);
    if (error) {
      $("waConversationList").innerHTML =
        `<p class="form-hint">Inbox could not load: ${esc(error.message)}. Apply the WhatsApp migration in Supabase, then refresh.</p>`;
      return;
    }
    conversations = data || [];
    if (!selected() && conversations.length) selectedId = conversations[0].id;
    renderConversations();
    if (rerenderThread) await renderThread();
  }

  async function loadRules() {
    const { data, error } = await supabase
      .from("whatsapp_automation_rules")
      .select("id,name,match_type,keywords,reply,action,priority,enabled")
      .order("priority", { ascending: true });
    if (error) {
      $("waRuleList").innerHTML = `<p class="form-hint">Rules could not load: ${esc(error.message)}</p>`;
      return;
    }
    $("waRuleList").innerHTML = (data || []).map(rule => `
      <label class="wa-rule">
        <input type="checkbox" data-rule="${esc(rule.id)}" ${rule.enabled ? "checked" : ""}>
        <span><strong>${esc(rule.name)}</strong>
        <small>${esc(rule.match_type)}${rule.keywords?.length ? ": " + esc(rule.keywords.join(", ")) : ""} · ${esc(rule.action)}</small>
        <small>${esc(rule.reply)}</small></span>
      </label>`).join("");
    $("waRuleList").querySelectorAll("[data-rule]").forEach(checkbox => {
      checkbox.onchange = async () => {
        const { error: updateError } = await supabase
          .from("whatsapp_automation_rules")
          .update({ enabled: checkbox.checked })
          .eq("id", checkbox.dataset.rule);
        if (updateError) $("waMessage").textContent = updateError.message;
      };
    });
  }

  async function loadConnectionStatus() {
    const badge = $("waConnectionBadge");
    const notice = $("waSetupNotice");
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-send", {
        body: { action: "status" }
      });
      if (error) throw error;
      if (data?.configured) {
        badge.textContent = "WhatsApp connected";
        badge.classList.add("open");
        notice.hidden = true;
      } else {
        badge.textContent = "WhatsApp not connected yet";
        badge.classList.add("closed");
        notice.hidden = false;
        notice.textContent = "The inbox and automation are built. To go live, deploy the Edge Functions, set the WhatsApp secrets in Supabase, and point Meta's webhook at the whatsapp-webhook function. See WHATSAPP.md in the repository.";
      }
    } catch {
      badge.textContent = "WhatsApp setup pending";
      badge.classList.add("closed");
      notice.hidden = false;
      notice.textContent = "The WhatsApp Edge Functions are not deployed yet. Follow WHATSAPP.md in the repository to apply the migration, deploy the functions, set secrets, and connect Meta's webhook.";
    }
  }

  $("waRefresh").onclick = () => loadConversations();
  $("waReplyForm").addEventListener("submit", async event => {
    event.preventDefault();
    const conversation = selected();
    const text = $("waReplyText").value.trim();
    if (!conversation || !text) return;
    $("waMessage").textContent = "Sending…";
    const { error } = await supabase.functions.invoke("whatsapp-send", {
      body: { conversationId: conversation.id, text }
    });
    if (error) {
      $("waMessage").textContent = "Reply could not be sent. Check the WhatsApp connection and 24-hour window.";
      return;
    }
    $("waReplyText").value = "";
    $("waMessage").textContent = "Reply sent.";
    await loadConversations();
  });
  $("waTemplateForm").addEventListener("submit", async event => {
    event.preventDefault();
    const conversation = selected();
    if (!conversation) return;
    const params = $("waTemplateParams").value
      .split(",").map(value => value.trim()).filter(Boolean);
    $("waMessage").textContent = "Sending template…";
    const { error } = await supabase.functions.invoke("whatsapp-send", {
      body: {
        conversationId: conversation.id,
        templateName: $("waTemplateName").value.trim(),
        templateParams: params
      }
    });
    $("waMessage").textContent = error
      ? "Template could not be sent. Confirm the template is approved in Meta WhatsApp Manager."
      : "Template sent.";
    if (!error) await loadConversations();
  });

  await Promise.all([loadConnectionStatus(), loadConversations(), loadRules()]);

  // Live updates when the webhook stores a new message; polling is the
  // fallback if realtime is unavailable on the project.
  try {
    supabase
      .channel("trm-whatsapp-inbox")
      .on("postgres_changes",
        { event: "*", schema: "public", table: "whatsapp_messages" },
        () => loadConversations())
      .on("postgres_changes",
        { event: "*", schema: "public", table: "whatsapp_conversations" },
        () => loadConversations())
      .subscribe();
  } catch (error) {
    console.warn("WhatsApp realtime unavailable:", error);
  }
  setInterval(() => loadConversations(), 30000);
}
