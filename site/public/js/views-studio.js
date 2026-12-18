// Wire Desk 3.0 — Development Studio views: Projects, GitHub, Cloud Terminal.
(() => {
  "use strict";
  const WD = window.WD;
  const { $, $$, esc, fmt, time, ago, icon, api, toast, state, badge, md } = WD;

  /* ================= PROJECTS ================= */
  const ps = { project: null, files: [], activePath: null, dirty: false, verify: null, aiReview: null, aiLoading: false, projects: [] };

  WD.renderers.projects = async function (param) {
    if (!WD.needAuth()) return;
    WD.loading("Loading projects…");
    const listRes = await api("/api/v1/projects");
    if (!state.user) return;
    ps.projects = (listRes.ok && listRes.data && listRes.data.projects) || [];
    if (param) {
      const r = await api("/api/v1/projects/" + encodeURIComponent(param));
      if (r.ok && r.data) {
        const switching = !ps.project || ps.project.id !== r.data.project.id;
        ps.project = r.data.project;
        ps.files = r.data.files || [];
        if (switching) { ps.verify = null; ps.aiReview = null; ps.dirty = false; ps.activePath = null; }
        if (!ps.activePath || !ps.files.some((f) => f.path === ps.activePath)) {
          const main = ps.files.find((f) => f.path !== "README.md") || ps.files[0];
          ps.activePath = main ? main.path : null;
        }
      } else {
        toast(r.error.message || "Project not found", "err");
        ps.project = null; ps.files = []; ps.activePath = null;
      }
    } else {
      ps.project = null; ps.files = []; ps.activePath = null;
    }
    paintProjects();
  };

  function activeFile() { return ps.files.find((f) => f.path === ps.activePath) || null; }

  function paintProjects() {
    const c = $("#content");
    if (!c || state.view !== "projects") return;
    if (!ps.project) {
      const cards = ps.projects.map((p) => `<div class="item click" data-open-project="${esc(p.id)}">
          <div><div class="item-title">${esc(p.name)}</div><div class="meta">${esc(p.description || "No description")}</div><div class="meta">${esc(p.language)} · ${esc(p.branch || "main")} · ${esc(p.file_count ?? "—")} file(s) · updated ${esc(ago(p.updated_at))}</div></div>
          <span class="badge">${esc(p.language)}</span>
        </div>`).join("") || `<div class="empty">No projects yet. Create one to open the cloud editor.</div>`;
      c.innerHTML = `${WD.pageHead("projects")}
        <div class="notice">Projects live in your account database. The editor, file explorer, static checks and AI review work now. Full builds, tests and deploys need a connected sandbox or GitHub target.</div>
        <div class="grid cols-2">
          <div class="panel">
            <h3>Create a project</h3>
            <p class="hint">Starts with a README and a starter file for the language you pick.</p>
            <form class="stack" id="projectForm">
              <div class="row">
                <label class="field">Name<input name="name" required placeholder="wire-api" maxlength="80"></label>
                <label class="field">Language<select name="language"><option>TypeScript</option><option>JavaScript</option><option>Python</option><option>Rust</option><option>Go</option><option>HTML</option></select></label>
              </div>
              <label class="field">Description <span class="opt">(optional)</span><input name="description" placeholder="Small API for scoped scans" maxlength="300"></label>
              <div class="row">
                <label class="field">Branch<input name="branch" value="main" maxlength="60"></label>
                <label class="field">GitHub repo <span class="opt">(optional)</span><input name="github_repo" placeholder="owner/repo" maxlength="120"></label>
              </div>
              <button class="btn" type="submit">Create project</button>
            </form>
          </div>
          <div class="panel">
            <div class="panel-head"><h3>Your projects</h3><span class="dim" style="font-size:12px">${ps.projects.length} project(s)</span></div>
            <div class="list">${cards}</div>
          </div>
        </div>`;
      $("#projectForm").addEventListener("submit", async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const r = await api("/api/v1/projects", { method: "POST", body: { name: fd.get("name"), description: fd.get("description"), language: fd.get("language"), branch: fd.get("branch"), github_repo: fd.get("github_repo") } });
        if (!r.ok) return toast(r.error.message, "err");
        toast("Project created", "ok");
        WD.navigate("projects", r.data.project.id);
      });
      $$("[data-open-project]").forEach((el) => el.addEventListener("click", () => WD.navigate("projects", el.dataset.openProject)));
      return;
    }
    const p = ps.project;
    const file = activeFile();
    const tree = ps.files.map((f) => `<div class="tree-item ${f.path === ps.activePath ? "active" : ""}" data-file="${esc(f.path)}" role="button" tabindex="0">${icon("file", 14)}<span style="flex:1;overflow:hidden;text-overflow:ellipsis">${esc(f.path)}</span>${f.path !== "README.md" ? `<span class="x" data-delfile="${esc(f.path)}" title="Delete file">×</span>` : ""}</div>`).join("") || `<div class="muted" style="font-size:12px">No files yet.</div>`;
    const verifyHtml = ps.verify
      ? `<div class="stack"><div class="row between"><span class="badge warn">${esc(ps.verify.mode)}</span><span class="dim" style="font-size:11px">${esc(ago(ps.verify.checked_at))}</span></div><div><strong>${esc(ps.verify.summary)}</strong></div><div class="meta">${esc(ps.verify.files)} file(s) · ${esc(ps.verify.lines)} line(s)</div>${(ps.verify.issues || []).length ? `<div class="findings">${ps.verify.issues.map((i) => `<div class="finding ${esc(SEV(i.severity))}"><div class="row between"><strong>${esc(i.message)}</strong>${badge(i.severity)}</div><span>${esc(i.path)}${i.line ? " · line " + i.line : ""}</span>${i.fix ? `<span><strong>Fix:</strong> ${esc(i.fix)}</span>` : ""}</div>`).join("")}</div>` : ""}<div class="dim" style="font-size:11px">${esc(ps.verify.note || "")}</div></div>`
      : `<div class="muted" style="font-size:12px">Run Verify to check all files with static checks.</div>`;
    const aiHtml = ps.aiLoading
      ? `<div class="row"><span class="spinner"></span><span class="muted">Asking the assistant…</span></div>`
      : ps.aiReview ? `<div class="bubble" style="background:transparent;border:0;padding:0">${md(ps.aiReview)}</div>` : `<div class="muted" style="font-size:12px">Select a file and choose Ask AI for a focused review with concrete fixes.</div>`;
    c.innerHTML = `${WD.pageHead("projects", `<button class="btn ghost sm" id="backProjects">${icon("chevron", 13)} All projects</button>`)}
      <div class="studio">
        <div class="panel" style="padding:12px">
          <div style="font-weight:650;margin-bottom:2px;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</div>
          <div class="meta dim" style="font-size:11px;margin-bottom:10px">${esc(p.language)} · ${esc(p.branch || "main")}${p.github_repo ? " · " + esc(p.github_repo) : ""}</div>
          <div class="tree" id="fileTree">${tree}</div>
          <form class="row" id="newFileForm" style="margin-top:10px">
            <input name="path" placeholder="src/new-file.ts" required aria-label="New file path" style="min-width:0">
            <button class="btn sm ghost" type="submit">${icon("plus", 12)}</button>
          </form>
        </div>
        <div class="panel flush">
          <div class="editor-wrap">
            <div class="editor-bar">
              <span class="path">${file ? esc(file.path) : "No file selected"}</span>
              <span class="badge warn ${ps.dirty ? "" : "hidden"}" id="dirtyBadge">unsaved</span>
              <button class="btn sm" id="saveFile" ${file ? "" : "disabled"}>${icon("save", 13)} Save</button>
              <button class="btn ghost sm" id="verifyBtn">${icon("check", 13)} Verify</button>
              <button class="btn ghost sm" id="deployBtn">${icon("rocket", 13)} Deploy</button>
              <button class="btn ghost sm" id="aiReviewBtn" ${file ? "" : "disabled"}>${icon("sparkles", 13)} Ask AI</button>
            </div>
            <textarea class="editor" id="editor" spellcheck="false" placeholder="Select a file to edit…" ${file ? "" : "disabled"}>${file ? esc(file.content || "") : ""}</textarea>
          </div>
        </div>
        <div class="studio-side stack">
          <div class="panel"><h3 style="margin-bottom:10px">Checks</h3><div id="verifyOut">${verifyHtml}</div></div>
          <div class="panel"><h3 style="margin-bottom:10px">AI review</h3><div id="aiRevOut">${aiHtml}</div></div>
          <div class="panel">
            <h3 style="margin-bottom:8px">Project</h3>
            <div class="kv"><div class="k">Files</div><div>${ps.files.length}</div><div class="k">Updated</div><div>${esc(ago(p.updated_at))}</div><div class="k">Repo</div><div>${p.github_repo ? `<a href="https://github.com/${esc(p.github_repo)}" target="_blank" rel="noopener">${esc(p.github_repo)}</a>` : "<span class='dim'>not linked</span>"}</div></div>
            <button class="btn danger sm" id="delProject" style="margin-top:12px">Delete project</button>
          </div>
        </div>
      </div>`;
    const ed = $("#editor");
    if (ed && file) {
      ed.addEventListener("input", () => {
        file.content = ed.value;
        ps.dirty = true;
        const b = $("#dirtyBadge"); if (b) b.classList.remove("hidden");
      });
    }
    const saveFile = async () => {
      const f = activeFile();
      if (!f) return;
      const r = await api("/api/v1/projects/" + encodeURIComponent(p.id) + "/files", { method: "PUT", body: { path: f.path, content: ed ? ed.value : f.content } });
      if (!r.ok) return toast(r.error.message, "err");
      f.content = ed ? ed.value : f.content;
      ps.dirty = false;
      const b = $("#dirtyBadge"); if (b) b.classList.add("hidden");
      toast("Saved " + f.path, "ok");
    };
    WD.saveActiveFile = () => { if (ps.project && ps.dirty) saveFile(); };
    $("#backProjects").addEventListener("click", () => WD.navigate("projects"));
    $("#saveFile").addEventListener("click", saveFile);
    $("#fileTree").addEventListener("click", async (e) => {
      const del = e.target.closest("[data-delfile]");
      if (del) {
        e.stopPropagation();
        const r = await api("/api/v1/projects/" + encodeURIComponent(p.id) + "/files?path=" + encodeURIComponent(del.dataset.delfile), { method: "DELETE" });
        if (!r.ok) return toast(r.error.message, "err");
        ps.files = ps.files.filter((f) => f.path !== del.dataset.delfile);
        if (ps.activePath === del.dataset.delfile) ps.activePath = ps.files[0] ? ps.files[0].path : null;
        toast("File deleted"); paintProjects();
        return;
      }
      const item = e.target.closest("[data-file]");
      if (!item) return;
      if (ps.dirty && !window.confirm("Discard unsaved changes in " + ps.activePath + "?")) return;
      ps.dirty = false; ps.activePath = item.dataset.file; ps.aiReview = null;
      paintProjects();
    });
    $("#newFileForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const path = String(new FormData(e.target).get("path") || "").trim().replace(/^\/+/, "");
      if (!path) return;
      const r = await api("/api/v1/projects/" + encodeURIComponent(p.id) + "/files", { method: "PUT", body: { path, content: "" } });
      if (!r.ok) return toast(r.error.message, "err");
      const existing = ps.files.find((f) => f.path === path);
      if (existing) existing.content = ""; else ps.files.push({ path, content: "", updated_at: new Date().toISOString() });
      ps.files.sort((a, b) => a.path.localeCompare(b.path));
      ps.activePath = path; ps.dirty = false; ps.aiReview = null;
      paintProjects();
    });
    $("#verifyBtn").addEventListener("click", async () => {
      if (ps.dirty) await saveFile();
      const out = $("#verifyOut");
      if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Running static checks…</span></div>`;
      const r = await api("/api/v1/projects/" + encodeURIComponent(p.id) + "/verify", { method: "POST", body: {} });
      if (!r.ok) { if (out) out.innerHTML = `<pre class="out">${esc(fmt(r.error))}</pre>`; return toast(r.error.message, "err"); }
      ps.verify = r.data;
      paintProjects();
      toast("Verify: " + r.data.summary, "ok");
    });
    $("#deployBtn").addEventListener("click", async () => {
      const r = await api("/api/v1/projects/" + encodeURIComponent(p.id) + "/deploy", { method: "POST", body: {} });
      if (!r.ok) {
        if (r.error.code === "CONFIGURATION_REQUIRED") {
          toast("Deploy target is not connected", "info");
          if (ps.verify === null) ps.verify = null;
          const out = $("#verifyOut");
          if (out) out.innerHTML = `<div class="notice warn"><strong>Deploy not connected.</strong> ${esc(r.error.message)} <a href="#/github">Open GitHub</a></div>`;
          return;
        }
        return toast(r.error.message, "err");
      }
      toast("Deploy started", "ok");
    });
    $("#aiReviewBtn").addEventListener("click", async () => {
      const f = activeFile();
      if (!f) return;
      if (ps.dirty) await saveFile();
      const content = (ed ? ed.value : f.content || "").slice(0, 5000);
      ps.aiLoading = true; ps.aiReview = null;
      const out = $("#aiRevOut"); if (out) out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Asking the assistant…</span></div>`;
      const r = await api("/api/v1/ai/chat", { method: "POST", body: { message: `Review this ${p.language} file \`${f.path}\` from project "${p.name}". List bugs, security risks and concrete fixes. Be concise.\n\n\`\`\`\n${content}\n\`\`\`` } });
      ps.aiLoading = false;
      if (!r.ok) { ps.aiReview = null; if (out) out.innerHTML = `<div class="muted">${esc(r.error.message)}</div>`; return toast(r.error.message, "err"); }
      ps.aiReview = r.data.reply.content;
      if (out) out.innerHTML = `<div class="bubble" style="background:transparent;border:0;padding:0">${md(ps.aiReview)}</div>`;
      const mode = r.data.mode === "live" ? "live model" : "built-in mode";
      toast("AI review ready (" + mode + ")", "ok");
    });
    $("#delProject").addEventListener("click", async () => {
      if (!window.confirm("Delete project " + p.name + " and all its files?")) return;
      const r = await api("/api/v1/projects/" + encodeURIComponent(p.id), { method: "DELETE" });
      if (!r.ok) return toast(r.error.message, "err");
      toast("Project deleted");
      WD.navigate("projects");
    });
  }
  function SEV(s) { const v = String(s || "").toLowerCase(); return v === "high" || v === "critical" ? "high" : v === "medium" ? "medium" : "low"; }

  /* ================= GITHUB ================= */
  WD.renderers.github = async function (param) {
    if (!WD.needAuth()) return;
    WD.loading("Checking GitHub connection…");
    const st = await api("/api/v1/github/status");
    if (!state.user) return;
    if (!st.ok) { $("#content").innerHTML = `${WD.pageHead("github")}<div class="notice warn">${esc(st.error.message)}</div>`; return; }
    if (!st.data.configured) {
      $("#content").innerHTML = `${WD.pageHead("github")}
        <div class="panel">
          <div class="row" style="margin-bottom:10px">${badge("configuration_required")}<span class="badge">server-side token</span></div>
          <h3>Connect GitHub</h3>
          <p class="hint">GitHub is not connected yet. Wire Desk never asks for your GitHub password. It uses a server-side token that you store in Sites → Secrets.</p>
          <ol style="color:var(--text-2);font-size:13px;line-height:1.8;padding-left:20px">
            <li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → Fine-grained tokens</a>.</li>
            <li>Give the token read access to <strong>Contents</strong>, <strong>Issues</strong> and <strong>Pull requests</strong> (write only if you want pull request creation).</li>
            <li>In Freebuff open <strong>Sites → Secrets</strong> (production) and add <code>GITHUB_TOKEN</code>.</li>
            <li>Wait for the secret to apply, then reload this page.</li>
          </ol>
          <div class="notice">After you connect: browse repositories, branches, commits and issues, then open pull requests with a reviewable diff. Wire Desk never overwrites code without authorization.</div>
        </div>`;
      return;
    }
    const reposRes = await api("/api/v1/github/repos");
    if (!reposRes.ok) { $("#content").innerHTML = `${WD.pageHead("github")}<div class="notice warn">${esc(reposRes.error.message)}</div>`; return; }
    const repos = reposRes.data.repos || [];
    let detailRes = null;
    if (param && param.includes("/")) detailRes = await api("/api/v1/github/repos/" + param.split("/").map(encodeURIComponent).join("/"));
    const repoList = repos.map((r) => `<div class="item click" data-repo="${esc(r.full_name)}"><div><div class="item-title">${esc(r.full_name)} ${r.private ? `<span class="badge">private</span>` : ""}</div><div class="meta">${esc(r.description || "No description")}</div><div class="meta">${esc(r.language || "—")} · updated ${esc(ago(r.updated_at))}</div></div>${icon("chevron", 15)}</div>`).join("") || `<div class="empty">No repositories found for this token.</div>`;
    let detail = `<div class="empty">Select a repository to see branches, commits, issues and open a pull request.</div>`;
    if (detailRes && detailRes.ok) {
      const d = detailRes.data, repo = d.repo || {};
      detail = `<div class="stack">
        <div class="row between"><div><div class="item-title">${esc(repo.full_name)}</div><div class="meta">${esc(repo.description || "")}</div></div><a class="btn ghost sm" href="${esc(repo.html_url || "#")}" target="_blank" rel="noopener">${icon("external", 13)} Open on GitHub</a></div>
        <div class="row"><span class="badge">branch ${esc(repo.default_branch || "main")}</span><span class="badge">${esc(repo.stars ?? 0)} stars</span><span class="badge">${esc(repo.open_issues ?? 0)} open issues</span>${repo.private ? `<span class="badge">private</span>` : ""}</div>
        <div><div class="eyebrow">Branches</div><div class="row">${(d.branches || []).map((b) => `<span class="badge">${esc(b)}</span>`).join("") || `<span class="muted">None</span>`}</div></div>
        <div><div class="eyebrow">Recent commits</div><div class="list">${(d.commits || []).map((c) => `<div class="item"><div><div class="item-title">${esc(c.message)}</div><div class="meta"><code>${esc(String(c.sha).slice(0, 8))}</code> · ${esc(c.author || "")} · ${esc(ago(c.date))}</div></div></div>`).join("") || `<div class="muted">No commits.</div>`}</div></div>
        <div><div class="eyebrow">Open issues</div><div class="list">${(d.issues || []).map((it) => `<div class="item"><div><div class="item-title">#${esc(it.number)} ${esc(it.title)}</div><div class="meta">${esc(it.user || "")} · ${esc(it.state)}</div></div><a href="${esc(it.html_url)}" target="_blank" rel="noopener">Open</a></div>`).join("") || `<div class="muted">No open issues.</div>`}</div></div>
        <form class="stack" id="prForm" style="border-top:1px solid var(--border);padding-top:12px">
          <div class="eyebrow">Open a pull request</div>
          <label class="field">Title<input name="title" required placeholder="Fix scope check on scan targets" maxlength="160"></label>
          <div class="row"><label class="field">Head branch<input name="head" required placeholder="feature/scope-fix"></label><label class="field">Base branch<input name="base" value="${esc(repo.default_branch || "main")}"></label></div>
          <label class="field">Description<textarea name="body" rows="3" placeholder="What changed and why."></textarea></label>
          <button class="btn" type="submit">Open pull request</button>
          <div id="prOut"></div>
        </form>
      </div>`;
    }
    $("#content").innerHTML = `${WD.pageHead("github")}
      <div class="grid cols-2">
        <div class="panel"><div class="panel-head"><h3>Repositories</h3><span class="badge ok">connected</span></div><div class="list">${repoList}</div></div>
        <div class="panel"><h3>Repository</h3><div id="ghDetail">${detail}</div></div>
      </div>`;
    $$("[data-repo]").forEach((el) => el.addEventListener("click", () => WD.navigate("github", el.dataset.repo)));
    const prForm = $("#prForm");
    if (prForm) prForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const out = $("#prOut"); out.innerHTML = `<div class="row"><span class="spinner"></span><span class="muted">Opening pull request…</span></div>`;
      const r = await api("/api/v1/github/pull", { method: "POST", body: { repo: param, title: fd.get("title"), head: fd.get("head"), base: fd.get("base"), body: fd.get("body") } });
      if (!r.ok) { out.innerHTML = `<div class="notice warn">${esc(r.error.message)}</div>`; return toast(r.error.message, "err"); }
      out.innerHTML = `<div class="notice ok"><strong>Pull request #${esc(r.data.pull.number)} opened.</strong> <a href="${esc(r.data.pull.html_url)}" target="_blank" rel="noopener">Open on GitHub</a></div>`;
      toast("Pull request opened", "ok");
    });
  };

  /* ================= CLOUD TERMINAL ================= */
  WD.renderers.terminal = async function () {
    if (!WD.needAuth()) return;
    WD.loading("Checking sandbox…");
    const h = await api("/api/v1/health/detailed");
    if (!state.user) return;
    const check = ((h.ok && h.data && h.data.checks) || []).find((c) => c.id === "sandbox") || { status: "configuration_required", detail: "No sandbox service is connected." };
    const connected = check.status === "online";
    $("#content").innerHTML = `${WD.pageHead("terminal")}
      <div class="status-card ${esc(check.status)}">
        <div class="si">${icon("terminal", 17)}</div>
        <div><div class="sc-name">Cloud sandbox ${badge(check.status)}</div><div class="sc-detail">${esc(check.detail)}</div></div>
      </div>
      <div class="panel">
        <h3>Isolated command box</h3>
        <p class="hint">Wire Desk never exposes the main application server to arbitrary shell commands. Commands run only in a separate sandbox with timeouts, cancellation and resource limits.</p>
        <div class="term" aria-label="Terminal status">$ wire status
${connected ? "sandbox: online" : "sandbox: not connected"}
$ echo $SANDBOX_URL
${connected ? "(set)" : "(empty)"}
$ _</div>
        ${connected ? "" : `<div class="stack" style="margin-top:14px">
          <div class="eyebrow">To turn this on</div>
          <ol style="color:var(--text-2);font-size:13px;line-height:1.8;padding-left:20px;margin:0">
            <li>Deploy a separate isolated sandbox worker (for example on Cloudflare Containers, E2B or Daytona).</li>
            <li>Save its endpoint as <code>SANDBOX_URL</code> in <strong>Sites → Secrets</strong>. Keep the sandbox token server-side too.</li>
            <li>Reload this page. Health will show <em>online</em>.</li>
          </ol>
          <div class="notice">Until a sandbox is connected, use <a href="#/projects">Projects → Verify</a> for static checks and <a href="#/code">Code Review</a> for snippet review. Both are real and work now.</div>
        </div>`}
      </div>`;
  };
})();
