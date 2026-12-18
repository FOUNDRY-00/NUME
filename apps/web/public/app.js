/* NUME web client (Phase 17). Zero-dependency, accessible, hash-routed SPA. */
"use strict";

const app = document.getElementById("main");
const toasts = document.getElementById("toasts");
const navAuth = document.getElementById("nav-auth");
let user = null;
let serverStatus = { ok: true, dbConfigured: true, mode: "full", version: "" };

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
  const headers = opts.rawBody
    ? { "Content-Type": opts.rawMime || "application/octet-stream" }
    : (opts.body ? { "Content-Type": "application/json" } : undefined);
  const body = opts.rawBody ? opts.rawBody : (opts.body ? JSON.stringify(opts.body) : undefined);
  const res = await fetch(path, {
    method: opts.method || "GET",
    headers: headers,
    body: body,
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
      '<a class="btn btn-ghost" href="#/settings">@' + esc(user.username) + "</a>" +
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

function noDbBanner() {
  if (serverStatus.dbConfigured !== false) return "";
  return (
    '<div class="card notice-card" role="status">' +
      "<h2>Database not configured</h2>" +
      "<p>The server is running in read-only <code>no-db</code> mode. Configure <code>DATABASE_URL</code> and restart to enable feeds, accounts, communities, and persistence.</p>" +
    "</div>"
  );
}

function focusMain() {
  const heading = app.querySelector("h1");
  if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus(); }
  else app.focus();
}

async function viewFeed(feedName, communitySlug) {
  const feed = feedName || "latest";
  const heading = communitySlug ? "c/" + esc(communitySlug) : feed.charAt(0).toUpperCase() + feed.slice(1);
  const feedTabs = communitySlug
    ? '<div class="meta"><a href="#/">All feeds</a> <a href="#/mod/' + esc(communitySlug) + '/open">Moderation queue</a></div>'
    : '<div class="meta" id="feed-tabs">' +
        ["latest", "popular", "trending", "recommended"]
          .concat(user ? ["following"] : [])
          .map((f) => '<button class="btn' + (f === feed ? " btn-primary" : "") + '" data-feed="' + f + '">' + f.charAt(0).toUpperCase() + f.slice(1) + "</button>")
          .join(" ") +
      "</div>";
  app.innerHTML = noDbBanner() + "<h1>" + heading + "</h1>" + feedTabs + '<div id="feed-list" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  app.querySelectorAll("[data-feed]").forEach((btn) => {
    btn.addEventListener("click", () => {
      location.hash = btn.dataset.feed === "latest" ? "#/" : "#/feed/" + btn.dataset.feed;
    });
  });
  if (serverStatus.dbConfigured === false) {
    const list = app.querySelector("#feed-list");
    list.setAttribute("aria-busy", "false");
    list.innerHTML = '<p class="empty">Feeds require a PostgreSQL database connection.</p>';
    return;
  }
  let data;
  try {
    const url = communitySlug
      ? "/api/v1/communities/" + encodeURIComponent(communitySlug) + "/posts?limit=25"
      : "/api/v1/feeds/" + encodeURIComponent(feed) + "?limit=25";
    data = await api(url);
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
        "<span>in " + esc(p.community ?? p.communitySlug ?? communitySlug ?? "") + "</span>" +
        "<span>" + esc(when(p.publishedAt || p.createdAt)) + "</span>" +
        "<span>" + esc(p.commentCount ?? 0) + " comments</span>" +
      "</div>" +
    "</article>"
  ).join("");
}

async function viewCommunities() {
  const createBox = user
    ? '<details class="card"><summary><strong>Create a community</strong></summary>' +
        '<form id="create-community-form" class="stack" style="margin-top:12px">' +
          '<label for="c-slug">Slug (lowercase letters, numbers, hyphens)<input id="c-slug" required pattern="[a-z0-9-]{3,32}" placeholder="engineering" /></label>' +
          '<label for="c-name">Name<input id="c-name" required maxlength="80" placeholder="Engineering" /></label>' +
          '<label for="c-desc">Description<textarea id="c-desc" maxlength="500"></textarea></label>' +
          '<button class="btn btn-primary" type="submit">Create community</button>' +
        "</form></details>"
    : "";
  app.innerHTML = noDbBanner() + "<h1>Communities</h1>" + createBox + '<div id="community-list" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  const createForm = app.querySelector("#create-community-form");
  if (createForm) {
    createForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        const slug = document.getElementById("c-slug").value.trim().toLowerCase();
        await api("/api/v1/communities", {
          method: "POST",
          body: {
            slug,
            name: document.getElementById("c-name").value.trim(),
            description: document.getElementById("c-desc").value.trim(),
          },
        });
        toast("Community created.", "success");
        location.hash = "#/c/" + encodeURIComponent(slug);
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }
  if (serverStatus.dbConfigured === false) {
    const list = app.querySelector("#community-list");
    list.setAttribute("aria-busy", "false");
    list.innerHTML = '<p class="empty">Communities require a PostgreSQL database connection.</p>';
    return;
  }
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
      (p.url ? '<p><a href="' + esc(p.url) + '" rel="noopener noreferrer nofollow">' + esc(p.url) + "</a></p>" : "") +
      ((p.spoiler || p.nsfw)
        ? '<div id="sensitive-box"><button id="reveal-btn" class="btn">Show sensitive content (spoiler/NSFW)</button><div class="blurred" id="sensitive-content">' +
            (p.body ? '<p class="comment-body">' + esc(p.body) + "</p>" : "") +
            (p.media && p.media.length ? '<div class="post-media">' + p.media.map((m) =>
              (m.mime && m.mime.indexOf("video/") === 0)
                ? '<video controls src="/api/v1/media/' + esc(m.id) + '"></video>'
                : '<img src="/api/v1/media/' + esc(m.id) + '" alt="Post attachment" />'
            ).join("") + "</div>" : "") +
          "</div></div>"
        : (p.body ? '<p class="comment-body">' + esc(p.body) + "</p>" : "") +
          (p.media && p.media.length ? '<div class="post-media">' + p.media.map((m) =>
            (m.mime && m.mime.indexOf("video/") === 0)
              ? '<video controls src="/api/v1/media/' + esc(m.id) + '"></video>'
              : '<img src="/api/v1/media/' + esc(m.id) + '" alt="Post attachment" />'
          ).join("") + "</div>" : ""))) +
      '<div id="poll-view"></div>' +
      '<div class="meta"><a href="#/draft/' + esc(p.id || id) + '">Edit draft (collaborative)</a></div>' +
      (p.communitySlug ? '<div class="meta"><a href="#/mod/' + esc(p.communitySlug) + '/open">Moderation queue</a></div>' : "") +
      '<div class="meta" style="margin-top:10px">' +
        '<button class="btn btn-vote" data-vote="1" aria-label="Upvote">\u25b2</button>' +
        '<button class="btn btn-vote" data-vote="-1" aria-label="Downvote">\u25bc</button>' +
      "</div>" +
    "</article>" +
    '<section aria-label="Comments"><h2>Comments</h2><form id="comment-form" class="stack">' +
      '<label for="comment-body">Add a comment<textarea id="comment-body" required></textarea></label>' +
      '<button class="btn btn-primary" type="submit">Comment</button></form><div id="comment-list"></div></section>';
  const revealBtn = app.querySelector("#reveal-btn");
  if (revealBtn) {
    revealBtn.addEventListener("click", () => {
      const sensitive = app.querySelector("#sensitive-content");
      if (sensitive) sensitive.classList.add("revealed");
      revealBtn.remove();
    });
  }
  bindLightbox();
  if (p.poll) renderPoll(id, p.poll);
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

// Phase 29: poll rendering and voting (Phase 5 API).
function renderPoll(postId, poll) {
  const box = app.querySelector("#poll-view");
  if (!box) return;
  const total = (poll.options || []).reduce((acc, o) => acc + o.votes, 0);
  box.innerHTML = "<h2>Poll</h2>" + (poll.options || []).map((o) => {
    const pct = total > 0 ? Math.round((o.votes * 100) / total) : 0;
    const chosen = poll.viewerChoice === o.id;
      return '<div class="poll-option' + (chosen ? " chosen" : "") + '">' +
      '<button class="btn" data-vote-option="' + esc(o.id) + '"' + (user ? "" : " disabled") + ">" + esc(o.text) + "</button>" +
      '<div class="meta"><span>' + esc(String(o.votes)) + " votes - " + esc(String(pct)) + "%</span>" + (chosen ? "<span>your vote</span>" : "") + "</div></div>";
  }).join("") + '<p class="meta">' + esc(String(total)) + " votes total</p>";
  box.querySelectorAll("[data-vote-option]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (!user) { toast("Log in to vote.", "error"); return; }
      try {
        const updated = await api("/api/v1/posts/" + encodeURIComponent(postId) + "/poll/vote", { method: "POST", body: { optionId: btn.dataset.voteOption } });
        renderPoll(postId, updated);
        toast("Vote recorded.", "success");
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
}

// Phase 29: full composer - text, link, image, video, gallery and poll
// posts with NSFW/spoiler flags. Media uploads go as raw bytes to
// /api/v1/media (magic-byte verified server-side); the returned ids are
// attached on publish.
async function viewSubmit() {
  if (!user) { app.innerHTML = '<h1>Submit</h1><p class="empty"><a href="#/login">Log in</a> to post.</p>'; focusMain(); return; }
  let communities = [];
  try {
    const data = await api("/api/v1/communities?limit=100");
    communities = data.communities || [];
  } catch { /* handled below */ }
  const uploaded = [];
  app.innerHTML =
    "<h1>Submit a post</h1>" +
    '<form id="submit-form" class="stack">' +
      '<label for="community">Community<select id="community" required>' +
        communities.map((c) => '<option value="' + esc(c.slug) + '">c/' + esc(c.slug) + "</option>").join("") +
      "</select></label>" +
      '<label for="ptype">Type<select id="ptype"><option value="text">Text</option><option value="link">Link</option><option value="image">Image</option><option value="video">Video</option><option value="gallery">Gallery (1-10 files)</option><option value="poll">Poll</option></select></label>' +
      '<label for="title">Title<input id="title" required maxlength="300" /></label>' +
      '<label for="url" id="url-row" hidden>URL<input id="url" placeholder="https://..." /></label>' +
      '<label for="body">Body<textarea id="body" placeholder="Optional"></textarea></label>' +
      '<div id="media-box" class="stack" hidden><label for="media-input">Media files<input id="media-input" type="file" accept="image/*,video/*" /></label><div id="media-list" class="meta"></div></div>' +
      '<div id="poll-box-create" class="stack" hidden>' +
        '<label for="poll-o1">Poll option 1<input id="poll-o1" /></label>' +
        '<label for="poll-o2">Poll option 2<input id="poll-o2" /></label>' +
        '<label for="poll-o3">Poll option 3 (optional)<input id="poll-o3" /></label>' +
        '<label for="poll-o4">Poll option 4 (optional)<input id="poll-o4" /></label>' +
      "</div>" +
      '<label for="nsfw"><input id="nsfw" type="checkbox" /> NSFW</label>' +
      '<label for="spoiler"><input id="spoiler" type="checkbox" /> Spoiler</label>' +
      '<label for="schedule-at">Schedule for (optional, publishes automatically)<input id="schedule-at" type="datetime-local" /></label>' +
      '<button class="btn btn-primary" type="submit">Publish</button>' +
    "</form>";
  if (communities.length === 0) {
    toast("Join or create a community first.", "error");
  }
  const ptype = app.querySelector("#ptype");
  const mediaBox = app.querySelector("#media-box");
  const mediaInput = app.querySelector("#media-input");
  const mediaList = app.querySelector("#media-list");
  const pollBox = app.querySelector("#poll-box-create");
  function toggleTypeFields() {
    const t = ptype.value;
    app.querySelector("#url-row").hidden = t !== "link";
    mediaBox.hidden = !(t === "image" || t === "video" || t === "gallery");
    pollBox.hidden = t !== "poll";
  }
  ptype.addEventListener("change", toggleTypeFields);
  toggleTypeFields();
  mediaInput.addEventListener("change", async () => {
    const files = Array.from(mediaInput.files || []);
    for (const file of files) {
      if (uploaded.length >= 10) { toast("At most 10 attachments per post.", "error"); break; }
      try {
        const bytes = await file.arrayBuffer();
        const result = await api("/api/v1/media", { method: "POST", rawBody: bytes, rawMime: file.type });
        uploaded.push({ id: result.mediaId, name: file.name });
        mediaList.textContent = "Uploaded: " + uploaded.map((m) => m.name).join(", ");
        toast("Uploaded " + file.name + ".", "success");
      } catch (err) {
        toast(file.name + ": " + err.message, "error");
      }
    }
    mediaInput.value = "";
  });
  app.querySelector("#submit-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const slug = document.getElementById("community").value;
    const type = ptype.value;
    const payload = {
      type: type,
      title: document.getElementById("title").value,
      nsfw: document.getElementById("nsfw").checked,
      spoiler: document.getElementById("spoiler").checked,
    };
    const bodyValue = document.getElementById("body").value;
    if (bodyValue) payload.body = bodyValue;
    if (type === "link") payload.url = document.getElementById("url").value.trim();
    if (type === "poll") {
      const opts = ["poll-o1", "poll-o2", "poll-o3", "poll-o4"].map((id) => document.getElementById(id).value.trim()).filter(Boolean);
      payload.pollOptions = opts;
    }
    if (type === "image" || type === "video" || type === "gallery") payload.mediaIds = uploaded.map((m) => m.id);
    const scheduleAt = document.getElementById("schedule-at").value;
    if (scheduleAt) {
      payload.status = "scheduled";
      payload.scheduledFor = new Date(scheduleAt).toISOString();
    }
    try {
      const created = await api("/api/v1/communities/" + encodeURIComponent(slug) + "/posts", { method: "POST", body: payload });
      toast(scheduleAt ? "Post scheduled." : "Published.", "success");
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

// Phase 30: gallery lightbox - click any post image to view it full size.
function bindLightbox() {
  app.querySelectorAll(".post-media img").forEach((img) => {
    img.addEventListener("click", () => {
      const overlay = document.createElement("div");
      overlay.className = "lightbox";
      const full = document.createElement("img");
      full.src = img.src;
      full.alt = img.alt || "Post image";
      overlay.appendChild(full);
      overlay.addEventListener("click", () => overlay.remove());
      document.body.appendChild(overlay);
    });
  });
}

// Phase 30: community moderation queue over the Phase 9 API.
async function viewModeration(slug, status) {
  status = status || "open";
  if (!user) { app.innerHTML = '<h1>Moderation</h1><p class="empty"><a href="#/login">Log in</a> as a moderator.</p>'; focusMain(); return; }
  app.innerHTML =
    "<h1>Moderation - c/" + esc(slug) + "</h1>" +
    '<div class="meta" id="mod-status-tabs">' +
      ["open", "resolved", "dismissed"].map((s) =>
        '<button class="btn' + (s === status ? " btn-primary" : "") + '" data-mod-status="' + s + '">' + s + "</button>"
      ).join(" ") +
    '</div><div id="mod-list" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  app.querySelectorAll("[data-mod-status]").forEach((btn) => {
    btn.addEventListener("click", () => { location.hash = "#/mod/" + encodeURIComponent(slug) + "/" + btn.dataset.modStatus; });
  });
  const list = app.querySelector("#mod-list");
  let data;
  try {
    data = await api("/api/v1/communities/" + encodeURIComponent(slug) + "/moderation/reports?status=" + encodeURIComponent(status) + "&limit=50");
  } catch (err) {
    list.innerHTML = '<p class="empty">' + esc(err.status === 403 ? "Moderator access required for this community." : err.message) + "</p>";
    focusMain();
    return;
  }
  list.setAttribute("aria-busy", "false");
  const reports = data.reports || [];
  if (reports.length === 0) {
    list.innerHTML = '<p class="empty">No ' + esc(status) + ' reports.</p>';
    focusMain();
    return;
  }
  list.innerHTML = reports.map((r) => {
    const targetLink = r.targetType === "post"
      ? '<a href="#/post/' + esc(r.targetId) + '">view post</a>'
      : esc(r.targetType) + " " + esc(String(r.targetId || "").slice(0, 8));
    const actions = r.status === "open"
      ? '<form class="stack mod-resolve" data-report="' + esc(r.id) + '">' +
          '<label>Resolution<select data-role="resolution">' +
            ["dismiss", "remove_post", "remove_comment", "lock_post", "ban_user"].map((v) => '<option value="' + v + '">' + v + "</option>").join("") +
          '</select></label>' +
          '<label>Note<input data-role="note" maxlength="500" /></label>' +
          '<button class="btn btn-primary" type="submit">Apply</button>' +
        "</form>"
      : '<p class="meta">' + esc(r.resolution || "") + (r.resolvedAt ? " - " + esc(when(r.resolvedAt)) : "") + "</p>";
    return '<article class="card">' +
      '<div class="meta"><span>' + esc(r.reason) + "</span><span>source: " + esc(r.source || "user") + "</span><span>" + esc(when(r.createdAt)) + "</span><span>status: " + esc(r.status) + "</span></div>" +
      (r.details ? '<p class="comment-body">' + esc(r.details) + "</p>" : "") +
      '<p class="meta">Target: ' + targetLink + (r.reporterUsername ? " - reported by @" + esc(r.reporterUsername) : " - anonymous") + "</p>" +
      actions +
      "</article>";
  }).join("");
  list.querySelectorAll("form.mod-resolve").forEach((form) => {
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const resolution = form.querySelector('[data-role="resolution"]').value;
      const note = form.querySelector('[data-role="note"]').value;
      try {
        await api("/api/v1/moderation/reports/" + encodeURIComponent(form.dataset.report) + "/resolve", { method: "POST", body: { resolution: resolution, note: note } });
        toast("Report resolved.", "success");
        location.hash = "#/mod/" + encodeURIComponent(slug) + "/open";
      } catch (err) {
        toast(err.message, "error");
      }
    });
  });
  focusMain();
}

// Phase 28: platform admin console. Tabs over the Phase 13 admin API:
// stats, user administration, runtime settings, email journal, audit log.
async function viewAdmin(tab) {
  tab = tab || "stats";
  if (!user) { app.innerHTML = '<h1>Admin console</h1><p class="empty"><a href="#/login">Log in</a> with a staff account.</p>'; focusMain(); return; }
  let stats;
  try {
    stats = await api("/api/v1/admin/stats");
  } catch (err) {
    app.innerHTML = "<h1>Admin console</h1><p class=\"empty\">" + esc(err.status === 403 ? "Platform staff access required." : err.message) + "</p>";
    focusMain();
    return;
  }
  const tabs = ["stats", "users", "settings", "emails", "suppressions", "audit"];
  const tabHtml = tabs.map((t) =>
      "<button class=\"btn" + (t === tab ? " btn-primary" : "") + "\" data-admin-tab=\"" + t + "\">" + t.charAt(0).toUpperCase() + t.slice(1) + "</button>"
  ).join(" ");
  app.innerHTML =
    "<h1>Admin console</h1>" +
    '<div class="meta" id="admin-tabs">' + tabHtml + "</div>" +
    '<div id="admin-panel" aria-busy="true"><p class="empty">Loading\u2026</p></div>';
  app.querySelectorAll("[data-admin-tab]").forEach((btn) => {
    btn.addEventListener("click", () => { location.hash = "#/admin/" + btn.dataset.adminTab; });
  });
  const panel = app.querySelector("#admin-panel");

  async function refreshUsers(q, status) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (status) params.set("status", status);
    params.set("limit", "50");
    const data = await api("/api/v1/admin/users?" + params.toString());
    const rows = data.users || [];
    const target = app.querySelector("#admin-users");
    if (rows.length === 0) { target.innerHTML = '<p class="empty">No users match.</p>'; return; }
    target.innerHTML =
      '<table class="trust-table"><thead><tr><th scope="col">User</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col">Roles</th><th scope="col">Actions</th></tr></thead><tbody>' +
      rows.map((u) => {
        const statusBtn = u.status === "active"
          ? '<button class="btn" data-act="suspend" data-id="' + esc(u.id) + '">Suspend</button>'
          : (u.status === "suspended" ? '<button class="btn" data-act="restore" data-id="' + esc(u.id) + '">Restore</button>' : "");
        const roleBtn = u.roles.indexOf("staff") === -1 && u.roles.indexOf("admin") === -1
          ? '<button class="btn" data-act="grant-staff" data-id="' + esc(u.id) + '">Grant staff</button>'
          : '<button class="btn" data-act="revoke-staff" data-id="' + esc(u.id) + '">Revoke staff</button>';
        return "<tr><th scope=\"row\">@" + esc(u.username) + "</th><td>" + esc(u.email) + "</td><td>" + esc(u.status) + "</td><td>" + esc(u.roles.join(", ") || "-") + "</td><td>" + statusBtn + " " + roleBtn + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  function bindUserActions() {
    const target = app.querySelector("#admin-users");
    target.addEventListener("click", async (event) => {
      const btn = event.target.closest("[data-act]");
      if (!btn) return;
      const id = btn.dataset.id;
      try {
        if (btn.dataset.act === "suspend") await api("/api/v1/admin/users/" + encodeURIComponent(id) + "/status", { method: "POST", body: { status: "suspended", reason: "suspended from the admin console" } });
        else if (btn.dataset.act === "restore") await api("/api/v1/admin/users/" + encodeURIComponent(id) + "/status", { method: "POST", body: { status: "active", reason: "restored from the admin console" } });
        else if (btn.dataset.act === "grant-staff") await api("/api/v1/admin/users/" + encodeURIComponent(id) + "/roles", { method: "POST", body: { role: "staff", op: "grant" } });
        else if (btn.dataset.act === "revoke-staff") await api("/api/v1/admin/users/" + encodeURIComponent(id) + "/roles", { method: "POST", body: { role: "staff", op: "revoke" } });
        toast("Done.", "success");
        const q = (document.getElementById("admin-q") || {}).value || "";
        const status = (document.getElementById("admin-status") || {}).value || "";
        await refreshUsers(q, status);
        bindUserActions();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }

  panel.setAttribute("aria-busy", "false");
  if (tab === "stats") {
    const cards = [
      ["Users (active)", stats.users.active],
      ["Users (suspended)", stats.users.suspended],
      ["Communities", stats.communities],
      ["Published posts", stats.posts],
      ["Active comments", stats.comments],
      ["Votes", stats.votes],
      ["Media files", stats.mediaFiles],
      ["Emails queued / failed", stats.emails.queued + " / " + stats.emails.failed],
      ["Outbox pending", stats.outboxPending],
      ["Open reports", stats.openReports],
    ];
    panel.innerHTML = '<dl class="admin-grid">' + cards.map((c) =>
        '<div class="card"><dt>' + esc(c[0]) + "</dt><dd>" + esc(String(c[1])) + "</dd></div>"
    ).join("") + "</dl>";
  } else if (tab === "users") {
    panel.innerHTML =
      '<form id="admin-user-search" class="stack">' +
        '<label for="admin-q">Find user<input id="admin-q" type="search" placeholder="username or email" /></label>' +
        '<label for="admin-status">Status<select id="admin-status"><option value="">any</option><option value="active">active</option><option value="suspended">suspended</option><option value="deleted">deleted</option></select></label>' +
        '<button class="btn btn-primary" type="submit">Search</button>' +
      '</form><div id="admin-users"></div>';
    app.querySelector("#admin-user-search").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await refreshUsers(document.getElementById("admin-q").value.trim(), document.getElementById("admin-status").value);
        bindUserActions();
      } catch (err) { toast(err.message, "error"); }
    });
    refreshUsers("", "").then(() => bindUserActions()).catch((err) => { panel.querySelector("#admin-users").innerHTML = '<p class="empty">' + esc(err.message) + "</p>"; });
  } else if (tab === "settings") {
    const data = await api("/api/v1/admin/settings");
    const s = data.settings || {};
    panel.innerHTML =
      '<form id="admin-settings" class="stack">' +
        '<label for="set-reg"><input id="set-reg" type="checkbox" ' + (s.registration_open ? "checked" : "") + ' /> Registration open</label>' +
        '<label for="set-maint">Maintenance message<input id="set-maint" maxlength="280" value="' + esc(s.maintenance_message || "") + '" /></label>' +
        '<label for="set-upload">Max upload (MB)<input id="set-upload" type="number" min="1" max="2048" value="' + esc(String(s.max_upload_mb ?? 200)) + '" /></label>' +
        '<button class="btn btn-primary" type="submit">Save settings</button>' +
      "</form>";
    app.querySelector("#admin-settings").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await api("/api/v1/admin/settings", {
          method: "PUT",
          body: {
            registration_open: document.getElementById("set-reg").checked,
            maintenance_message: document.getElementById("set-maint").value,
            max_upload_mb: Number(document.getElementById("set-upload").value),
          },
        });
        toast("Settings saved.", "success");
      } catch (err) { toast(err.message, "error"); }
    });
  } else if (tab === "emails") {
    const data = await api("/api/v1/admin/emails?limit=25");
    const rows = data.emails || [];
    panel.innerHTML = rows.length === 0
      ? '<p class="empty">No email deliveries recorded.</p>'
      : '<table class="trust-table"><thead><tr><th scope="col">To</th><th scope="col">Subject</th><th scope="col">Status</th><th scope="col">Transport</th><th scope="col">Error</th><th scope="col">When</th></tr></thead><tbody>' +
        rows.map((e) =>
          "<tr><td>" + esc(e.recipient) + "</td><td>" + esc(e.subject) + "</td><td>" + esc(e.status) + "</td><td>" + esc(e.transport || "-") + "</td><td>" + esc(e.error || "-") + "</td><td>" + esc(when(e.createdAt)) + "</td></tr>"
        ).join("") + "</tbody></table>";
  } else if (tab === "suppressions") {
    const data = await api("/api/v1/admin/email-suppressions?limit=50");
    const rows = data.suppressions || [];
    panel.innerHTML =
      '<form id="admin-suppress-form" class="stack">' +
        '<label for="sup-email">Suppress email address<input id="sup-email" type="email" required placeholder="bounce@example.com" /></label>' +
        '<label for="sup-reason">Reason<input id="sup-reason" maxlength="200" placeholder="manual bounce block" /></label>' +
        '<button class="btn btn-primary" type="submit">Add suppression</button>' +
      "</form>" +
      (rows.length === 0
        ? '<p class="empty">No suppressed email addresses.</p>'
        : '<table class="trust-table"><thead><tr><th scope="col">Email</th><th scope="col">Reason</th><th scope="col">Source</th><th scope="col">When</th><th scope="col">Actions</th></tr></thead><tbody>' +
          rows.map((s) =>
            "<tr><td>" + esc(s.email) + "</td><td>" + esc(s.reason) + "</td><td>" + esc(s.source) + "</td><td>" + esc(when(s.createdAt)) + '</td><td><button class="btn" data-unsup="' + esc(s.email) + '">Remove</button></td></tr>'
          ).join("") + "</tbody></table>");
    app.querySelector("#admin-suppress-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await api("/api/v1/admin/email-suppressions", {
          method: "POST",
          body: {
            email: document.getElementById("sup-email").value.trim(),
            reason: document.getElementById("sup-reason").value.trim() || "manual",
          },
        });
        toast("Address suppressed.", "success");
        route();
      } catch (err) { toast(err.message, "error"); }
    });
    panel.querySelectorAll("[data-unsup]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        try {
          await api("/api/v1/admin/email-suppressions?email=" + encodeURIComponent(btn.dataset.unsup), { method: "DELETE" });
          toast("Suppression removed.", "success");
          route();
        } catch (err) { toast(err.message, "error"); }
      });
    });
  } else if (tab === "audit") {
    const data = await api("/api/v1/admin/audit?limit=25");
    const rows = data.events || [];
    panel.innerHTML = rows.length === 0
      ? '<p class="empty">No audit events yet.</p>'
      : '<table class="trust-table"><thead><tr><th scope="col">Action</th><th scope="col">Entity</th><th scope="col">Actor</th><th scope="col">When</th></tr></thead><tbody>' +
        rows.map((e) =>
          "<tr><td>" + esc(e.action) + "</td><td>" + esc(e.entity + (e.entityId ? " #" + String(e.entityId).slice(0, 8) : "")) + "</td><td>" + esc(e.actorId ? String(e.actorId).slice(0, 8) : "-") + "</td><td>" + esc(when(e.createdAt)) + "</td></tr>"
        ).join("") + "</tbody></table>";
  }
  focusMain();
}

async function viewSettings() {
  if (!user) { app.innerHTML = '<h1>Account settings</h1><p class="empty"><a href="#/login">Log in</a> to manage your account.</p>'; focusMain(); return; }
  app.innerHTML = '<h1>Account settings</h1><p class="empty">Loading\u2026</p>';
  let keysData = { keys: [] };
  try { keysData = await api("/api/v1/me/api-keys"); } catch { /* optional */ }
  const keys = keysData.keys || [];
  app.innerHTML =
    "<h1>Account settings (@" + esc(user.username) + ")</h1>" +
    '<section class="card"><h2>Profile</h2>' +
      '<form id="profile-form" class="stack">' +
        '<label for="prof-name">Display name<input id="prof-name" maxlength="80" value="' + esc(user.displayName || "") + '" /></label>' +
        '<label for="prof-bio">Bio<textarea id="prof-bio" maxlength="500">' + esc(user.bio || "") + "</textarea></label>" +
        '<button class="btn btn-primary" type="submit">Save profile</button>' +
      "</form>" +
    "</section>" +
    '<section class="card"><h2>Two-factor authentication (TOTP)</h2>' +
      '<p class="meta">Status: ' + (user.mfaEnabled ? "Enabled" : "Disabled") + "</p>" +
      '<div id="mfa-controls"></div>' +
    "</section>" +
    '<section class="card"><h2>Developer API keys</h2>' +
      '<form id="apikey-form" class="stack">' +
        '<label for="apikey-name">Key label<input id="apikey-name" required maxlength="60" placeholder="cli-client" /></label>' +
        '<button class="btn btn-primary" type="submit">Create API key</button>' +
      "</form>" +
      '<div id="apikey-created"></div>' +
      (keys.length === 0 ? '<p class="empty">No API keys created.</p>' :
        '<table class="trust-table"><thead><tr><th scope="col">Name</th><th scope="col">Tier</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead><tbody>' +
        keys.map((k) =>
          "<tr><td>" + esc(k.name) + "</td><td>" + esc(k.tier) + "</td><td>" + esc(k.status) + "</td><td>" +
          (k.status === "active" ? '<button class="btn" data-revoke-key="' + esc(k.id) + '">Revoke</button>' : "-") + "</td></tr>"
        ).join("") + "</tbody></table>") +
    "</section>" +
    '<section class="card"><h2>Data export</h2><button class="btn" id="export-btn">Download my JSON export</button></section>';

  app.querySelector("#profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/v1/me", {
        method: "PATCH",
        body: {
          displayName: document.getElementById("prof-name").value,
          bio: document.getElementById("prof-bio").value,
        },
      });
      user = await api("/api/v1/me");
      toast("Profile updated.", "success");
    } catch (err) { toast(err.message, "error"); }
  });

  const mfaBox = app.querySelector("#mfa-controls");
  if (user.mfaEnabled) {
    mfaBox.innerHTML =
      '<form id="mfa-disable-form" class="stack">' +
        '<label for="mfa-pass">Current password<input id="mfa-pass" type="password" required /></label>' +
        '<button class="btn btn-danger" type="submit">Disable MFA</button>' +
      "</form>";
    mfaBox.querySelector("#mfa-disable-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await api("/api/v1/me/mfa/disable", { method: "POST", body: { password: document.getElementById("mfa-pass").value } });
        user.mfaEnabled = false;
        toast("MFA disabled.", "success");
        route();
      } catch (err) { toast(err.message, "error"); }
    });
  } else {
    mfaBox.innerHTML = '<button class="btn" id="mfa-setup-btn">Set up authenticator app</button><div id="mfa-setup-area"></div>';
    mfaBox.querySelector("#mfa-setup-btn").addEventListener("click", async () => {
      try {
        const res = await api("/api/v1/me/mfa/enable", { method: "POST" });
        const area = mfaBox.querySelector("#mfa-setup-area");
        area.innerHTML =
          "<p>Add this secret to your authenticator app: <code>" + esc(res.secret) + "</code></p>" +
          '<form id="mfa-activate-form" class="stack">' +
            '<label for="mfa-code">6-digit verification code<input id="mfa-code" inputmode="numeric" required /></label>' +
            '<button class="btn btn-primary" type="submit">Activate MFA</button>' +
          "</form>";
        area.querySelector("#mfa-activate-form").addEventListener("submit", async (event) => {
          event.preventDefault();
          try {
            await api("/api/v1/me/mfa/activate", { method: "POST", body: { code: document.getElementById("mfa-code").value.trim() } });
            user.mfaEnabled = true;
            toast("MFA activated.", "success");
            route();
          } catch (err) { toast(err.message, "error"); }
        });
      } catch (err) { toast(err.message, "error"); }
    });
  }

  app.querySelector("#apikey-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const created = await api("/api/v1/me/api-keys", { method: "POST", body: { name: document.getElementById("apikey-name").value.trim() } });
      app.querySelector("#apikey-created").innerHTML = '<p class="card">Copy this key now (shown once): <code>' + esc(created.key) + "</code></p>";
      toast("API key created.", "success");
    } catch (err) { toast(err.message, "error"); }
  });

  app.querySelectorAll("[data-revoke-key]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await api("/api/v1/me/api-keys/" + encodeURIComponent(btn.dataset.revokeKey), { method: "DELETE" });
        toast("API key revoked.", "success");
        route();
      } catch (err) { toast(err.message, "error"); }
    });
  });

  app.querySelector("#export-btn").addEventListener("click", async () => {
    try {
      const data = await api("/api/v1/me/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "nume-export-" + user.username + ".json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { toast(err.message, "error"); }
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
    if (parts[0] === "" || parts[0] === undefined) await viewFeed("latest");
    else if (parts[0] === "feed" && parts[1]) await viewFeed(decodeURIComponent(parts[1]));
    else if (parts[0] === "communities") await viewCommunities();
    else if (parts[0] === "c" && parts[1]) await viewFeed("latest", decodeURIComponent(parts[1]));
    else if (parts[0] === "c") await viewFeed("latest");
    else if (parts[0] === "post" && parts[1]) await viewPost(decodeURIComponent(parts[1]));
    else if (parts[0] === "submit") await viewSubmit();
    else if (parts[0] === "login") viewLogin();
    else if (parts[0] === "register") viewRegister();
    else if (parts[0] === "settings") await viewSettings();
    else if (parts[0] === "notifications") await viewNotifications();
    else if (parts[0] === "search") await viewSearch(query.get("q") || "");
    else if (parts[0] === "trust") await viewTrust();
    else if (parts[0] === "admin") await viewAdmin(parts[1] ? decodeURIComponent(parts[1]) : "stats");
    else if (parts[0] === "mod" && parts[1]) await viewModeration(decodeURIComponent(parts[1]), parts[2] ? decodeURIComponent(parts[2]) : "open");
    else if (parts[0] === "draft" && parts[1]) await viewDraft(decodeURIComponent(parts[1]));
    else if (parts[0] === "u" && parts[1]) await viewProfile(decodeURIComponent(parts[1]));
    else await viewFeed("latest");
  } catch (err) {
    toast(err.message || "Something went wrong.", "error");
  }
}

async function boot() {
  try {
    serverStatus = await api("/api/v1/status");
  } catch {
    serverStatus = { ok: true, dbConfigured: true, mode: "full", version: "" };
  }
  if (serverStatus.dbConfigured !== false) {
    try {
      user = await api("/api/v1/me");
    } catch {
      user = null;
    }
  } else {
    user = null;
  }
  if (user && !user.username) user = null;
  renderNav();
  window.addEventListener("hashchange", route);
  route();
}

boot();
