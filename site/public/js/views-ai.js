// Wire Desk 3.0 — AI Intelligence views: Assistant, Hermes, Agents, Learning.
(() => {
  "use strict";
  const WD = window.WD;
  const { $, $$, esc, fmt, time, ago, icon, api, toast, state, badge, md } = WD;

  WD.download = function (filename, text, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  /* ================= AI ASSISTANT ================= */
  const ai = (WD.aiState = { conv: null, convs: [], msgs: [], status: null, models: [], usage: null, sending: false, abort: null, attachments: [], search: "", streamLive: false, personality: "default", customPrompt: "", modelSearch: "", memoryNotes: [], researchMode: false });

  function modelChoices() {
    let list = (ai.models && ai.models.length) ? ai.models : [];
    const q = (ai.modelSearch || "").trim().toLowerCase();
    if (q) list = list.filter((m) => (m.label || "").toLowerCase().includes(q) || (m.provider || "").toLowerCase().includes(q) || (m.id || "").toLowerCase().includes(q));
    return list;
  }
  function chosenModel() {
    const list = modelChoices();
    if (!list.length) return { provider: "", model: "", label: "", value: "" };
    const saved = state.prefs.model || "";
    const picked = list.find((m) => `${m.provider}::${m.id}` === saved);
    if (picked) return { provider: picked.provider, model: picked.id, label: picked.label, value: saved };
    const def = list.find((m) => m.default) || list[0];
    return { provider: def.provider, model: def.id, label: def.label, value: `${def.provider}::${def.id}` };
  }

  async function savePersonality() {
    if (state.user) {
      await api("/api/v1/user/settings", { method: "POST", body: { ai_personality: ai.personality, ai_custom_prompt: ai.customPrompt } });
    } else {
      try { localStorage.setItem("wd_personality", ai.personality); localStorage.setItem("wd_custom_prompt", ai.customPrompt); } catch (e) {}
    }
  }

  function updateConvEntry(conv, count) {
    const entry = { id: conv.id, title: conv.title, updated_at: conv.updated_at, message_count: count };
    const idx = ai.convs.findIndex((x) => x.id === conv.id);
    if (idx >= 0) ai.convs[idx] = Object.assign({}, ai.convs[idx], entry); else ai.convs.unshift(entry);
    ai.convs.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  WD.renderers.assistant = async function (param) {
    if (!state.user && !state.isGuest) { if (!WD.needAuth()) return; }
    WD.loading("Loading assistant…");
    const [st, convs, models] = await Promise.all([api("/api/v1/ai/status"), api("/api/v1/ai/conversations"), api("/api/v1/models")]);
    if (!state.user && !state.isGuest) return;
    ai.status = (st.ok && st.data) || { mode: "offline", provider: "built-in", model: "wire-desk-local-brain" };
    ai.usage = (st.ok && st.data && st.data.usage) || ai.usage || null;
    if (models.ok && models.data) {
      ai.models = models.data.models || [];
      ai.status.mode = models.data.mode || ai.status.mode;
      ai.status.provider = models.data.provider || ai.status.provider;
      ai.status.model = models.data.model || ai.status.model;
    } else {
      ai.models = ai.status.models || [];
    }
    ai.convs = (convs.ok && convs.data && convs.data.conversations) || [];
    if (state.user) {
      const [mr, us] = await Promise.all([
        state.isGuest ? Promise.resolve({ok:false}) : api("/api/v1/user/memory"),
        api("/api/v1/user/settings")
      ]);
      if (!state.isGuest && mr && mr.ok && mr.data && mr.data.notes) ai.memoryNotes = mr.data.notes;
      if (us && us.ok && us.data && us.data.settings) {
        ai.personality = us.data.settings.ai_personality || ai.personality || "default";
        ai.customPrompt = us.data.settings.ai_custom_prompt || "";
      }
    } else {
      try {
        ai.personality = localStorage.getItem("wd_personality") || "default";
        ai.customPrompt = localStorage.getItem("wd_custom_prompt") || "";
      } catch (e) {}
    }
    if (state.isGuest) {
      const gu = await api("/api/v1/guest/usage");
      ai.guestUsage = (gu.ok && gu.data) || { count: 0, limit: 10, remaining: 10 };
    }
    if (param) {
      if (!ai.conv || ai.conv.id !== param) {
        const r = await api("/api/v1/ai/conversations/" + encodeURIComponent(param));
        if (r.ok) { ai.conv = r.data.conversation; ai.msgs = r.data.messages || []; }
        else { toast(r.error.message || "Chat not found", "err"); }
      }
    } else if (!ai.conv && ai.convs.length && !ai.msgs.length) {
      const r = await api("/api/v1/ai/conversations/" + encodeURIComponent(ai.convs[0].id));
      if (!state.user && !state.isGuest) return;
      if (r.ok) { ai.conv = r.data.conversation; ai.msgs = r.data.messages || []; }
    }
    paintAssistant();
  };

  function chatListHtml() {
    const q = ai.search.trim().toLowerCase();
    const list = ai.convs.filter((c) => !q || String(c.title || "").toLowerCase().includes(q));
    return list.map((cv) => `<div class="chat-item ${ai.conv && cv.id === ai.conv.id ? "active" : ""}" data-conv="${esc(cv.id)}" role="button" tabindex="0"><span class="title">${cv.pinned ? "📌 " : ""}${esc(cv.title || "Chat")}</span><button class="x" data-pinconv="${esc(cv.id)}" title="Pin chat" aria-label="Pin chat" style="margin-right:4px">${cv.pinned ? "📌" : "📍"}</button><button class="x" data-delconv="${esc(cv.id)}" title="Delete chat" aria-label="Delete chat">×</button></div>`).join("") || `<div class="muted" style="font-size:12px;padding:6px">${q ? "No matching chats." : "No chats yet."}</div>`;
  }

  function msgHtml(mm, index, total) {
    const isUser = mm.role === "user";
    const meta = mm.meta || {};
    const tools = (meta.tools || []).map((t) => `<span class="badge ${t.ok === false ? "bad" : "accent"}">${esc(t.name)}</span>`).join(" ");
    const learned = (meta.learned || []).length ? `<span class="badge ok">learned ${(meta.learned || []).length}</span>` : "";
    const modeTag = !isUser && meta.mode === "offline" ? `<span class="badge">built-in</span>` : (!isUser && meta.model ? `<span>${esc(meta.model)}</span>` : "");
    const keyBadge = !isUser && meta.keySource ? `<span class="badge">${meta.keySource === "user" ? "using your key" : "using site key"}</span>` : "";
    const brainBadge = !isUser && meta.brainNotesUsed ? `<span class="badge">${esc(meta.brainNotesUsed)} brain notes</span>` : "";
    const fb = !isUser && mm.id && !String(mm.id).startsWith("local-") ? `<button data-fb="1" data-mid="${esc(mm.id)}" class="${meta.feedback === "helpful" ? "on" : ""}">Helpful</button><button data-fb="0" data-mid="${esc(mm.id)}" class="${meta.feedback === "not_helpful" ? "on" : ""}">Not helpful</button>` : "";
    const actions = `<button data-copy-msg="${index}" title="Copy message">Copy</button>${isUser ? `<button data-edit-msg="${index}" title="Edit and resend">Edit</button>` : `<button data-speak="${index}" title="Read aloud">Speak</button>`}${!isUser && index === total - 1 ? `<button data-retry="1" title="Send the last question again">Regenerate</button>` : ""}`;
    return `<div class="msg ${isUser ? "user" : "assistant"}">
      <div class="who">${isUser ? "You" : `<span class="ava">W</span> Hermes`}</div>
      <div class="bubble">${md(mm.content)}</div>
      <div class="meta">${!isUser ? modeTag : ""}${!isUser ? keyBadge : ""}${!isUser ? brainBadge : ""}${!isUser ? tools : ""}${!isUser ? learned : ""}${actions}${fb}</div>
    </div>`;
  }

  function attachBarHtml() {
    return ai.attachments.map((a, i) => `<span class="attach-chip">${esc(a.name)} <button type="button" data-rmatt="${i}" aria-label="Remove attachment">×</button></span>`).join("");
  }

  function paintChatList() {
    const el = $("#aiChatList");
    if (el) el.innerHTML = chatListHtml();
  }

  function paintAssistant() {
    const c = $("#content");
    if (!c || state.view !== "assistant" || (!state.user && !state.isGuest)) return;
    const st = ai.status || {};
    const live = st.mode === "live" || st.mode === "engine";
    const chosen = chosenModel();
    const usage = ai.usage || { limit: st.chat_limit || 100, used: 0, remaining: st.chat_limit || 100, resets_at: "" };
    const outOfChats = usage.remaining <= 0;
    const chips = ["What can you do?", "Scan example.com", "Show my tickets", "What have you learned?", "Remember that I like short answers"];
    const msgsHtml = ai.msgs.length
      ? ai.msgs.map((mm, i) => msgHtml(mm, i, ai.msgs.length)).join("")
      : `<div class="msg assistant"><div class="who"><span class="ava">W</span> Hermes</div><div class="bubble"><strong>Hi${state.user && state.user.name ? " " + esc(String(state.user.name).split(" ")[0]) : ""}.</strong> I am Hermes, your Wire Desk AI. I can talk with you about work, code, security and everyday questions, and I can act on the site: review code, run Hermes, scan a public domain, open tickets, keep memory and lessons.<br><br>Try one of these:</div></div><div class="chips">${chips.map((ch) => `<button data-chip="${esc(ch)}">${esc(ch)}</button>`).join("")}</div>`;
    const modelOptions = modelChoices().map((m) => `<option value="${esc(m.provider + "::" + m.id)}" ${m.provider + "::" + m.id === chosen.value ? "selected" : ""}>${esc(m.label)} · ${esc(m.provider)}</option>`).join("");
    c.innerHTML = `${WD.pageHead("assistant")}
      <div class="chat-wrap">
        <div class="chat-side">
          <div class="panel" style="padding:12px">
            <button class="btn sm" id="newChatBtn" style="width:100%;margin-bottom:10px">${icon("plus", 14)} New chat</button>
            <input id="aiChatSearch" class="chat-search" placeholder="Search chats…" value="${esc(ai.search)}" aria-label="Search chats">
            <div class="chat-list" id="aiChatList" style="margin-top:8px">${chatListHtml()}</div>
          </div>
          <div class="panel chat-side-extra" style="padding:12px">
            <h3 style="margin-bottom:8px">Intelligence layers</h3>
            <div class="row">${["policy", "memory", "tools", "model", "learning"].map((l) => `<span class="badge ${live ? "ok" : ""}">${l}</span>`).join("")}</div>
            <p class="hint" style="margin:8px 0 0">${live ? "A live model is connected. It chats freely, calls site tools and learns from each chat." : "Built-in mode is on. It answers, runs site tools and learns. Add a model key in Sites → Secrets for full open chat."}</p>
            <div style="margin-top:10px">
              <h4 style="margin:0 0 6px;font-size:12px">Memory notes</h4>
              <div id="aiMemoryList" class="muted" style="font-size:12px;max-height:120px;overflow:auto">${(ai.memoryNotes || []).map((n) => `<div style="display:flex;justify-content:space-between;gap:4px;margin-bottom:4px"><span>${esc(n.note)}</span><button class="x" data-delmem="${esc(n.id)}" title="Delete">x</button></div>`).join("") || "No notes yet."}</div>
            </div>
          </div>
        </div>
        ${state.isGuest ? `<div class="notice" style="margin-bottom:8px"><strong>Guest mode.</strong> ${esc((ai.guestUsage && ai.guestUsage.remaining) || 0)} of 10 free messages left. <a href="/auth/freebuff/signin?returnTo=/">Create an account</a> to keep going.</div>` : ""}
        <div class="panel chat-panel">
          <div class="chat-head">
            <div>
              <h3>${ai.conv ? esc(ai.conv.title || "Chat") : "New conversation"}</h3>
              <p class="hint" style="margin:2px 0 0">${live ? `Live · ${esc(st.provider)}` : "Built-in assistant"} · streaming on</p>
            </div>
            <div class="row" style="flex-wrap:wrap;gap:6px">
              <input id="aiModelSearch" class="input" placeholder="Search models…" value="${esc(ai.modelSearch || "")}" style="max-width:140px">
              <select id="aiModelSel" aria-label="Model" style="width:auto;max-width:220px">${modelOptions}</select>
              <select id="aiPromptLib" aria-label="Prompt library" style="width:auto;max-width:180px">
                <option value="">Prompt library…</option>
                <option value="Write a professional email about: ">Email</option>
                <option value="Explain this code in simple terms: ">Explain code</option>
                <option value="Summarize the following: ">Summarize</option>
                <option value="Translate to Bangla: ">Translate</option>
                <option value="Plan a trip to ">Plan trip</option>
                <option value="Debug this error: ">Debug error</option>
              </select>
              <select id="aiPersonalitySel" aria-label="Personality" style="width:auto;max-width:160px">
                <option value="default"${ai.personality === "default" ? " selected" : ""}>Default</option>
                <option value="friendly"${ai.personality === "friendly" ? " selected" : ""}>Friendly</option>
                <option value="professional"${ai.personality === "professional" ? " selected" : ""}>Professional</option>
                <option value="concise"${ai.personality === "concise" ? " selected" : ""}>Straight to the point</option>
                <option value="mentor"${ai.personality === "mentor" ? " selected" : ""}>Mentor</option>
                <option value="custom"${ai.personality === "custom" ? " selected" : ""}>Custom</option>
              </select>
              <input id="aiCustomPrompt" class="input" placeholder="Your style words (e.g. talk like a pirate)" value="${esc(ai.customPrompt || "")}" style="max-width:220px;${ai.personality === "custom" ? "" : "display:none"}">
              <span class="badge ${live ? "ok" : "warn"}">${live ? "live model" : "built-in mode"}</span>
              <span class="badge ${outOfChats ? "bad" : usage.remaining <= 10 ? "warn" : ""}" title="Daily chat limit. Resets at 00:00 UTC.">${esc(usage.used)} / ${esc(usage.limit)} today</span>
              ${ai.conv ? `<button class="btn ghost sm" id="aiRenameBtn" title="Rename chat">${icon("edit", 13)} Rename</button>` : ""}
              <button class="btn ghost sm" id="aiExportBtn" title="Export this chat as Markdown">${icon("download", 13)} Export</button>
            </div>
          </div>
          <div class="msgs" id="msgs">${msgsHtml}</div>
          <div class="chat-form-wrap">
            ${outOfChats ? `<div class="notice warn" style="margin-bottom:8px"><strong>Daily chat limit reached.</strong> You used ${esc(usage.used)} of ${esc(usage.limit)} messages today. The limit resets at 00:00 UTC.</div>` : ""}
            <div class="attachments" id="aiAttachBar">${attachBarHtml()}</div>
            <form class="chat-form" id="chatForm">
              <input type="file" id="aiFiles" multiple class="hidden" aria-hidden="true">
              <button class="icon-btn" type="button" id="aiAttachBtn" title="Attach text or image files" aria-label="Attach files">${icon("paperclip", 16)}</button>
              <button class="icon-btn" type="button" id="aiMicBtn" title="Voice input" aria-label="Voice input" style="display:none">${icon("mic", 16)}</button>
              <textarea id="chatInput" rows="1" placeholder="Message Hermes… (Enter sends, Shift+Enter makes a new line)" aria-label="Message Hermes"></textarea>
              <button class="icon-btn" type="button" id="aiResearchToggle" title="Research mode" aria-label="Toggle research mode" style="${ai.researchMode ? "background:var(--surface-2);color:var(--text)" : ""}">${icon("search", 16)}</button>
              <button class="btn send" type="submit" id="chatSend" title="Send" aria-label="Send" ${outOfChats ? "disabled" : ""}>${icon("send", 15)}</button>
            </form>
          </div>
        </div>
      </div>`;

    const msgsEl = $("#msgs");
    if (msgsEl && ai.msgs.length) msgsEl.scrollTop = msgsEl.scrollHeight;
    const input = $("#chatInput");
    if (outOfChats) { input.disabled = true; input.placeholder = "Daily chat limit reached. It resets at 00:00 UTC."; }
    input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(180, input.scrollHeight) + "px"; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!ai.sending) sendAi(); } });
    $("#chatForm").addEventListener("submit", (e) => {
      e.preventDefault();
      if (ai.sending) { if (ai.abort) ai.abort.abort(); return; }
      sendAi();
    });
    const rt = $("#aiResearchToggle");
    if (rt) rt.addEventListener("click", () => { ai.researchMode = !ai.researchMode; paintAssistant(); });
    $("#newChatBtn").addEventListener("click", () => {
      if (ai.sending) return;
      ai.conv = null; ai.msgs = []; ai.attachments = [];
      if (param0()) history.replaceState(null, "", "#/assistant");
      paintAssistant(); setTimeout(() => $("#chatInput") && $("#chatInput").focus(), 20);
    });
    $("#aiModelSel").addEventListener("change", (e) => {
      WD.savePrefs({ model: e.target.value });
      const m = chosenModel();
      toast("Model set to " + m.label, "info");
    });
    const persSel = $("#aiPersonalitySel");
    if (persSel) persSel.addEventListener("change", async (e) => {
      ai.personality = e.target.value;
      const custom = $("#aiCustomPrompt");
      if (custom) custom.style.display = ai.personality === "custom" ? "" : "none";
      await savePersonality();
    });
    const customIn = $("#aiCustomPrompt");
    if (customIn) customIn.addEventListener("change", async () => { ai.customPrompt = customIn.value; await savePersonality(); });
    const renameBtn = $("#aiRenameBtn");
    if (renameBtn) renameBtn.addEventListener("click", async () => {
      if (!ai.conv) return;
      const t = prompt("New chat title:", ai.conv.title || "");
      if (!t || !t.trim()) return;
      const r = await api("/api/v1/ai/conversations/" + encodeURIComponent(ai.conv.id), { method: "PATCH", body: { title: t.trim() } });
      if (!r.ok) return toast((r.error && r.error.message) || "Rename failed", "err");
      ai.conv.title = (r.data && r.data.conversation && r.data.conversation.title) || t.trim();
      paintAssistant();
      toast("Renamed", "ok");
    });
    $("#aiExportBtn").addEventListener("click", exportChat);
    $("#aiChatSearch").addEventListener("input", (e) => { ai.search = e.target.value; paintChatList(); });
    const ms = $("#aiModelSearch");
    if (ms) ms.addEventListener("input", (e) => { ai.modelSearch = e.target.value; paintAssistant(); });
    const pl = $("#aiPromptLib");
    if (pl) pl.addEventListener("change", (e) => {
      const v = e.target.value; if (!v) return;
      const inp = $("#chatInput"); if (inp) { inp.value = v; inp.focus(); }
      e.target.value = "";
    });
    $("#aiChatList").addEventListener("click", async (e) => {
      const pin = e.target.closest("[data-pinconv]");
      if (pin) {
        e.stopPropagation();
        const cv = ai.convs.find((x) => x.id === pin.dataset.pinconv);
        const r = await api("/api/v1/ai/conversations/" + encodeURIComponent(pin.dataset.pinconv), { method: "PATCH", body: { pinned: !(cv && cv.pinned) } });
        if (!r.ok) return toast(r.error.message, "err");
        if (cv) cv.pinned = !(cv.pinned);
        paintChatList();
        return;
      }
      const del = e.target.closest("[data-delconv]");
      if (del) {
        e.stopPropagation();
        const r = await api("/api/v1/ai/conversations/" + encodeURIComponent(del.dataset.delconv), { method: "DELETE" });
        if (!r.ok) return toast(r.error.message, "err");
        if (ai.conv && ai.conv.id === del.dataset.delconv) { ai.conv = null; ai.msgs = []; }
        ai.convs = ai.convs.filter((x) => x.id !== del.dataset.delconv);
        toast("Chat deleted"); paintAssistant();
        return;
      }
      const item = e.target.closest("[data-conv]");
      if (!item || ai.sending) return;
      const r = await api("/api/v1/ai/conversations/" + encodeURIComponent(item.dataset.conv));
      if (!r.ok) return toast(r.error.message, "err");
      ai.conv = r.data.conversation; ai.msgs = r.data.messages || [];
      paintAssistant();
    });
    // memory delete
    const ml = $("#aiMemoryList");
    if (ml) ml.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-delmem]"); if (!b) return;
      const r = await api("/api/v1/user/memory/" + encodeURIComponent(b.dataset.delmem), { method: "DELETE" });
      if (r.ok) { ai.memoryNotes = (ai.memoryNotes || []).filter((n) => n.id !== b.dataset.delmem); paintAssistant(); }
    });
    msgsEl.addEventListener("click", async (e) => {
      const copyCode = e.target.closest("[data-copy-code]");
      if (copyCode) {
        const code = copyCode.parentElement.querySelector("pre code");
        if (code) { const ok = await WD.copyText(code.textContent); copyCode.textContent = ok ? "Copied" : "Copy failed"; setTimeout(() => { copyCode.textContent = "Copy"; }, 1400); }
        return;
      }
      const copyMsg = e.target.closest("[data-copy-msg]");
      if (copyMsg) {
        const m = ai.msgs[Number(copyMsg.dataset.copyMsg)];
        if (m) { const ok = await WD.copyText(m.content); toast(ok ? "Message copied" : "Copy failed", ok ? "ok" : "err"); }
        return;
      }
      const speak = e.target.closest("[data-speak]");
      if (speak) {
        const m = ai.msgs[Number(speak.dataset.speak)];
        if (m && window.speechSynthesis) {
          const u = new SpeechSynthesisUtterance(String(m.content).replace(/<[^>]+>/g, ""));
          window.speechSynthesis.speak(u);
        }
        return;
      }
      const editMsg = e.target.closest("[data-edit-msg]");
      if (editMsg) {
        const idx = Number(editMsg.dataset.editMsg);
        const m = ai.msgs[idx];
        if (m && m.role === "user") {
          const inp = $("#chatInput");
          if (inp) { inp.value = m.content; inp.focus(); }
          // remove this and subsequent messages locally
          ai.msgs = ai.msgs.slice(0, idx);
          paintAssistant();
        }
        return;
      }
      const retry = e.target.closest("[data-retry]");
      if (retry) {
        if (ai.sending) return;
        const lastUser = [...ai.msgs].reverse().find((m) => m.role === "user");
        if (lastUser) sendAi(lastUser.content);
        return;
      }
      const fb = e.target.closest("[data-fb]");
      if (fb) {
        const helpful = fb.dataset.fb === "1";
        const r = await api("/api/v1/ai/messages/" + encodeURIComponent(fb.dataset.mid) + "/feedback", { method: "POST", body: { helpful } });
        if (!r.ok) return toast(r.error.message, "err");
        toast(helpful ? "Thanks. Related lessons get +0.06." : "Noted. Related lessons lose 0.30 and may turn off.", "ok");
        const msg = ai.msgs.find((x) => x.id === fb.dataset.mid);
        if (msg) msg.meta = Object.assign({}, msg.meta || {}, { feedback: helpful ? "helpful" : "not_helpful" });
        paintAssistant();
      }
    });
    $$("[data-chip]", c).forEach((b) => b.addEventListener("click", () => { if (!ai.sending && !outOfChats) sendAi(b.dataset.chip); }));
    $("#aiAttachBtn").addEventListener("click", () => $("#aiFiles").click());
    // Voice input
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const micBtn = $("#aiMicBtn");
    if (SR && micBtn) {
      micBtn.style.display = "";
      let rec = null;
      micBtn.addEventListener("click", () => {
        if (rec) { try { rec.stop(); } catch {} rec = null; micBtn.classList.remove("on"); return; }
        rec = new SR(); rec.lang = "en-US"; rec.interimResults = true;
        rec.onresult = (ev) => { const t = Array.from(ev.results).map((r) => r[0].transcript).join(""); const inp = $("#chatInput"); if (inp) inp.value = t; };
        rec.onend = () => { rec = null; micBtn.classList.remove("on"); };
        try { rec.start(); micBtn.classList.add("on"); } catch {}
      });
    }
    // hide mic if unsupported
    if (!SR && micBtn) micBtn.style.display = "none";
    $("#aiFiles").addEventListener("change", async (e) => {
      const files = Array.from(e.target.files || []);
      for (const f of files) {
        if (ai.attachments.length >= 5) { toast("At most 5 attachments", "err"); break; }
        const isText = /^(text\/|application\/(json|javascript|xml|sql)|image\/)/.test(f.type || "") || /\.(txt|md|json|js|ts|tsx|jsx|rs|go|py|css|html|csv|yml|yaml|toml|sh)$/i.test(f.name);
        if (!isText) { toast("Unsupported file type: " + f.name, "err"); continue; }
        if (f.size > 200000) { toast("File is too large: " + f.name, "err"); continue; }
        let text = "";
        let dataUrl = "";
        if (String(f.type || "").startsWith("image/")) {
          dataUrl = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(f); });
        } else {
          text = await f.text();
        }
        ai.attachments.push({ name: f.name, mime: f.type || "text/plain", text, dataUrl });
      }
      e.target.value = "";
      const bar = $("#aiAttachBar");
      if (bar) bar.innerHTML = attachBarHtml();
    });
    $("#aiAttachBar").addEventListener("click", (e) => {
      const rm = e.target.closest("[data-rmatt]");
      if (!rm) return;
      ai.attachments.splice(Number(rm.dataset.rmatt), 1);
      $("#aiAttachBar").innerHTML = attachBarHtml();
    });
    input.focus();
  }
  function param0() { return /^#\/assistant\//.test(location.hash); }

  async function exportChat() {
    if (ai.conv) {
      const res = await fetch(WD.API + "/api/v1/ai/conversations/" + encodeURIComponent(ai.conv.id) + "?export=md", { credentials: "same-origin" });
      if (!res.ok) return toast("Export failed (HTTP " + res.status + ")", "err");
      const text = await res.text();
      WD.download("wire-chat-" + ai.conv.id.slice(0, 12) + ".md", text, "text/markdown");
      return;
    }
    if (!ai.msgs.length) return toast("Nothing to export yet", "info");
    const lines = ["# Wire Desk chat", ""];
    for (const m of ai.msgs) lines.push(`## ${m.role === "user" ? "You" : "Hermes"}`, "", m.content, "");
    WD.download("wire-chat.md", lines.join("\n"), "text/markdown");
  }

  async function sendAi(preset) {
    if (ai.sending) return;
    if (!state.user && !state.isGuest) return;
    if (ai.usage && ai.usage.remaining <= 0) return toast("Daily chat limit reached. The limit resets at 00:00 UTC.", "err");
    const input = $("#chatInput");
    const message = (typeof preset === "string" ? preset : input ? input.value : "").trim();
    if (!message) return;
    if (input) { input.value = ""; input.style.height = "auto"; }
    const attachments = ai.attachments.slice();
    ai.attachments = [];
    if (ai.researchMode) {
      ai.sending = true;
      const localUser = { id: "local-" + Date.now(), role: "user", content: message, meta: {}, created_at: new Date().toISOString() };
      ai.msgs.push(localUser);
      paintAssistant();
      const msgsEl = $("#msgs");
      const wrap = document.createElement("div");
      wrap.className = "msg assistant"; wrap.id = "aiStreamMsg";
      wrap.innerHTML = `<div class="who"><span class="ava">W</span> Hermes</div><div class="bubble" id="aiStreamBubble"><div class="typing"><span></span><span></span><span></span></div><div class="dim" style="font-size:11px;margin-top:5px">Researching…</div></div>`;
      if (msgsEl) { msgsEl.appendChild(wrap); msgsEl.scrollTop = msgsEl.scrollHeight; }
      try {
        const r = await api("/api/v1/ai/research", { method: "POST", body: { question: message, depth: "standard" } });
        const d = (r.ok && r.data) ? r.data : {};
        const report = d.report || (r.error && r.error.message) || "No result.";
        const sources = d.sources || [];
        let content = report;
        if (sources.length) {
          content += "\n\n**Sources (" + sources.length + ")**\n";
          sources.forEach((src, i) => {
            content += (i + 1) + ". [" + src.title + "](" + src.url + ") — " + src.domain + "\n";
          });
        }
        const reply = { id: "r-" + Date.now(), role: "assistant", content: content, meta: { provider: d.provider, model: d.model }, created_at: new Date().toISOString() };
        ai.msgs.pop(); ai.msgs.push(localUser, reply);
        ai.sending = false;
        paintAssistant();
      } catch (e) {
        ai.sending = false; ai.msgs.pop(); paintAssistant();
        toast("Research failed", "err");
      }
      setTimeout(() => { const i = $("#chatInput"); if (i) i.focus(); }, 30);
      return;
    }
    ai.sending = true;
    const localUser = { id: "local-" + Date.now(), role: "user", content: message + (attachments.length ? "\n\n📎 " + attachments.map((a) => a.name).join(", ") : ""), meta: {}, created_at: new Date().toISOString() };
    ai.msgs.push(localUser);
    paintAssistant();
    const msgsEl = $("#msgs");
    const sendBtn = $("#chatSend");
    const chosen = chosenModel();
    const wrap = document.createElement("div");
    wrap.className = "msg assistant"; wrap.id = "aiStreamMsg";
    wrap.innerHTML = `<div class="who"><span class="ava">W</span> Hermes</div>
      <div class="bubble" id="aiStreamBubble"><div class="typing"><span></span><span></span><span></span></div><div class="dim" id="aiStreamStatus" style="font-size:11px;margin-top:5px">Thinking…</div></div>
      <div class="stream-tools" id="aiStreamTools"></div>`;
    if (msgsEl) { msgsEl.appendChild(wrap); msgsEl.scrollTop = msgsEl.scrollHeight; }
    if (sendBtn) { sendBtn.innerHTML = icon("stop", 15); sendBtn.title = "Stop generating"; sendBtn.setAttribute("aria-label", "Stop generating"); }
    ai.abort = new AbortController();
    let streamText = "";
    let donePayload = null;
    const finish = (data) => {
      ai.sending = false; ai.abort = null;
      if (data.usage) ai.usage = data.usage;
      const replyMsg = { id: "a-" + Date.now(), role: "assistant", content: (data && data.content) || "", meta: { provider: data && data.provider, model: data && data.model, keySource: data && data.keySource, brainNotesUsed: data && data.brainNotesUsed }, created_at: new Date().toISOString() };
      ai.msgs.push(replyMsg);
      paintAssistant();
      if (data && data.mode === "live" && ai.status) ai.status.mode = "live";
      setTimeout(() => { const i = $("#chatInput"); if (i) i.focus(); }, 30);
    };
    const rollback = () => { ai.sending = false; ai.abort = null; ai.msgs.pop(); paintAssistant(); };
    try {
      // Streaming path
      const streamBubble = document.getElementById("aiStreamBubble");
      let streamed = "";
      let doneData = null;
      try {
        const res = await fetch(WD.API + "/api/v1/ai/assistant/stream", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, attachments: attachments.map((a) => ({ name: a.name, text: a.text, dataUrl: a.dataUrl, mime: a.mime })), messages: ai.msgs.slice(-11, -1).map((m) => ({ role: m.role, content: m.content })), ...(ai.conv && ai.conv.id ? { conversation_id: ai.conv.id } : {}), ...(chosen.provider ? { provider: chosen.provider } : {}), ...(chosen.model ? { model: chosen.model } : {}), personality: ai.personality, custom_prompt: ai.customPrompt }),
          signal: (typeof AbortSignal !== 'undefined' && ai.abort.signal instanceof AbortSignal) ? ai.abort.signal : undefined,
        });
        if (res.status === 401) { WD.onSignedOut(); return; }
        if (!res.ok || !res.body) throw new Error("HTTP " + res.status);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split("\n");
          buf = lines.pop();
          for (const line of lines) {
            const t = line.trim();
            if (!t.startsWith("data:")) continue;
            const data = t.slice(5).trim();
            if (!data) continue;
            let j; try { j = JSON.parse(data); } catch { continue; }
            if (j.error) throw new Error(j.error);
            if (j.token !== undefined) {
              streamed += j.token;
              if (streamBubble) streamBubble.innerHTML = md(streamed);
              const me = document.getElementById("msgs");
              if (me) me.scrollTop = me.scrollHeight;
            }
            if (j.done) { doneData = j; }
          }
        }
      } catch (streamErr) {
        // Fall back to non-streaming endpoint
        const res = await fetch(WD.API + "/api/v1/ai/assistant", {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ message, attachments: attachments.map((a) => ({ name: a.name, text: a.text, dataUrl: a.dataUrl, mime: a.mime })), messages: ai.msgs.slice(-11, -1).map((m) => ({ role: m.role, content: m.content })), ...(ai.conv && ai.conv.id ? { conversation_id: ai.conv.id } : {}), ...(chosen.provider ? { provider: chosen.provider } : {}), ...(chosen.model ? { model: chosen.model } : {}), personality: ai.personality, custom_prompt: ai.customPrompt }),
          signal: (typeof AbortSignal !== 'undefined' && ai.abort.signal instanceof AbortSignal) ? ai.abort.signal : undefined,
        });
        if (res.status === 401) { WD.onSignedOut(); return; }
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.ok) throw new Error((j.error && j.error.message) || ("HTTP " + res.status));
        doneData = j.data || j;
        streamed = (doneData && doneData.content) || "";
      }
      const data = doneData || {};
      const finalContent = streamed || (data.content || "");
      const reply = { id: "r-" + Date.now(), role: "assistant", content: finalContent, meta: { provider: data.provider, model: data.model, keySource: data.keySource, brainNotesUsed: data.brainNotesUsed }, created_at: new Date().toISOString() };
      const userMsg = { id: "u-" + Date.now(), role: "user", content: message, meta: {}, created_at: new Date().toISOString() };
      ai.msgs.pop();
      ai.msgs.push(userMsg, reply);
      ai.sending = false; ai.abort = null;
      if (data.usage) ai.usage = data.usage;
      if (ai.status) ai.status.mode = "live";
      if (data.conversation_id && (!ai.conv || ai.conv.id !== data.conversation_id)) {
        ai.conv = { id: data.conversation_id, title: (message || "").slice(0, 60) || "New chat", updated_at: new Date().toISOString() };
      }
      api("/api/v1/ai/conversations").then((r) => { if (r.ok && r.data && r.data.conversations) { ai.convs = r.data.conversations; paintChatList(); } });
      paintAssistant();
      if (state.user && !state.isGuest) {
        api("/api/v1/user/memory").then((mr) => { if (mr.ok && mr.data && mr.data.notes) { ai.memoryNotes = mr.data.notes; paintAssistant(); } });
      }
      const b = document.getElementById("aiStreamBubble");
      if (b) b.innerHTML = md(finalContent);
      toast("Answered by " + (data.provider || "") + " / " + (data.model || ""), "ok");
      if (data.connector_used) toast("Connector used: " + data.connector_used, "info");
      if (data.pending_action) {
        const pa = data.pending_action;
        const wrap = document.createElement("div");
        wrap.className = "row";
        wrap.style.marginTop = "6px";
        wrap.innerHTML = `<button class="btn primary sm" id="confirmAct">Confirm ${esc(pa.slug)}/${esc(pa.action)}</button>`;
        const msgsEl2 = document.getElementById("msgs");
        if (msgsEl2) msgsEl2.appendChild(wrap);
        const btn = document.getElementById("confirmAct");
        if (btn) btn.addEventListener("click", async () => {
          const r = await api("/api/v1/ai/assistant/confirm", { method: "POST", body: { slug: pa.slug, action: pa.action, params: {} } });
          toast(r.ok ? "Executed" : ((r.error && r.error.message) || "Failed"), r.ok ? "ok" : "err");
        });
      }
      setTimeout(() => { const i = $("#chatInput"); if (i) i.focus(); }, 30);
      return;
    } catch (err) {
      if (err && err.name === "AbortError") {
        toast("Generation stopped.", "info");
        rollback();
        api("/api/v1/ai/conversations").then((r) => { if (r.ok && r.data && r.data.conversations) { ai.convs = r.data.conversations; paintChatList(); } });
        return;
      }
      if (err && err.code === "CHAT_LIMIT_REACHED") {
        const refreshed = await api("/api/v1/ai/status");
        if (refreshed.ok && refreshed.data) { ai.status = refreshed.data; ai.usage = refreshed.data.usage || ai.usage; }
        toast(err.message, "err");
        rollback();
        return;
      }
      toast((err && err.message) || "The assistant could not answer.", "err");
      rollback();
    }
  }

  /* ================= HERMES ================= */
  function traceHtml(data) {
    const trace = data.steps || data.trace || [];
    const steps = trace.filter((s) => s && (s.phase || s.summary || s.tool));
    const learned = data.learned || [];
    const lessons = data.lessons_used || [];
    return `<div class="stack">
      <div class="row between">
        <div class="row">${badge(data.status || "completed")}<span class="badge">${esc(data.model || "hermes-builtin-planner")}</span><span class="badge">${esc(data.iterations ?? steps.length)} steps</span></div>
        <span class="dim" style="font-size:12px">${esc(time(data.created_at))}</span>
      </div>
      <div><div class="eyebrow">Plan trace</div><div class="list">${steps.map((s) => `<div class="item"><div><strong>${esc(s.phase || "step")}</strong><div class="meta">${s.tool ? `<code>${esc(s.tool)}</code> · ` : ""}${esc(s.summary || "")}</div></div>${s.lessons_injected && s.lessons_injected.length ? `<span class="badge">${s.lessons_injected.length} lesson(s)</span>` : ""}</div>`).join("") || `<div class="muted">No trace rows.</div>`}</div></div>
      ${lessons.length ? `<div><div class="eyebrow">Lessons used</div><div class="row">${lessons.map((l) => `<span class="badge accent">${esc(l.topic || l.id)}</span>`).join("")}</div></div>` : ""}
      ${learned.length ? `<div><div class="eyebrow">Learned from this run</div><div class="row">${learned.map((l) => `<span class="badge ok">${esc(l.topic || l.id)}${l.merged ? " · merged" : ""}</span>`).join("")}</div></div>` : ""}
      ${data.output ? `<div><div class="eyebrow">Result</div><pre class="out">${esc(data.output)}</pre></div>` : ""}
    </div>`;
  }

  WD.renderers.hermes = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading Hermes…");
    const [runs, fw, learn] = await Promise.all([api("/api/hermes/agent/runs?limit=25"), api("/api/v1/hermes/framework"), api("/api/v1/learning/status")]);
    if (!state.user) return;
    const list = (runs.ok && runs.data) || [];
    const repos = (fw.ok && fw.data && fw.data.repos) || [];
    const ls = (learn.ok && learn.data) || {};
    const rows = list.map((r) => `<tr><td><code>${esc(String(r.id).slice(0, 12))}</code></td><td class="wrap">${esc(r.goal)}</td><td>${badge(r.status)}</td><td>${esc(r.iterations)}</td><td>${esc(time(r.created_at))}</td><td><button class="btn ghost sm" data-run="${esc(r.id)}">Inspect</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">No Hermes runs yet.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("hermes")}
      <div class="notice"><strong>Authorized use only.</strong> Hermes plans tasks, picks tools, runs scoped steps and learns a lesson from each run. It never contacts external systems from this hosted console.</div>
      <div class="grid cols-3">
        <div class="panel stat"><span class="label">Lessons</span><span class="value">${esc(ls.active_lessons ?? "—")}</span><span class="sub">${esc(ls.lessons ?? 0)} total · ${esc(Number(ls.avg_score || 0).toFixed(2))} avg score</span></div>
        <div class="panel stat"><span class="label">Feedback events</span><span class="value">${esc(ls.feedback ?? "—")}</span><span class="sub">helpful + not helpful</span></div>
        <div class="panel stat"><span class="label">Guardrails</span><span class="value">on</span><span class="sub">ethics policy · human approval for changes</span></div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Run a Hermes goal</h3>
          <p class="hint">Hermes breaks the goal into steps, saves the run in your account and learns from the result.</p>
          <form class="stack" id="hermesForm">
            <label class="field">Goal<textarea name="goal" rows="3" required placeholder="Investigate a suspicious login alert"></textarea></label>
            <div class="row">
              <label class="field">Mode<select name="mode"><option value="balanced">Balanced</option><option value="deep">Deep reasoning</option><option value="fast">Fast</option></select></label>
              <label class="field">Workspace ID <span class="opt">(optional)</span><input name="workspace_id" placeholder="auto"></label>
            </div>
            <button class="btn" type="submit">Run Hermes</button>
          </form>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Run detail</h3><span class="badge" id="hermesBadge">idle</span></div>
          <div id="hermesOut"><p class="hint">Result, plan trace and token use appear here after a run.</p></div>
        </div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Run history</h3><span class="dim" style="font-size:12px">${list.length} run(s) · tenant scoped</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Goal</th><th>Status</th><th>Iter</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <div class="panel">
        <h3>What Hermes can do</h3>
        <p class="hint">When a live model is configured, Hermes can use tools to act on your data.</p>
        <div class="list">
          <div class="item"><div><strong>list_project_files</strong><div class="meta">List files in a project</div></div><span class="badge">project</span></div>
          <div class="item"><div><strong>read_project_file</strong><div class="meta">Read a file from a project</div></div><span class="badge">project</span></div>
          <div class="item"><div><strong>save_project_file</strong><div class="meta">Save or create a file in a project</div></div><span class="badge">project</span></div>
          <div class="item"><div><strong>run_security_scan</strong><div class="meta">Run a security scan on a public URL</div></div><span class="badge">scan</span></div>
          <div class="item"><div><strong>run_offline_tool</strong><div class="meta">Base64, hash, JWT, DNS, headers</div></div><span class="badge">tool</span></div>
          <div class="item"><div><strong>create_agent</strong><div class="meta">Create a new agent</div></div><span class="badge">agent</span></div>
          <div class="item"><div><strong>list_apps</strong><div class="meta">Search the 1020-app catalog</div></div><span class="badge">app</span></div>
          <div class="item"><div><strong>list_connections</strong><div class="meta">List the user's connected apps</div></div><span class="badge">app</span></div>
          <div class="item"><div><strong>call_connection_action</strong><div class="meta">Call an action on a connection</div></div><span class="badge">app</span></div>
        </div>
      </div>
      <div class="panel">
        <h3>Hermes framework</h3>
        <p class="hint">Repositories behind the Hermes stack. Wire Desk keeps a native Rust Hermes path and uses these as reference runtimes.</p>
        <div class="list">${repos.map((r) => `<div class="item"><div><strong>${esc(r.name)}</strong><div class="meta">${esc(r.description || "")}</div><div class="meta"><code>${esc(r.url || "")}</code></div></div><span class="badge">${esc(r.role || "repo")}</span></div>`).join("") || `<div class="muted">No framework data.</div>`}</div>
      </div>`;
    const out = $("#hermesOut");
    $("#hermesForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = { goal: fd.get("goal"), mode: fd.get("mode") };
      const wsid = String(fd.get("workspace_id") || "").trim();
      if (wsid) body.workspace_id = wsid;
      const b = $("#hermesBadge"); if (b) { b.className = "badge warn"; b.textContent = "running"; }
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Hermes is planning and running…</span></div>`;
      const r = await api("/api/hermes/agent/run", { method: "POST", body });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; if (b) { b.className = "badge bad"; b.textContent = "failed"; } return toast(r.error.message, "err"); }
      out.innerHTML = traceHtml(r.data);
      if (b) { b.className = "badge ok"; b.textContent = "completed"; }
      toast(`Hermes run: ${r.data.status} · learned ${r.data.lessons_learned || 0} · used ${(r.data.lessons_used || []).length} lesson(s)`, "ok");
      const fresh = await api("/api/hermes/agent/runs?limit=25");
      if (fresh.ok && fresh.data) {
        const tb = $("#content table tbody");
        if (tb) tb.innerHTML = fresh.data.map((x) => `<tr><td><code>${esc(String(x.id).slice(0, 12))}</code></td><td class="wrap">${esc(x.goal)}</td><td>${badge(x.status)}</td><td>${esc(x.iterations)}</td><td>${esc(time(x.created_at))}</td><td><button class="btn ghost sm" data-run="${esc(x.id)}">Inspect</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted">No Hermes runs yet.</td></tr>`;
        bindRows();
      }
    });
    const bindRows = () => {
      $$("[data-run]").forEach((btn) => btn.addEventListener("click", async () => {
        const r = await api("/api/hermes/agent/runs/" + encodeURIComponent(btn.dataset.run));
        if (!r.ok) return toast(r.error.message, "err");
        out.innerHTML = traceHtml(r.data);
        const b = $("#hermesBadge"); if (b) { b.className = "badge ok"; b.textContent = r.data.status; }
      }));
    };
    bindRows();
  };

  /* ================= AGENTS ================= */
  const AGENT_ICON = { coding: "code", debugging: "alert", research: "radar", repository: "github", testing: "check", documentation: "file", deployment: "rocket", security: "shield" };
  let agentTypes = [];
  let selectedAgentType = "coding";
  let agentsOut = "No task run yet.";

  WD.renderers.agents = async function () {
    if (!WD.needAuth()) return;
    const runId = state.param;
    if (runId) {
      WD.loading("Loading agent run…");
      const r = await api("/api/v1/agents/runs/" + encodeURIComponent(runId));
      if (!r.ok) { $("#content").innerHTML = `${WD.pageHead("agents")}<div class="panel"><h3>Run not found</h3><p class="hint">${esc((r.error&&r.error.message)||"not found")}</p><button class="btn sm" onclick="WD.navigate('agents')">Back to agents</button></div>`; return; }
      const run = r.data;
      let steps = [];
      try { const s = await api("/api/v1/agents/runs/" + encodeURIComponent(runId) + "/steps"); if (s.ok) steps = s.data.steps || []; } catch {}
      const stepHtml = steps.length ? steps.map((st, i) => `<div class="item"><div class="row between"><strong>Step ${i+1}</strong><span class="badge">${esc(st.tool || st.action || 'step')}</span></div><div class="meta wrap">${esc(st.thought || st.input || JSON.stringify(st).slice(0,300))}</div>${st.output ? `<pre class="out" style="max-height:160px">${esc(String(st.output).slice(0,1500))}</pre>` : ''}</div>`).join("") : `<div class="empty">No steps recorded yet.</div>`;
      const files = (run.trace || []).filter((t) => t.file || t.path).map((t) => `<div class="item"><code>${esc(t.file||t.path)}</code></div>`).join("") || `<div class="muted">No files produced.</div>`;
      $("#content").innerHTML = `${WD.pageHead("agents")}
        <div class="row" style="margin-bottom:12px"><button class="btn ghost sm" onclick="WD.navigate('agents')">← Back to agents</button><span class="badge ${run.status==='completed'?'ok':'warn'}">${esc(run.status)}</span></div>
        <div class="panel">
          <h3>${esc(run.goal || 'Agent run')}</h3>
          <div class="meta">Model ${esc(run.model||'—')} · ${esc(run.iterations||0)} iterations · ${esc(run.tokens_in||0)}/${esc(run.tokens_out||0)} tokens · ${esc(WD.time?WD.time(run.created_at):run.created_at)}</div>
        </div>
        <div class="panel">
          <h3>Live steps</h3>
          <div class="list" id="runSteps">${stepHtml}</div>
          <button class="btn ghost sm" id="refreshSteps" style="margin-top:8px">Refresh steps</button>
        </div>
        <div class="panel">
          <h3>Files / results</h3>
          <div class="list">${files}</div>
        </div>
        <div class="panel">
          <h3>Final report</h3>
          <pre class="out" style="max-height:400px">${esc(run.output||run.final_output||'No output yet.')}</pre>
        </div>
        <div class="panel">
          <h3>Reply to this run</h3>
          <form class="row" id="runReplyForm">
            <input name="message" class="grow" placeholder="Send a follow-up…" required>
            <button class="btn sm" type="submit">Send</button>
          </form>
          <div id="runReplyOut" class="meta" style="margin-top:8px"></div>
        </div>`;
      const refreshBtn = $("#refreshSteps");
      if (refreshBtn) refreshBtn.addEventListener("click", async () => {
        const s = await api("/api/v1/agents/runs/" + encodeURIComponent(runId) + "/steps");
        if (!s.ok) return;
        const box = $("#runSteps");
        if (box) box.innerHTML = (s.data.steps||[]).map((st,i)=>`<div class="item"><div class="row between"><strong>Step ${i+1}</strong><span class="badge">${esc(st.tool||st.action||'step')}</span></div><div class="meta wrap">${esc(st.thought||st.input||JSON.stringify(st).slice(0,300))}</div>${st.output?`<pre class="out" style="max-height:160px">${esc(String(st.output).slice(0,1500))}</pre>`:''}</div>`).join("") || `<div class="empty">No steps.</div>`;
      });
      const replyForm = $("#runReplyForm");
      if (replyForm) replyForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const msg = fd.get("message");
        const out = $("#runReplyOut");
        if (out) out.textContent = "Sending…";
        const rr = await api("/api/v1/agents/runs/" + encodeURIComponent(runId) + "/reply", { method: "POST", body: { message: msg } });
        if (!rr.ok) { if (out) out.textContent = (rr.error&&rr.error.message)||"Failed"; return; }
        if (out) out.textContent = rr.data.reply || "No reply.";
      });
      return;
    }
    WD.loading("Loading agents…");
    const [meta, agentsRes, runsRes, wsRes, modelsRes] = await Promise.all([api("/api/v1/agents/meta"), api("/api/v1/agents"), api("/api/v1/agents/runs"), api("/api/v1/workspaces"), api("/api/v1/models")]);
    if (!state.user) return;
    agentTypes = (meta.ok && meta.data && meta.data.types) || [];
    const agents = (agentsRes.ok && agentsRes.data && agentsRes.data.agents) || [];
    const runs = (runsRes.ok && runsRes.data) || [];
    const workspaces = (wsRes.ok && wsRes.data && wsRes.data.workspaces) || [];
    const models = (modelsRes.ok && modelsRes.data && modelsRes.data.models) || [];
    if (!agentTypes.some((t) => t.id === selectedAgentType)) selectedAgentType = (agentTypes[0] || {}).id || "coding";
    const wsOptions = workspaces.map((w) => `<option value="${esc(w.id)}">${esc(w.name)}</option>`).join("") || `<option value="">Default workspace (auto)</option>`;
    const modelOptions = `<option value="auto">Auto (server router)</option>` + models.map((m) => `<option value="${esc(m.provider + "::" + m.id)}">${esc(m.label)}</option>`).join("");
    const typeCards = agentTypes.map((t) => `<button type="button" class="agent-type ${t.id === selectedAgentType ? "active" : ""}" data-atype="${esc(t.id)}"><span class="ic">${icon(AGENT_ICON[t.id] || "users", 16)}</span><span><strong>${esc(t.name)}</strong><span>${esc(t.description)}</span></span></button>`).join("");
    const agentCards = agents.map((a) => `<div class="item" style="flex-direction:column;align-items:stretch">
        <div class="row between">
          <div><div class="item-title">${esc(a.name)} ${badge(a.status)}</div><div class="meta">${esc(a.type)} · model ${esc(a.model)} · updated ${esc(ago(a.updated_at))}</div></div>
          <div class="actions">
            ${a.status === "active" ? `<button class="btn ghost sm" data-apatch="${esc(a.id)}" data-status="paused">${icon("pause", 12)} Pause</button>` : `<button class="btn ghost sm" data-apatch="${esc(a.id)}" data-status="active">${icon("play", 12)} Resume</button>`}
            <button class="btn ghost sm" data-apatch="${esc(a.id)}" data-status="stopped">Stop</button>
            <button class="btn danger sm" data-adel="${esc(a.id)}">Delete</button>
          </div>
        </div>
        ${a.description ? `<div class="meta">${esc(a.description)}</div>` : ""}
        <div class="row">${(a.tools || []).map((t) => `<span class="badge">${esc(t)}</span>`).join("")}${a.memory ? `<span class="badge info">memory note</span>` : ""}</div>
        <form class="row" data-atask="${esc(a.id)}">
          <input name="goal" class="grow" placeholder="Assign a task to ${esc(a.name)}…" ${a.status !== "active" ? "disabled" : ""}>
          <select name="workspace_id" style="width:auto;max-width:170px">${wsOptions}</select>
          <button class="btn sm" type="submit" ${a.status !== "active" ? "disabled" : ""}>Run task</button>
        </form>
      </div>`).join("") || `<div class="empty">No agents yet. Pick a type above, name your agent and create it.</div>`;
    const runRows = runs.map((r) => `<tr><td><code>${esc(String(r.id).slice(0, 12))}</code></td><td class="wrap">${esc(r.goal)}</td><td>${badge(r.status)}</td><td>${esc(r.iterations)}</td><td>${esc(r.tokens_in)}/${esc(r.tokens_out)}</td><td>${esc(time(r.created_at))}</td><td><button class="btn ghost sm" data-arun="${esc(r.id)}">Inspect</button></td></tr>`).join("") || `<tr><td colspan="7" class="muted">No runs yet.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("agents")}
      <div class="panel">
        <h3>Agent types</h3>
        <p class="hint">Each type starts with a tool set and scoped permissions. Writes need confirmation and stay inside your workspace.</p>
        <div class="grid cols-4" id="agentTypeGrid">${typeCards}</div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Create an agent</h3>
          <p class="hint">Configure model, tools, memory and limits. You can pause, resume, stop or delete it at any time.</p>
          <form class="stack" id="agentForm">
            <div class="row">
              <label class="field">Name<input name="name" required placeholder="Repo reviewer" maxlength="80"></label>
              <label class="field">Model<select name="model">${modelOptions}</select></label>
            </div>
            <label class="field">Instructions / memory <span class="opt">(optional)</span><textarea name="memory" rows="2" placeholder="Keep answers short. Always list risks first."></textarea></label>
            <label class="field">Role prompt <span class="opt">(optional override)</span><textarea name="system_prompt" rows="2" placeholder="You are a..."></textarea></label>
            <div class="row">
              <label class="field">Tools <span class="opt">(comma separated)</span><input name="tools" id="agentTools" value="${esc(((agentTypes.find((t) => t.id === selectedAgentType) || {}).tools || []).join(", "))}"></label>
              <label class="field">Max steps<input name="max_steps" type="number" min="1" max="30" value="8"></label>
            </div>
            <button class="btn" type="submit">Create agent</button>
          </form>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Task output</h3><span class="badge" id="agentOutBadge">idle</span></div>
          <div id="agentOut"><pre class="out" style="max-height:260px">${esc(agentsOut)}</pre></div>
        </div>
      </div>
      <div class="panel">
        <h3>Your agents</h3>
        <p class="hint">${agents.length} agent(s). Paused or stopped agents do not accept new tasks.</p>
        <div class="list">${agentCards}</div>
      </div>
      <div class="panel">
        <h3>Schedules</h3>
        <p class="hint">Schedule this agent to run automatically. Frequency: hourly, daily, or weekly.</p>
        <form class="row" id="agentScheduleForm">
          <select name="agent_id" style="max-width:200px">${agents.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("") || `<option value="">No agents</option>`}</select>
          <select name="frequency" style="max-width:120px"><option value="hourly">Hourly</option><option value="daily" selected>Daily</option><option value="weekly">Weekly</option></select>
          <button class="btn sm" type="submit">Schedule agent</button>
        </form>
        <div id="agentSchedules" style="margin-top:8px"></div>
        <div class="row" style="margin-top:8px"><button class="btn ghost sm" id="runDueBtn">Run due tasks now</button><span class="muted" style="margin-left:8px;font-size:12px">Runs any agent schedule that is due, through the engine. Cron also runs hourly in production.</span></div>
      </div>
      <div class="panel">
        <h3>Orchestrator</h3>
        <p class="hint">Run a multi-agent chain on a task: Planner, specialists, Critic, then a final answer.</p>
        <form class="row" id="orchForm">
          <input name="task" class="grow" placeholder="Describe a task..." required>
          <button class="btn sm" type="submit">Run chain</button>
        </form>
        <div id="orchOut" style="margin-top:10px"><pre class="out" style="max-height:320px;white-space:pre-wrap">No run yet.</pre></div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Run history</h3><span class="dim" style="font-size:12px">${runs.length} run(s)</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>ID</th><th>Goal</th><th>Status</th><th>Iter</th><th>Tokens in/out</th><th>Created</th><th></th></tr></thead><tbody>${runRows}</tbody></table></div>
      </div>`;

    $$("[data-atype]").forEach((b) => b.addEventListener("click", () => {
      selectedAgentType = b.dataset.atype;
      $$("[data-atype]").forEach((x) => x.classList.toggle("active", x === b));
      const t = agentTypes.find((x) => x.id === selectedAgentType);
      const tools = $("#agentTools");
      if (t && tools) tools.value = t.tools.join(", ");
      const nameEl = $("#agentForm [name=name]");
      if (nameEl && !nameEl.value.trim()) nameEl.placeholder = t ? t.name.replace(" Agent", "") + " agent" : "Agent name";
    }));
    $("#agentForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const tools = String(fd.get("tools") || "").split(",").map((x) => x.trim()).filter(Boolean);
      const body = { name: fd.get("name"), type: selectedAgentType, model: fd.get("model"), tools, memory: fd.get("memory"), system_prompt: fd.get("system_prompt"), limits: { max_steps: Number(fd.get("max_steps")) || 8 } };
      const r = await api("/api/v1/agents", { method: "POST", body });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Agent created: " + r.data.agent.name, "ok");
      WD.renderers.agents();
    });
    $$("[data-apatch]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/agents/" + encodeURIComponent(b.dataset.apatch), { method: "PATCH", body: { status: b.dataset.status } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Agent is now " + b.dataset.status, "ok");
      WD.renderers.agents();
    }));
    $$("[data-adel]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/agents/" + encodeURIComponent(b.dataset.adel), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Agent deleted"); WD.renderers.agents();
    }));
    // Load schedules
    const schedRes = await api("/api/v1/schedules");
    const scheds = (schedRes.ok && schedRes.data && schedRes.data.schedules) || [];
    const agentScheds = scheds.filter((s) => s.type === "agent");
    const schedBox = $("#agentSchedules");
    if (schedBox) {
      schedBox.innerHTML = agentScheds.length ? agentScheds.map((s) => `<div class="item"><div><strong>${esc(s.target_name || s.target_id)}</strong><div class="meta">${esc(s.frequency)} · next run ${esc(time(s.next_run_at))} · ${s.enabled ? "active" : "paused"}</div></div><div class="actions"><button class="btn ghost sm" data-schedtoggle="${esc(s.id)}" data-enabled="${s.enabled ? 0 : 1}">${s.enabled ? "Pause" : "Resume"}</button><button class="btn danger sm" data-scheddel="${esc(s.id)}">Delete</button></div></div>`).join("") : `<p class="muted">No agent schedules yet.</p>`;
    }
    const schedForm = $("#agentScheduleForm");
    if (schedForm) schedForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const agentId = fd.get("agent_id");
      const agent = agents.find((a) => a.id === agentId);
      const r = await api("/api/v1/schedules", { method: "POST", body: { type: "agent", target_id: agentId, target_name: agent ? agent.name : agentId, frequency: fd.get("frequency") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Schedule created", "ok");
      WD.renderers.agents();
    });
    $$("[data-schedtoggle]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/schedules/" + encodeURIComponent(b.dataset.schedtoggle), { method: "PATCH", body: { enabled: Number(b.dataset.enabled) } });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Schedule updated", "ok"); WD.renderers.agents();
    }));
    $$("[data-scheddel]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/schedules/" + encodeURIComponent(b.dataset.scheddel), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Schedule deleted"); WD.renderers.agents();
    }));
    const runDueBtn = $("#runDueBtn");
    if (runDueBtn) runDueBtn.addEventListener("click", async () => {
      runDueBtn.disabled = true;
      const r = await api("/api/v1/agents/run-due", { method: "POST", body: {} });
      runDueBtn.disabled = false;
      if (!r.ok) return toast((r.error && r.error.message) || "Failed", "err");
      toast("Ran " + (r.data.ran || 0) + " due task(s)", "ok");
      WD.renderers.agents();
    });
    const orchForm = $("#orchForm");
    if (orchForm) orchForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const task = String(fd.get("task") || "").trim();
      if (!task) return;
      const out = $("#orchOut");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Running chain…</span></div>`;
      const r = await api("/api/v1/agents/orchestrate", { method: "POST", body: { task } });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc((r.error && r.error.message) || "Failed")}</pre>`; return toast((r.error && r.error.message) || "Failed", "err"); }
      const d = r.data || {};
      const stepsHtml = (d.steps || []).map((st) => `<div class="panel" style="margin:6px 0"><strong>${esc(st.agent)}</strong><pre class="out" style="white-space:pre-wrap;margin-top:4px">${esc(st.output)}</pre></div>`).join("");
      if (out) out.innerHTML = stepsHtml + `<div class="panel" style="margin-top:8px;background:var(--surface-2)"><strong>Final</strong><pre class="out" style="white-space:pre-wrap;margin-top:4px">${esc(d.final || "")}</pre></div>`;
    });
    $$("[data-atask]").forEach((f) => f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(f);
      const goal = String(fd.get("goal") || "").trim();
      if (!goal) return;
      const outBadge = $("#agentOutBadge"), outBox = $("#agentOut");
      if (outBadge) { outBadge.className = "badge warn"; outBadge.textContent = "running"; }
      if (outBox) outBox.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Agent is working…</span></div>`;
      const body = { goal };
      if (fd.get("workspace_id")) body.workspace_id = fd.get("workspace_id");
      const r = await api("/api/v1/agents/" + encodeURIComponent(f.dataset.atask) + "/tasks", { method: "POST", body });
      if (!r.ok) { if (outBadge) { outBadge.className = "badge bad"; outBadge.textContent = "failed"; } if (outBox) outBox.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      const run = r.data.run || {};
      agentsOut = fmt(run);
      if (outBadge) { outBadge.className = "badge ok"; outBadge.textContent = run.status || "completed"; }
      if (outBox) outBox.innerHTML = `<div class="stack"><div class="row">${badge(run.status || "completed")}<span class="badge">${esc(run.model || "wire-agent-builtin")}</span><span class="badge">${esc(run.iterations ?? 0)} steps</span><span class="badge">${esc(run.tokens_in ?? 0)}/${esc(run.tokens_out ?? 0)} tokens</span></div><pre class="out" style="max-height:300px">${esc(run.output || "")}</pre></div>`;
      toast("Task finished: " + (run.status || "completed"), "ok");
      const fresh = await api("/api/v1/agents/runs");
      if (fresh.ok && fresh.data) {
        const tb = $("#content .table-wrap tbody");
        if (tb) tb.innerHTML = fresh.data.map((x) => `<tr><td><code>${esc(String(x.id).slice(0, 12))}</code></td><td class="wrap">${esc(x.goal)}</td><td>${badge(x.status)}</td><td>${esc(x.iterations)}</td><td>${esc(x.tokens_in)}/${esc(x.tokens_out)}</td><td>${esc(time(x.created_at))}</td><td><button class="btn ghost sm" data-arun="${esc(x.id)}">Inspect</button></td></tr>`).join("") || `<tr><td colspan="7" class="muted">No runs yet.</td></tr>`;
        bindAgentRuns();
      }
    }));
    const bindAgentRuns = () => {
      $$("[data-arun]").forEach((b) => b.addEventListener("click", () => WD.navigate("agents", b.dataset.arun)));
    };
    bindAgentRuns();
  };

  /* ================= LEARNING ================= */
  WD.renderers.learning = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading learning loop…");
    const [items, stRes, dataset, memRes] = await Promise.all([api("/api/v1/learning/items"), api("/api/v1/learning/status"), api("/api/v1/learning/dataset"), api("/api/v1/ai/memories")]);
    if (!state.user) return;
    const knowledge = (items.ok && items.data && items.data.items) || [];
    const st = (stRes.ok && stRes.data) || {};
    const ds = (dataset.ok && dataset.data) || { lines: 0, jsonl: "" };
    const memories = (memRes.ok && memRes.data && memRes.data.memories) || [];
    const rows = knowledge.map((k) => {
      const score = Math.max(0, Math.min(1, Number(k.score || 0)));
      return `<tr>
        <td><strong>${esc(k.topic)}</strong><div class="meta dim">${esc(k.source || "human")}${k.active ? "" : " · turned off"}</div></td>
        <td class="wrap">${esc(k.content)}</td>
        <td><span class="badge">${score.toFixed(2)}</span><div class="scorebar"><span style="width:${Math.round(score * 100)}%"></span></div></td>
        <td>${esc(k.uses || 0)}</td><td>${esc(k.wins || 0)} / ${esc(k.losses || 0)}</td>
        <td><div class="actions"><button class="btn ghost sm" data-helpful="1" data-id="${esc(k.id)}">Helpful</button><button class="btn ghost sm" data-helpful="0" data-id="${esc(k.id)}">Not helpful</button><button class="btn danger sm" data-del="${esc(k.id)}">Delete</button></div></td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="muted">No lessons yet. Run Hermes once, chat with the assistant, or add a lesson below.</td></tr>`;
    $("#content").innerHTML = `${WD.pageHead("learning")}
      <div class="notice"><strong>Self-learning loop.</strong> Before a run, Wire Desk loads the most relevant lessons and memories. After a run or chat it writes new lessons, merges near-duplicates, and uses your feedback to change each score. Scoring is strict: Helpful adds 0.06, Not helpful subtracts 0.30, and a lesson under 0.25 is turned off at once. The loop never changes code or rules by itself.</div>
      <div class="grid cols-4">
        <div class="panel stat"><span class="label">Active lessons</span><span class="value">${esc(st.active_lessons ?? knowledge.length)}</span><span class="sub">${esc(st.lessons ?? knowledge.length)} total · ${esc(Number(st.avg_score || 0).toFixed(2))} avg score</span></div>
        <div class="panel stat"><span class="label">Lesson uses</span><span class="value">${esc(st.total_uses ?? 0)}</span><span class="sub">injected into plans and chats</span></div>
        <div class="panel stat"><span class="label">Feedback</span><span class="value">${esc(st.total_wins ?? 0)} / ${esc(st.total_losses ?? 0)}</span><span class="sub">helpful / not helpful</span></div>
        <div class="panel stat"><span class="label">Reflected runs</span><span class="value">${esc(st.reflected_runs ?? 0)}</span><span class="sub">${esc(ds.lines)} training rows</span></div>
      </div>
      <div class="grid cols-2">
        <div class="panel">
          <h3>Add a lesson</h3>
          <p class="hint">Save a reviewed lesson for future runs and chats. A near-duplicate is merged into the existing lesson, not added twice.</p>
          <form class="stack" id="learnForm">
            <label class="field">Topic<input name="topic" required placeholder="Scope checks" maxlength="80"></label>
            <label class="field">Lesson<textarea name="content" rows="4" required placeholder="Always confirm the target is in the allowlist before scanning." maxlength="500"></textarea></label>
            <button class="btn" type="submit">Save lesson</button>
          </form>
        </div>
        <div class="panel">
          <h3>Memory</h3>
          <p class="hint">Durable facts the assistant remembers across chats. Say “remember that …” in a chat, or delete a memory here.</p>
          <div class="list">${memories.map((m) => `<div class="item"><div><div class="item-title">${esc(m.content)}</div><div class="meta">saved ${esc(ago(m.updated_at || m.created_at))}</div></div><button class="btn danger sm" data-mdel="${esc(m.id)}">Delete</button></div>`).join("") || `<div class="empty" style="padding:16px">No memories yet.</div>`}</div>
        </div>
      </div>
      <div class="panel">
        <h3>AI feedback on your text</h3>
        <div class="stack">
          <label class="field">Text<textarea id="lfText" rows="4" placeholder="Paste text for feedback"></textarea></label>
          <button class="btn" id="lfRun">Get feedback</button>
        </div>
        <div id="lfOut" style="margin-top:8px"></div>
      </div>
      <div class="panel flush">
        <div class="panel-head"><h3>Lessons</h3><span class="dim" style="font-size:12px">Your feedback trains the loop</span></div>
        <div class="table-wrap" style="border:0;border-top:1px solid var(--border);border-radius:0"><table><thead><tr><th>Topic</th><th>Lesson</th><th>Score</th><th>Uses</th><th>Wins / Losses</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <div class="panel">
        <h3>Fine-tune dataset</h3>
        <p class="hint">Completed runs as JSON lines (user goal → assistant output). ${esc(ds.lines)} row(s). Use it for a fine-tuning job on your own model.</p>
        <pre class="out">${esc((ds.jsonl || "No completed runs yet.").slice(0, 4000))}</pre>
      </div>`;
    $("#learnForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const r = await api("/api/v1/learning/items", { method: "POST", body: { topic: fd.get("topic"), content: fd.get("content") } });
      if (!r.ok) return toast(r.error.message, "err");
      toast(r.data && r.data.merged ? "Merged into an existing lesson" : "Lesson saved", "ok");
      WD.renderers.learning();
    });
    $$("[data-helpful]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/learning/items/" + encodeURIComponent(b.dataset.id) + "/feedback", { method: "POST", body: { helpful: b.dataset.helpful === "1" } });
      if (!r.ok) return toast(r.error.message, "err");
      toast(b.dataset.helpful === "1" ? "Score raised" : "Score lowered", "ok");
      WD.renderers.learning();
    }));
    $$("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/learning/items/" + encodeURIComponent(b.dataset.del), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Lesson deleted", "ok"); WD.renderers.learning();
    }));
    $$("[data-mdel]").forEach((b) => b.addEventListener("click", async () => {
      const r = await api("/api/v1/ai/memories/" + encodeURIComponent(b.dataset.mdel), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Memory deleted", "ok"); WD.renderers.learning();
    }));
    const lfBtn = $("#lfRun");
    if (lfBtn) lfBtn.addEventListener("click", async () => {
      const text = $("#lfText").value.trim();
      if (!text) return toast("Enter text", "err");
      const out = $("#lfOut");
      out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Analyzing…</span></div>`;
      const r = await api("/api/v1/ai/feature", { method: "POST", body: { feature: "learning", input: text, system: "You are a writing coach. Give feedback with corrections and improvements." } });
      if (!r.ok) { out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast((r.error && r.error.message) || "Failed", "err"); }
      out.innerHTML = `<pre class="out">${esc(r.data.content)}</pre><div class="muted" style="font-size:11px;margin-top:4px">${esc(r.data.provider)} / ${esc(r.data.model)}</div>`;
    });
  };
})();

  /* ================= WIRE LOOP ================= */
  WD.renderers.loop = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading your brief…");
    const r = await api("/api/v1/loop");
    const d = (r.ok && r.data) || {};
    $("#content").innerHTML = `${WD.pageHead("loop")}
      <div class="hero"><div><div class="eyebrow">WIRE Loop · ${esc(d.date || "")}</div><h2>Your morning brief.</h2></div><div class="row"><button class="btn sm" id="loopRefresh">Refresh brief</button></div></div>
      <div class="panel"><pre class="out" style="white-space:pre-wrap">${esc(d.brief || "No brief yet.")}</pre></div>`;
    const btn = $("#loopRefresh");
    if (btn) btn.addEventListener("click", async () => {
      btn.disabled = true;
      const rr = await api("/api/v1/loop/refresh", { method: "POST", body: {} });
      btn.disabled = false;
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      const p = $("#content").querySelector("pre.out");
      if (p) p.textContent = (rr.data && rr.data.brief) || "";
      toast("Brief refreshed", "ok");
    });
  };

  /* ================= WIRE BRAIN ================= */
  WD.renderers.brain = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading brain notes…");
    const r = await api("/api/v1/brain");
    const notes = (r.ok && r.data && r.data.notes) || [];
    $("#content").innerHTML = `${WD.pageHead("brain")}
      <div class="panel">
        <h3>Add a note</h3>
        <p class="hint">Notes are saved per account. Owner can mark a note as shared for everyone.</p>
        <form class="stack" id="brainForm">
          <label class="field">Note <textarea name="content" rows="2" required placeholder="Our price is X"></textarea></label>
          <div class="row"><label class="field" style="flex:0"><input type="checkbox" name="shared"> Shared (owner only)</label><button class="btn sm" type="submit">Save note</button></div>
        </form>
      </div>
      <div class="panel">
        <h3>Search notes</h3>
        <div class="row"><input id="brainSearch" class="grow" placeholder="Search…"><button class="btn ghost sm" id="brainSearchBtn">Search</button></div>
      </div>
      <div class="panel">
        <h3>Notes (${notes.length})</h3>
        <div class="list" id="brainList">${notes.map((n) => `<div class="item"><div><div class="meta">${esc(n.content)}</div><div class="meta" style="font-size:11px">${n.shared ? "shared" : "private"} · ${esc(n.created_at)}</div></div><div class="actions"><button class="btn ghost sm" data-brainedit="${esc(n.id)}">Edit</button><button class="btn danger sm" data-braindel="${esc(n.id)}">Delete</button></div></div>`).join("") || `<div class="empty">No notes yet.</div>`}</div>
      </div>`;
    const form = $("#brainForm");
    if (form) form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = { content: fd.get("content"), shared: fd.get("shared") ? true : false };
      const rr = await api("/api/v1/brain", { method: "POST", body });
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      toast("Note saved", "ok"); WD.renderers.brain();
    });
    const doSearch = async () => {
      const q = ($("#brainSearch") && $("#brainSearch").value) || "";
      const rr = await api("/api/v1/brain?q=" + encodeURIComponent(q));
      const ns = (rr.ok && rr.data && rr.data.notes) || [];
      const list = $("#brainList");
      if (list) list.innerHTML = ns.map((n) => `<div class="item"><div><div class="meta">${esc(n.content)}</div><div class="meta" style="font-size:11px">${n.shared ? "shared" : "private"} · ${esc(n.created_at)}</div></div><div class="actions"><button class="btn ghost sm" data-brainedit="${esc(n.id)}">Edit</button><button class="btn danger sm" data-braindel="${esc(n.id)}">Delete</button></div></div>`).join("") || `<div class="empty">No notes.</div>`;
    };
    const sb = $("#brainSearchBtn");
    if (sb) sb.addEventListener("click", doSearch);
    $$("#brainList [data-braindel]").forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/brain/" + encodeURIComponent(b.dataset.braindel), { method: "DELETE", body: {} });
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      toast("Deleted", "ok"); WD.renderers.brain();
    }));
    $$("#brainList [data-brainedit]").forEach((b) => b.addEventListener("click", async () => {
      const newContent = prompt("Edit note:");
      if (newContent === null) return;
      const rr = await api("/api/v1/brain/" + encodeURIComponent(b.dataset.brainedit), { method: "PUT", body: { content: newContent } });
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      toast("Updated", "ok"); WD.renderers.brain();
    }));
  };

  /* ================= WIRE COUNCIL ================= */
  WD.renderers.council = async function () {
    if (!WD.needAuth()) return;
    $("#content").innerHTML = `${WD.pageHead("council")}
      <div class="panel">
        <h3>Convene council</h3>
        <p class="hint">Three reviewers (Security, Correctness, Simplicity) check your text, then a Chair merges them into a verdict with a score out of 10.</p>
        <form class="stack" id="councilForm">
          <label class="field">Text, code or plan <textarea name="text" rows="6" required placeholder="Paste here…"></textarea></label>
          <button class="btn" type="submit">Convene council</button>
        </form>
      </div>
      <div id="councilOut"></div>`;
    const form = $("#councilForm");
    if (form) form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const text = String(fd.get("text") || "").trim();
      if (!text) return;
      const out = $("#councilOut");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Convening…</span></div>`;
      const r = await api("/api/v1/council", { method: "POST", body: { text } });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc((r.error && r.error.message) || "Failed")}</pre>`; return toast((r.error && r.error.message) || "Failed", "err"); }
      const d = r.data || {};
      const reviewers = (d.reviewers || []).map((rv) => `<div class="panel" style="margin:6px 0"><strong>${esc(rv.role)}</strong><pre class="out" style="white-space:pre-wrap;margin-top:4px">${esc(rv.take)}</pre></div>`).join("");
      if (out) out.innerHTML = reviewers + `<div class="panel" style="margin-top:8px;background:var(--surface-2)"><strong>Chair verdict</strong><pre class="out" style="white-space:pre-wrap;margin-top:4px">${esc(d.verdict || "")}</pre></div>`;
    });
  };

  /* ================= WIRE PRIVATE ================= */
  WD.renderers.private = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Loading your keys…");
    const r = await api("/api/v1/private/key");
    const keys = (r.ok && r.data && r.data.keys) || [];
    $("#content").innerHTML = `${WD.pageHead("private")}
      <div class="panel">
        <h3>Your AI key</h3>
        <p class="hint">Add your own API key. Your requests will use it instead of the site key. The key is never shown again after saving.</p>
        <form class="stack" id="privateForm">
          <label class="field">API key <input name="key" type="password" required placeholder="sk-..."></label>
          <label class="field">Provider <select name="provider"><option value="">Auto-detect</option><option value="openrouter">OpenRouter</option><option value="openai">OpenAI</option><option value="groq">Groq</option><option value="gemini">Gemini</option><option value="anthropic">Anthropic</option></select></label>
          <div class="row"><button class="btn sm" type="submit">Save key</button></div>
        </form>
      </div>
      <div class="panel">
        <h3>Saved keys</h3>
        <div class="list">${keys.map((k) => `<div class="item"><div><strong>${esc(k.provider)}</strong><div class="meta">…${esc(k.hint)} ${k.enabled ? "active" : "disabled"}</div></div><div class="actions"><button class="btn ghost sm" data-privtest="${esc(k.provider)}">Test</button><button class="btn danger sm" data-privdel="${esc(k.provider)}">Remove</button></div></div>`).join("") || `<div class="empty">No keys saved. Using site key.</div>`}</div>
      </div>
      <div class="panel"><p class="muted" style="font-size:12px">Guests cannot add keys. Sign in to use your own key.</p></div>`;
    const form = $("#privateForm");
    if (form) form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const rr = await api("/api/v1/private/key", { method: "POST", body: { key: fd.get("key"), provider: fd.get("provider") } });
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      toast("Key saved (" + (rr.data && rr.data.provider) + ")", "ok"); WD.renderers.private();
    });
    $$("#content [data-privdel]").forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/private/key", { method: "DELETE", body: { provider: b.dataset.privdel } });
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      toast("Removed", "ok"); WD.renderers.private();
    }));
    $$("#content [data-privtest]").forEach((b) => b.addEventListener("click", async () => {
      const rr = await api("/api/v1/private/key/test", { method: "POST", body: { provider: b.dataset.privtest } });
      if (!rr.ok) return toast((rr.error && rr.error.message) || "Failed", "err");
      toast("Test OK: " + (rr.data && rr.data.model), "ok");
    }));
  };

// Tasks page reuses the assistant chat thread.
if (window.WD && WD.renderers && WD.renderers.assistant) { WD.renderers.tasks = WD.renderers.assistant; }
