/* NUME web client (Phase 17). Zero-dependency, accessible, hash-routed SPA. */
"use strict";

const app = document.getElementById("main");
const toasts = document.getElementById("toasts");
const navAuth = document.getElementById("nav-auth");
let user = null;

function esc(value) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function toast(message, kind) {
  const el = document.createElement("div");
  el.className = "toast" + (kind ? " " + kind : "");
  el.textContent = message;
  toasts.appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

async function api(path, options) {
  const opts = options || {};
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) {
    const message = data && data.error ? data.error.message : "Request failed (" + res.status + ")";
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

function when(dateValue) {
  const then = new Date(dateValue);
  const seconds = Math.max(1, Math.round((Date.now() - then.getTime()) / 1000));
  if (seconds < 3600) return Math.round(seconds / 60) + "m ago";
  if (seconds < 86400) return Math.round(seconds / 3600) + "h ago";
  return Math.round(seconds / 86400) + "d ago";
}

function renderNav() {
  if (user) {
    navAuth.innerHTML =
      "<span class=\"meta\">@" + esc(user.username) + "</span>" +
      '<button class="btn btn-ghost" id="logout-btn">Log out</button>';
    document.getElementById("logout-btn").addEventListener("click", async () => {
      await api("/api/v1/auth/logout", { method: "POST" });
      user = null;
      renderNav();
      location.hash = "#/";
      route();
    });
  } else {
    navAuth.innerHTML =
      '<a class="btn btn-ghost" href="#/login">Log in</a>' +
      '<a class="btn btn-primary" href="#/register">Join NUME</a>';
  }
}

function focusMain() {
  const heading = app.querySelector("h1");
  if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus(); }
  else app.focus();
}

async function viewFeed() {
  app.innerHTML = '<h1>Latest</h1><div id="feed-list" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  let data;
  try {
    data = await api("/api/v1/feeds/latest?limit=25");
  } catch (err) {
    app.querySelector("#feed-list").innerHTML = '<p class="empty">Could not load the feed.</p>';
    return;
  }
  const list = app.querySelector("#feed-list");
  list.setAttribute("aria-busy", "false");
  const posts = data.posts || [];
  if (posts.length === 0) {
    list.innerHTML = '<p class="empty">Nothing here yet. Be the first to post.</p>';
    return;
  }
  list.innerHTML = posts.map((p) =>
    "<article class=\"card\">" +
      "<h2><a href=\"#/post/" + esc(p.id) + "\">" + esc(p.title) + "</a></h2>" +
      '<div class="meta">' +
        "<span class=\"score\">" + esc(p.score ?? 0) + " points</span>" +
        "<span>by @" + esc(p.author ?? p.authorId ?? "unknown") + "</span>" +
        "<span>in " + esc(p.community ?? p.communitySlug ?? "") + "</span>" +
        "<span>" + esc(when(p.publishedAt || p.createdAt)) + "</span>" +
        "<span>" + esc(p.commentCount ?? 0) + " comments</span>" +
      "</div>" +
    "</article>"
  ).join("");
}

async function viewCommunities() {
  app.innerHTML = '<h1>Communities</h1><div id="community-list" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  let data;
  try {
    data = await api("/api/v1/communities?limit=50");
  } catch (err) {
    app.querySelector("#community-list").innerHTML = '<p class="empty">Could not load communities.</p>';
    return;
  }
  const list = app.querySelector("#community-list");
  list.setAttribute("aria-busy", "false");
  const rows = data.communities || [];
  if (rows.length === 0) {
    list.innerHTML = '<p class="empty">No communities yet.</p>';
    return;
  }
  list.innerHTML = rows.map((c) =>
    "<article class=\"card\">" +
      "<h2><a href=\"#/c/" + esc(c.slug) + "\">c/" + esc(c.slug) + "</a></h2>" +
      "<p>" + esc(c.description || c.name || "") + "</p>" +
      '<div class="meta"><span>' + esc(c.memberCount ?? 0) + " members</span></div>" +
      "<p><button class=\"btn\" data-join=\"" + esc(c.slug) + "\">Join</button></p>" +
    "</article>"
  ).join("");
  list.querySelectorAll("[data-join]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!user) { toast("Log in to join communities.", "error"); return; }
      try {
        await api("/api/v1/communities/" + btn.dataset.join + "/join", { method: "POST" });
        toast("Joined c/" + btn.dataset.join, "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
}

async function viewPost(id) {
  app.innerHTML = '<p class="empty">Loading\u2026</p>';
  let post;
  try {
    post = await api("/api/v1/posts/" + encodeURIComponent(id));
  } catch (err) {
    app.innerHTML = '<p class="empty">Post not found.</p>';
    return;
  }
  const p = post.post || post;
  let comments = { comments: [] };
  try { comments = await api("/api/v1/posts/" + encodeURIComponent(id) + "/comments"); } catch { /* none */ }
  const tree = comments.comments || [];
  app.innerHTML =
    "<article class=\"card\">" +
      "<h1>" + esc(p.title) + "</h1>" +
      '<div class="meta">' +
        "<span class=\"score\">" + esc(p.score ?? 0) + " points</span>" +
        "<span>by @" + esc(p.author ?? p.authorId ?? "unknown") + "</span>" +
        "<span>" + esc(when(p.publishedAt || p.createdAt)) + "</span>" +
      "</div>" +
      (p.body ? '<p class="comment-body">' + esc(p.body) + "</p>" : "") +
      (p.url ? '<p><a href="' + esc(p.url) + '" rel="noopener noreferrer nofollow">' + esc(p.url) + "</a></p>" : "") +
      '<div class="meta"><a href="#/draft/' + esc(p.id || id) + '">Edit draft (collaborative)</a></div>' +
      '<div class="meta" style="margin-top:10px">' +
        '<button class="btn btn-vote" data-vote="1" aria-label="Upvote">\u25b2</button>' +
        '<button class="btn btn-vote" data-vote="-1" aria-label="Downvote">\u25bc</button>' +
      "</div>" +
    "</article>" +
    '<section aria-label="Comments"><h2>Comments</h2><form id="comment-form" class="stack">' +
      '<label for="comment-body">Add a comment<textarea id="comment-body" required></textarea></label>' +
      '<button class="btn btn-primary" type="submit">Comment</button></form><div id="comment-list"></div></section>';
  const list = app.querySelector("#comment-list");
  list.innerHTML = tree.length === 0
    ? '<p class="empty">No comments yet.</p>'
    : tree.map((c) =>
        "<div class=\"comment\">" +
          '<div class="meta"><span>@' + esc(c.author ?? c.authorId ?? "unknown") + "</span><span>" + esc(when(c.createdAt)) + "</span></div>" +
          '<p class="comment-body">' + esc(c.body) + "</p>" +
        "</div>"
      ).join("");
  app.querySelectorAll("[data-vote]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!user) { toast("Log in to vote.", "error"); return; }
      try {
        await api("/api/v1/posts/" + encodeURIComponent(id) + "/vote", { method: "POST", body: { value: Number(btn.dataset.vote) } });
        toast("Vote recorded.", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
  app.querySelector("#comment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user) { toast("Log in to comment.", "error"); return; }
    const body = document.getElementById("comment-body").value;
    try {
      await api("/api/v1/posts/" + encodeURIComponent(id) + "/comments", { method: "POST", body: { body } });
      toast("Comment posted.", "success");
      route();
    } catch (err) {
      toast(err.message, "error");
    }
  });
  focusMain();
}

async function viewSubmit() {
  if (!user) { app.innerHTML = '<h1>Submit</h1><p class="empty"><a href="#/login">Log in</a> to post.</p>'; return; }
  let communities = [];
  try {
    const data = await api("/api/v1/communities?limit=100");
    communities = data.communities || [];
  } catch { /* handled below */ }
  app.innerHTML =
    "<h1>Submit a post</h1>" +
    '<form id="submit-form" class="stack">' +
      '<label for="community">Community<select id="community" required>' +
        communities.map((c) => '<option value="' + esc(c.slug) + '">c/' + esc(c.slug) + "</option>").join("") +
      "</select></label>" +
      '<label for="title">Title<input id="title" required maxlength="300" /></label>' +
      '<label for="body">Body<textarea id="body" placeholder="Optional"></textarea></label>' +
      '<button class="btn btn-primary" type="submit">Publish</button>' +
    "</form>";
  if (communities.length === 0) {
    toast("Join or create a community first.", "error");
  }
  app.querySelector("#submit-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const slug = document.getElementById("community").value;
    const payload = { type: "text", title: document.getElementById("title").value, body: document.getElementById("body").value };
    try {
      const created = await api("/api/v1/communities/" + encodeURIComponent(slug) + "/posts", { method: "POST", body: payload });
      toast("Published.", "success");
      location.hash = "#/post/" + (created.postId || created.id || "");
    } catch (err) {
      toast(err.message, "error");
    }
  });
  focusMain();
}

function viewLogin() {
  app.innerHTML =
    "<h1>Log in</h1>" +
    '<form id="login-form" class="stack">' +
      '<label for="identifier">Email or username<input id="identifier" required autocomplete="username" /></label>' +
      '<label for="password">Password<input id="password" type="password" required autocomplete="current-password" /></label>' +
      '<label for="totp">MFA code (if enabled)<input id="totp" inputmode="numeric" autocomplete="one-time-code" /></label>' +
      '<button class="btn btn-primary" type="submit">Log in</button>' +
      '<p class="meta">No account? <a href="#/register">Join NUME</a></p>' +
    "</form>";
  app.querySelector("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = {
      identifier: document.getElementById("identifier").value,
      password: document.getElementById("password").value,
    };
    const totp = document.getElementById("totp").value.trim();
    if (totp) body.totpCode = totp;
    try {
      const result = await api("/api/v1/auth/login", { method: "POST", body });
      user = result.user;
      renderNav();
      toast("Welcome back, @" + user.username + ".", "success");
      location.hash = "#/";
    } catch (err) {
      toast(err.message, "error");
    }
  });
  focusMain();
}

async function solvePow() {
  const challenge = await api("/api/v1/auth/pow-challenge");
  const prefix = "0".repeat(challenge.difficulty);
  const encoder = new TextEncoder();
  for (let nonce = 0; nonce < 100000000; nonce++) {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(challenge.challenge + ":" + nonce));
    const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex.startsWith(prefix)) return { challenge: challenge.challenge, nonce: String(nonce) };
  }
  return null;
}

function viewRegister() {
  app.innerHTML =
    "<h1>Join NUME</h1>" +
    '<form id="register-form" class="stack">' +
      '<label for="email">Email<input id="email" type="email" required autocomplete="email" /></label>' +
      '<label for="username">Username (3-20 chars)<input id="username" required pattern="[A-Za-z0-9_]{3,20}" autocomplete="username" /></label>' +
      '<label for="password">Password<input id="password" type="password" required minlength="12" autocomplete="new-password" /></label>' +
      '<button class="btn btn-primary" type="submit">Create account</button>' +
      '<p class="meta">Already a member? <a href="#/login">Log in</a></p>' +
    "</form>";
  app.querySelector("#register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = {
      email: document.getElementById("email").value,
      username: document.getElementById("username").value,
      password: document.getElementById("password").value,
    };
    try {
      let pow = null;
      try {
        const status = await api("/api/v1/auth/pow-status");
        if (status.required) {
          pow = await solvePow();
          if (!pow) { toast("Proof-of-work unavailable, please retry.", "error"); return; }
        }
      } catch { /* server without PoW */ }
      if (pow) body.pow = pow;
      const result = await api("/api/v1/auth/register", { method: "POST", body });
      if (result.verificationToken) {
        // Development convenience only; production sends the link by email.
        try { await api("/api/v1/auth/verify-email?token=" + encodeURIComponent(result.verificationToken)); } catch { /* email link still valid */ }
      }
      toast("Account created. Check your email to verify, then log in.", "success");
      location.hash = "#/login";
    } catch (err) {
      toast(err.message, "error");
    }
  });
  focusMain();
}

async function viewNotifications() {
  if (!user) { app.innerHTML = '<h1>Notifications</h1><p class="empty"><a href="#/login">Log in</a> to see notifications.</p>'; return; }
  app.innerHTML = '<h1>Notifications</h1><div id="notif-list" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  let data;
  try {
    data = await api("/api/v1/me/notifications?limit=50");
  } catch (err) {
    app.querySelector("#notif-list").innerHTML = '<p class="empty">Could not load notifications.</p>';
    return;
  }
  const list = app.querySelector("#notif-list");
  list.setAttribute("aria-busy", "false");
  const rows = data.notifications || [];
  if (rows.length === 0) {
    list.innerHTML = '<p class="empty">You are all caught up.</p>';
    return;
  }
  list.innerHTML = rows.map((n) =>
    "<div class=\"card\" data-id=\"" + esc(n.id) + "\">" +
      "<p>" + esc(n.body || n.type || "Notification") + "</p>" +
      '<div class="meta"><span>' + esc(when(n.createdAt)) + "</span>" + (n.read ? "<span>read</span>" : '<button class="btn btn-vote" data-read="' + esc(n.id) + '">Mark read</button>') + "</div>" +
    "</div>"
  ).join("");
  list.querySelectorAll("[data-read]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await api("/api/v1/me/notifications/read", { method: "POST", body: { ids: [btn.dataset.read] } });
        route();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
  focusMain();
}

async function viewProfile(username) {
  app.innerHTML = '<p class="empty">Loading\u2026</p>';
  let profile;
  try {
    profile = await api("/api/v1/users/" + encodeURIComponent(username));
  } catch (err) {
    app.innerHTML = '<p class="empty">User not found.</p>';
    return;
  }
  app.innerHTML =
    "<h1>@" + esc(profile.username) + "</h1>" +
    '<div class="card">' +
      (profile.displayName ? "<p><strong>" + esc(profile.displayName) + "</strong></p>" : "") +
      (profile.bio ? '<p class="comment-body">' + esc(profile.bio) + "</p>" : "") +
      '<p class="meta">Member since ' + esc(profile.memberSince ? new Date(profile.memberSince).toDateString() : "unknown") + "</p>" +
    "</div>";
  focusMain();
}

function replicaId() {
  let id = null;
  try { id = localStorage.getItem("nume_replica_id"); } catch { /* storage unavailable */ }
  if (!id) {
    id = "web-" + Math.random().toString(36).slice(2, 10);
    try { localStorage.setItem("nume_replica_id", id); } catch { /* ignore */ }
  }
  return id;
}

function localLamport(postId) {
  try { return Number(localStorage.getItem("nume_lamport_" + postId) || "0"); } catch { return 0; }
}

function saveLamport(postId, lamport) {
  try { localStorage.setItem("nume_lamport_" + postId, String(lamport)); } catch { /* ignore */ }
}

// Phase 27: full-text + vector search across every entity (Phase 8/19 API).
async function viewSearch(q) {
  app.innerHTML =
    "<h1>Search</h1>" +
    '<form id="search-form" class="stack">' +
      '<label for="search-q">Search NUME<input id="search-q" type="search" value="' + esc(q) + '" placeholder="Posts, comments, communities, people" /></label>' +
      '<button class="btn btn-primary" type="submit">Search</button>' +
    "</form>" +
    '<div id="search-results" aria-busy="' + (q ? "true" : "false") + '">' + (q ? '<p class="empty">Loading\u2026</p>' : "") + "</div>";
  app.querySelector("#search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = document.getElementById("search-q").value.trim();
    location.hash = value ? "#/search?q=" + encodeURIComponent(value) : "#/search";
  });
  if (q) {
    let data;
    try {
      data = await api("/api/v1/search?q=" + encodeURIComponent(q) + "&type=all&limit=5");
    } catch (err) {
      app.querySelector("#search-results").innerHTML = '<p class="empty">' + esc(err.message) + "</p>";
      focusMain();
      return;
    }
    const results = app.querySelector("#search-results");
    results.setAttribute("aria-busy", "false");
    const posts = data.posts || [];
    const comments = data.comments || [];
    const communities = data.communities || [];
    const users = data.users || [];
    if (posts.length + comments.length + communities.length + users.length === 0) {
      results.innerHTML = '<p class="empty">No results for "' + esc(q) + '".</p>';
      focusMain();
      return;
    }
    let html = "";
    if (posts.length) {
      html += "<h2>Posts</h2>" + posts.map((p) =>
        '<article class="card"><h3><a href="#/post/' + esc(p.id) + '">' + esc(p.title) + "</a></h3>" +
        '<div class="meta"><span class="score">' + esc(p.score ?? 0) + " points</span><span>by @" + esc(p.author ?? p.authorId ?? "unknown") + "</span></div></article>"
      ).join("");
    }
    if (comments.length) {
      html += "<h2>Comments</h2>" + comments.map((c) =>
        '<div class="comment"><p class="comment-body">' + esc(c.body ?? c.content ?? "") + "</p>" +
        (c.postId ? '<div class="meta"><a href="#/post/' + esc(c.postId) + '">View thread</a></div>' : "") + "</div>"
      ).join("");
    }
    if (communities.length) {
      html += "<h2>Communities</h2>" + communities.map((c) =>
        '<article class="card"><h3><a href="#/c/' + esc(c.slug) + '">c/' + esc(c.slug) + "</a></h3><p>" + esc(c.description || "") + "</p></article>"
      ).join("");
    }
    if (users.length) {
      html += "<h2>People</h2>" + users.map((u) =>
        '<div class="card"><p><a href="#/u/' + esc(u.username) + '">@' + esc(u.username) + "</a></p></div>"
      ).join("");
    }
    results.innerHTML = html;
  }
  focusMain();
}

// Phase 27: explainable self-service trust report (Phase 25 API).
async function viewTrust() {
  if (!user) { app.innerHTML = '<h1>My trust</h1><p class="empty"><a href="#/login">Log in</a> to see your trust report.</p>'; focusMain(); return; }
  app.innerHTML = '<h1>My trust</h1><div id="trust-body" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  let t;
  try { t = await api("/api/v1/me/trust"); } catch (err) {
    app.querySelector("#trust-body").innerHTML = '<p class="empty">' + esc(err.message) + "</p>";
    focusMain();
    return;
  }
  const signals = t.signals || {};
  const signalRows = Object.keys(signals).map((key) =>
      "<tr><th scope=\"row\">" + esc(key) + "</th><td>" + esc(String(signals[key])) + "</td></tr>"
  ).join("");
  const events = t.recentEvents || [];
  const body = app.querySelector("#trust-body");
  body.setAttribute("aria-busy", "false");
  body.innerHTML =
    '<div class="card">' +
      "<h2>Score: " + esc(t.score) + " (" + esc(t.band) + ")</h2>" +
      '<p class="meta">Computed ' + esc(t.computedAt ? when(t.computedAt) : "recently") + "</p>" +
      "<h3>Why this score</h3><ul>" + (t.explanation || []).map((r) => "<li>" + esc(r) + "</li>").join("") + "</ul>" +
      (signalRows ? '<h3>Signals</h3><table class="trust-table"><tbody>' + signalRows + "</tbody></table>" : "") +
    "</div>" +
    "<h2>Recent trust events</h2>" +
    (events.length === 0 ? '<p class="empty">No trust events yet.</p>' :
      "<ul>" + events.map((e) =>
        "<li>score " + esc(e.score ?? "?") + " (" + esc(e.band ?? "?") + ")" + (e.source ? " via " + esc(e.source) : "") + "</li>"
      ).join("") + "</ul>");
  focusMain();
}

// Phase 27: CRDT draft editor (Phase 25 collab API). One persistent
// replica id and a per-post Lamport counter live in localStorage, so
// concurrent edits from any device converge through the server merge.
async function viewDraft(postId) {
  if (!user) { app.innerHTML = '<h1>Edit draft</h1><p class="empty"><a href="#/login">Log in</a> to edit drafts.</p>'; focusMain(); return; }
  app.innerHTML = '<p class="empty">Loading\u2026</p>';
  let draft = { value: "", lamport: 0, replicaId: "", timestampMs: 0 };
  try { draft = await api("/api/v1/posts/" + encodeURIComponent(postId) + "/draft?field=body"); }
  catch (err) { app.innerHTML = '<p class="empty">' + esc(err.message) + "</p>"; focusMain(); return; }
  const nextLamport = Math.max(localLamport(postId), Number(draft.lamport) || 0);
  saveLamport(postId, nextLamport);
  app.innerHTML =
    "<h1>Edit draft</h1>" +
    '<p class="meta">Collaborative CRDT draft for the post body. Concurrent edits from any device converge automatically.</p>' +
    '<form id="draft-form" class="stack">' +
      '<label for="draft-value">Body<textarea id="draft-value" rows="14">' + esc(draft.value) + "</textarea></label>" +
      '<div class="meta"><span>Lamport clock: ' + esc(nextLamport) + "</span><span>Replica: " + esc(replicaId()) + "</span></div>" +
      '<button class="btn btn-primary" type="submit">Save draft</button>' +
      '<p><a href="#/post/' + esc(postId) + '">Back to post</a></p>' +
    "</form>";
  app.querySelector("#draft-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const lamport = localLamport(postId) + 1;
    saveLamport(postId, lamport);
    try {
      const result = await api("/api/v1/posts/" + encodeURIComponent(postId) + "/draft", {
        method: "PUT",
        body: { field: "body", value: document.getElementById("draft-value").value, replicaId: replicaId(), lamport: lamport, timestampMs: Date.now() },
      });
      saveLamport(postId, Math.max(lamport, Number(result.lamport) || lamport));
      if (result.accepted === false) {
        document.getElementById("draft-value").value = result.value ?? "";
        toast("A newer edit from another device won; the merged value is shown. Re-apply your change to add it.", "error");
      } else {
        toast("Draft saved.", "success");
      }
    } catch (err) {
      toast(err.message, "error");
    }
  });
  focusMain();
}

async function route() {
  const hash = location.hash || "#/";
  const qIndex = hash.indexOf("?");
  const path = qIndex === -1 ? hash : hash.slice(0, qIndex);
  const query = new URLSearchParams(qIndex === -1 ? "" : hash.slice(qIndex + 1));
  const parts = path.replace(/^#\/?/, "").split("/");
  try {
    if (parts[0] === "" || parts[0] === undefined) await viewFeed();
    else if (parts[0] === "communities") await viewCommunities();
    else if (parts[0] === "c") await viewFeed();
    else if (parts[0] === "post" && parts[1]) await viewPost(decodeURIComponent(parts[1]));
    else if (parts[0] === "submit") await viewSubmit();
    else if (parts[0] === "login") viewLogin();
    else if (parts[0] === "register") viewRegister();
    else if (parts[0] === "notifications") await viewNotifications();
    else if (parts[0] === "search") await viewSearch(query.get("q") || "");
    else if (parts[0] === "trust") await viewTrust();
    else if (parts[0] === "draft" && parts[1]) await viewDraft(decodeURIComponent(parts[1]));
    else if (parts[0] === "u" && parts[1]) await viewProfile(decodeURIComponent(parts[1]));
    else await viewFeed();
  } catch (err) {
    toast(err.message || "Something went wrong.", "error");
  }
}

async function boot() {
  try {
    user = await api("/api/v1/me");
  } catch {
    user = null;
  }
  if (user && !user.username) user = null;
  renderNav();
  window.addEventListener("hashchange", route);
  route();
}

boot();
