import { renderMarkdown } from "/markdown.js";

const ADMIN_TOKEN_KEY = "westlake-admin-token";

const state = {
  posts: [],
  categories: [],
  tags: [],
  telemetry: null,
  rttMs: null,
  activeCategory: "All",
  searchQuery: "",
  resonatedSlugs: new Set(),
  cleanupView: null,
  cmdOpen: false,
  cmdSelectedIndex: 0,
  cmdItems: [],
};

const appEl = document.getElementById("app");
const progressEl = document.getElementById("reading-progress");
const cmdBackdrop = document.getElementById("cmd-backdrop");
const cmdInput = document.getElementById("cmd-input");
const cmdResults = document.getElementById("cmd-results");

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/* ---------------- Theme Management ---------------- */

function applyTheme(theme) {
  const normalized = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", normalized);
  localStorage.setItem("westlake-theme", normalized);
  const label = document.getElementById("theme-label");
  if (label) {
    label.textContent = normalized === "light" ? "LAB" : "DARK";
  }
}

function initTheme() {
  const saved = localStorage.getItem("westlake-theme");
  applyTheme(saved || "dark");
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme");
    applyTheme(current === "light" ? "dark" : "light");
  });
}

/* ---------------- Live Edge Telemetry & UTC Clock ---------------- */

function startClock() {
  const clockEl = document.getElementById("tel-clock");
  const update = () => {
    if (!clockEl) return;
    const now = new Date();
    clockEl.textContent = now.toISOString().slice(11, 19);
  };
  update();
  setInterval(update, 1000);
}

async function fetchTelemetry() {
  const start = performance.now();
  try {
    const res = await fetch("/api/telemetry");
    const rtt = Math.max(1, Math.round(performance.now() - start));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.telemetry = data;
    state.rttMs = rtt;

    const coloEl = document.getElementById("tel-colo");
    const rttEl = document.getElementById("tel-rtt");
    const protoEl = document.getElementById("tel-proto");
    if (coloEl) coloEl.textContent = `${data.colo} (${data.country})`;
    if (rttEl) rttEl.textContent = `${rtt} ms`;
    if (protoEl) protoEl.textContent = `${data.httpProtocol} · ${data.tlsVersion}`;

    const heroLatency = document.getElementById("hero-latency");
    if (heroLatency) heroLatency.textContent = `${rtt} ms`;
    const heroColo = document.getElementById("hero-colo");
    if (heroColo) heroColo.textContent = data.colo;
  } catch {
    const coloEl = document.getElementById("tel-colo");
    if (coloEl) coloEl.textContent = "OFFLINE";
  }
}

async function ensurePostsLoaded(force = false) {
  if (!force && state.posts.length > 0) return;
  const res = await fetch("/api/posts");
  if (!res.ok) throw new Error("Failed to load posts");
  const data = await res.json();
  state.posts = data.posts || [];
  state.categories = data.categories || [];
  state.tags = data.tags || [];
}

/* ---------------- Neural Constellation Canvas ---------------- */

function mountHeroCanvas(canvas) {
  if (!canvas) return () => {};
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};

  let rafId = 0;
  let visible = true;
  let width = 0;
  let height = 0;
  const pointer = { x: -999, y: -999 };

  const nodes = Array.from({ length: 34 }, () => ({
    x: Math.random(),
    y: Math.random(),
    vx: (Math.random() - 0.5) * 0.0005,
    vy: (Math.random() - 0.5) * 0.0005,
    r: 1.4 + Math.random() * 1.4,
  }));

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawFrame() {
    if (!visible) return;
    ctx.clearRect(0, 0, width, height);
    const isLight = document.documentElement.getAttribute("data-theme") === "light";
    const lineColor = isLight ? "2, 132, 199" : "56, 189, 248";
    const dotColor = isLight ? "rgba(2, 132, 199, 0.55)" : "rgba(56, 189, 248, 0.72)";

    for (const n of nodes) {
      if (!reducedMotion) {
        n.x += n.vx;
        n.y += n.vy;
        if (n.x < 0 || n.x > 1) n.vx *= -1;
        if (n.y < 0 || n.y > 1) n.vy *= -1;
      }
    }

    for (let i = 0; i < nodes.length; i += 1) {
      const a = nodes[i];
      const ax = a.x * width;
      const ay = a.y * height;

      for (let j = i + 1; j < nodes.length; j += 1) {
        const b = nodes[j];
        const bx = b.x * width;
        const by = b.y * height;
        const dist = Math.hypot(ax - bx, ay - by);
        if (dist < 130) {
          ctx.strokeStyle = `rgba(${lineColor}, ${(1 - dist / 130) * 0.24})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }

      const pDist = Math.hypot(ax - pointer.x, ay - pointer.y);
      if (pDist < 160) {
        ctx.strokeStyle = `rgba(52, 211, 153, ${(1 - pDist / 160) * 0.45})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(pointer.x, pointer.y);
        ctx.stroke();
      }

      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(ax, ay, a.r, 0, Math.PI * 2);
      ctx.fill();
    }

    if (!reducedMotion) {
      rafId = requestAnimationFrame(drawFrame);
    }
  }

  const heroPanel = canvas.parentElement;
  const onPointerMove = (e) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = e.clientX - rect.left;
    pointer.y = e.clientY - rect.top;
  };
  const onPointerLeave = () => {
    pointer.x = -999;
    pointer.y = -999;
  };

  heroPanel?.addEventListener("pointermove", onPointerMove);
  heroPanel?.addEventListener("pointerleave", onPointerLeave);
  window.addEventListener("resize", resize);

  const observer = new IntersectionObserver((entries) => {
    visible = entries[0]?.isIntersecting ?? true;
    if (visible && !reducedMotion && !rafId) {
      rafId = requestAnimationFrame(drawFrame);
    } else if (!visible && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  });
  observer.observe(canvas);

  resize();
  drawFrame();

  return () => {
    cancelAnimationFrame(rafId);
    observer.disconnect();
    window.removeEventListener("resize", resize);
    heroPanel?.removeEventListener("pointermove", onPointerMove);
    heroPanel?.removeEventListener("pointerleave", onPointerLeave);
  };
}

/* ---------------- Card Spotlight & Routing Helpers ---------------- */

function bindCardSpotlights(container) {
  container.querySelectorAll(".post-card").forEach((card) => {
    card.addEventListener("pointermove", (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty("--mouse-x", `${e.clientX - rect.left}px`);
      card.style.setProperty("--mouse-y", `${e.clientY - rect.top}px`);
    });
  });
}

function updateActiveNav(pathname) {
  document.querySelectorAll("[data-route]").forEach((el) => {
    const target = el.getAttribute("data-route");
    const isActive =
      target === "/"
        ? pathname === "/" || pathname.startsWith("/post/")
        : target === "/admin"
          ? pathname === "/admin" || pathname.startsWith("/admin/")
          : pathname === target;
    el.classList.toggle("active", isActive);
  });
}

function navigate(path) {
  if (window.location.pathname === path) return;
  history.pushState({}, "", path);
  renderRoute();
}

/* ---------------- Views ---------------- */

function renderPostCardsHtml(posts) {
  if (posts.length === 0) {
    return `<div class="empty-state">未找到匹配的技术日志，请尝试清除搜索词或切换分类。</div>`;
  }

  return posts
    .map((post, idx) => {
      const isFeatured = post.featured && state.activeCategory === "All" && !state.searchQuery && idx === 0;
      const tagsHtml = post.tags
        .map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`)
        .join("");

      const mainBlock = `
        <div>
          <div class="card-top">
            <span class="log-id">${escapeHtml(post.code)}</span>
            <span class="category-badge">${escapeHtml(post.category)}</span>
          </div>
          <h2 class="card-title">${escapeHtml(post.title)}</h2>
          <p class="card-summary">${escapeHtml(post.summary)}</p>
          <div class="tag-row">${tagsHtml}</div>
          <div class="card-footer" style="margin-top:18px;">
            <span>${escapeHtml(post.date)} · ${escapeHtml(post.readTime)}</span>
            <span>⚡ ${post.resonances} 共鸣</span>
          </div>
        </div>
      `;

      if (isFeatured) {
        return `
          <article class="post-card featured accent-${escapeHtml(post.accent)}" data-slug="${escapeHtml(post.slug)}" tabindex="0">
            ${mainBlock}
            <div class="featured-diagram" aria-hidden="true">
              <div class="diagram-caption">
                <span>TOPOLOGY // EDGE-MESH</span>
                <span>FEATURED</span>
              </div>
              <svg viewBox="0 0 280 150" width="100%" fill="none">
                <rect x="8" y="10" width="264" height="130" rx="10" stroke="rgba(56,189,248,0.22)" />
                <path d="M35 110 C80 35, 130 120, 175 55 S230 85, 250 38" stroke="#38bdf8" stroke-width="2.2" />
                <path d="M35 118 C90 82, 140 60, 190 92 S235 45, 250 75" stroke="#34d399" stroke-width="1.4" stroke-dasharray="4 4" />
                <circle cx="35" cy="110" r="4" fill="#38bdf8" />
                <circle cx="175" cy="55" r="4" fill="#34d399" />
                <circle cx="250" cy="38" r="4.5" fill="#818cf8" />
              </svg>
              <div class="diagram-caption">
                <span>ISOLATE COLD START: ~0ms</span>
                <span>200 OK</span>
              </div>
            </div>
          </article>
        `;
      }

      return `
        <article class="post-card accent-${escapeHtml(post.accent)}" data-slug="${escapeHtml(post.slug)}" tabindex="0">
          ${mainBlock}
        </article>
      `;
    })
    .join("");
}

function getFilteredPosts() {
  return state.posts.filter((post) => {
    const matchCategory =
      state.activeCategory === "All" || post.category === state.activeCategory;
    const q = state.searchQuery.trim().toLowerCase();
    const matchQuery =
      !q ||
      post.title.toLowerCase().includes(q) ||
      post.summary.toLowerCase().includes(q) ||
      post.code.toLowerCase().includes(q) ||
      post.tags.some((t) => t.toLowerCase().includes(q));
    return matchCategory && matchQuery;
  });
}

async function renderHomeView() {
  document.title = "WESTLAKE.SARL // SIGNAL & SYSTEMS";
  if (progressEl) progressEl.style.width = "0%";
  await ensurePostsLoaded();

  const categories = ["All", ...state.categories];
  const pillsHtml = categories
    .map(
      (cat) => `
      <button type="button" class="pill ${state.activeCategory === cat ? "active" : ""}" data-cat="${escapeHtml(cat)}">
        ${escapeHtml(cat)}
      </button>
    `
    )
    .join("");

  appEl.innerHTML = `
    <section class="hero-panel">
      <canvas id="neural-canvas" class="hero-canvas"></canvas>
      <div class="hero-content">
        <div class="eyebrow">
          <span class="pulse-dot" aria-hidden="true"></span>
          SIGNAL TRANSMISSION ACTIVE · WESTLAKE.SARL
        </div>
        <h1 class="hero-title">
          探索 <span class="gradient-text">边缘系统、AI 运行时</span><br />
          与高精密数字工程
        </h1>
        <p class="hero-desc">
          这是一个运行在全球 Cloudflare Workers 边缘网络上的极简科技博客 Demo。记录关于分布式计算、低延迟 Agent 引擎、图形界面工程与零信任架构的一线思考。
        </p>
        <div class="hero-metrics">
          <div class="metric-cell">
            <span class="metric-label">Edge Node</span>
            <span id="hero-colo" class="metric-value">${escapeHtml(state.telemetry?.colo ?? "LOCAL-DEV")}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">Measured RTT</span>
            <span id="hero-latency" class="metric-value">${state.rttMs ? `${state.rttMs} ms` : "-- ms"}</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">Published Logs</span>
            <span class="metric-value">${state.posts.length} SIGNALS</span>
          </div>
          <div class="metric-cell">
            <span class="metric-label">Shortcut</span>
            <span class="metric-value">⌘K / CTRL+K</span>
          </div>
        </div>
      </div>
    </section>

    <section aria-label="文章筛选与列表">
      <div class="toolbar">
        <div id="filter-pills" class="filter-pills">${pillsHtml}</div>
        <div class="search-box">
          <svg class="search-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            id="inline-search"
            class="search-input"
            type="search"
            placeholder="过滤日志标题、编号或标签..."
            value="${escapeHtml(state.searchQuery)}"
          />
        </div>
      </div>

      <div id="posts-grid" class="posts-grid">
        ${renderPostCardsHtml(getFilteredPosts())}
      </div>
    </section>
  `;

  const gridEl = document.getElementById("posts-grid");
  const bindGridClicks = () => {
    bindCardSpotlights(gridEl);
    gridEl.querySelectorAll(".post-card").forEach((card) => {
      const open = () => {
        const slug = card.getAttribute("data-slug");
        if (slug) navigate(`/post/${encodeURIComponent(slug)}`);
      };
      card.addEventListener("click", open);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      });
    });
  };
  bindGridClicks();

  document.getElementById("filter-pills")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-cat]");
    if (!btn) return;
    state.activeCategory = btn.getAttribute("data-cat") || "All";
    document.querySelectorAll("#filter-pills .pill").forEach((p) => {
      p.classList.toggle("active", p.getAttribute("data-cat") === state.activeCategory);
    });
    gridEl.innerHTML = renderPostCardsHtml(getFilteredPosts());
    bindGridClicks();
  });

  document.getElementById("inline-search")?.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    gridEl.innerHTML = renderPostCardsHtml(getFilteredPosts());
    bindGridClicks();
  });

  const destroyCanvas = mountHeroCanvas(document.getElementById("neural-canvas"));
  state.cleanupView = destroyCanvas;
}

function enhanceCodeBlocks(container) {
  container.querySelectorAll("pre").forEach((pre) => {
    const lang = pre.getAttribute("data-lang") || "code";
    const wrapper = document.createElement("div");
    wrapper.className = "code-block-wrap";

    const header = document.createElement("div");
    header.className = "code-header";

    const langSpan = document.createElement("span");
    langSpan.textContent = lang.toUpperCase();

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "复制代码";
    copyBtn.addEventListener("click", async () => {
      const text = pre.textContent || "";
      try {
        await navigator.clipboard.writeText(text);
        copyBtn.textContent = "已复制 ✓";
        setTimeout(() => {
          copyBtn.textContent = "复制代码";
        }, 1600);
      } catch {
        copyBtn.textContent = "复制失败";
      }
    });

    header.append(langSpan, copyBtn);
    pre.parentNode.insertBefore(wrapper, pre);
    wrapper.append(header, pre);
  });
}

async function renderPostView(slug) {
  appEl.innerHTML = `<div class="info-card mono">LOADING SIGNAL // ${escapeHtml(slug)}...</div>`;

  const res = await fetch(`/api/posts/${encodeURIComponent(slug)}`);
  if (!res.ok) {
    appEl.innerHTML = `
      <div class="info-card">
        <h2>404 // 信号未找到</h2>
        <p>未能找到路径对应的文章日志。</p>
        <button type="button" class="reader-back" id="back-home-404">← 返回 Signals 首页</button>
      </div>
    `;
    document.getElementById("back-home-404")?.addEventListener("click", () => navigate("/"));
    return;
  }

  const data = await res.json();
  const { post, prev, next } = data;
  document.title = `${post.title} — WESTLAKE.SARL`;

  const tagsHtml = post.tags
    .map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`)
    .join("");

  const tocHtml = (post.toc || [])
    .map(
      (item, i) => `
      <li>
        <a href="#${escapeHtml(item.id)}" class="toc-link ${i === 0 ? "active" : ""}" data-toc-id="${escapeHtml(item.id)}">
          ${escapeHtml(item.text)}
        </a>
      </li>
    `
    )
    .join("");

  const resonated = state.resonatedSlugs.has(post.slug);

  appEl.innerHTML = `
    <button type="button" class="reader-back" id="reader-back">← 返回所有日志</button>
    <div class="reader-layout">
      <article class="article-surface">
        <div class="article-meta">
          <span class="log-id">${escapeHtml(post.code)}</span>
          <span class="category-badge">${escapeHtml(post.category)}</span>
          <span>${escapeHtml(post.date)}</span>
          <span>阅读约 ${escapeHtml(post.readTime)}</span>
        </div>
        <h1 class="article-title">${escapeHtml(post.title)}</h1>
        <p class="article-summary">${escapeHtml(post.summary)}</p>
        <div class="tag-row" style="margin-bottom: 24px;">${tagsHtml}</div>

        <div id="article-body" class="article-body">${post.contentHtml}</div>

        <div class="resonance-bar">
          <div>
            <div style="font-weight: 600; color: var(--text-strong);">喜欢这篇技术信号吗？</div>
            <div class="mono" style="font-size: 12px; color: var(--muted);">点击右侧按钮向边缘节点发送一次实时共鸣（Worker 计数）。</div>
          </div>
          <button type="button" id="resonate-btn" class="resonate-btn ${resonated ? "active" : ""}">
            <span>⚡ 发送共鸣</span>
            <span id="resonate-count" class="mono">${post.resonances}</span>
          </button>
        </div>

        <nav class="adjacent-nav" aria-label="上下篇导航">
          ${
            prev
              ? `<div class="adj-card" data-adj-slug="${escapeHtml(prev.slug)}">
                  <div class="adj-label">← PREV // ${escapeHtml(prev.code)}</div>
                  <div class="adj-title">${escapeHtml(prev.title)}</div>
                </div>`
              : `<div></div>`
          }
          ${
            next
              ? `<div class="adj-card" data-adj-slug="${escapeHtml(next.slug)}">
                  <div class="adj-label">NEXT // ${escapeHtml(next.code)} →</div>
                  <div class="adj-title">${escapeHtml(next.title)}</div>
                </div>`
              : `<div></div>`
          }
        </nav>
      </article>

      <aside class="toc-panel" aria-label="文章目录">
        <h2 class="toc-title">On This Signal</h2>
        <ul class="toc-list" id="toc-list">${tocHtml}</ul>
      </aside>
    </div>
  `;

  enhanceCodeBlocks(document.getElementById("article-body"));

  document.getElementById("reader-back")?.addEventListener("click", () => navigate("/"));
  appEl.querySelectorAll("[data-adj-slug]").forEach((el) => {
    el.addEventListener("click", () => {
      const target = el.getAttribute("data-adj-slug");
      if (target) navigate(`/post/${encodeURIComponent(target)}`);
    });
  });

  const resonateBtn = document.getElementById("resonate-btn");
  const resonateCount = document.getElementById("resonate-count");
  resonateBtn?.addEventListener("click", async () => {
    resonateBtn.disabled = true;
    try {
      const r = await fetch(`/api/posts/${encodeURIComponent(post.slug)}/resonate`, {
        method: "POST",
      });
      if (r.ok) {
        const resData = await r.json();
        resonateCount.textContent = String(resData.resonances);
        state.resonatedSlugs.add(post.slug);
        resonateBtn.classList.add("active");
        const cached = state.posts.find((p) => p.slug === post.slug);
        if (cached) cached.resonances = resData.resonances;
      }
    } finally {
      resonateBtn.disabled = false;
    }
  });

  // Reading progress bar & TOC scroll-spy
  const onScroll = () => {
    const doc = document.documentElement;
    const total = doc.scrollHeight - doc.clientHeight;
    const pct = total > 0 ? Math.min(100, Math.max(0, (window.scrollY / total) * 100)) : 0;
    if (progressEl) progressEl.style.width = `${pct.toFixed(1)}%`;
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const headings = Array.from(document.querySelectorAll("#article-body h2[id]"));
  const tocObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const id = entry.target.id;
          document.querySelectorAll(".toc-link").forEach((link) => {
            link.classList.toggle("active", link.getAttribute("data-toc-id") === id);
          });
        }
      }
    },
    { rootMargin: "-20% 0px -65% 0px" }
  );
  headings.forEach((h) => tocObserver.observe(h));

  state.cleanupView = () => {
    window.removeEventListener("scroll", onScroll);
    tocObserver.disconnect();
    if (progressEl) progressEl.style.width = "0%";
  };
}

async function renderTopicsView() {
  document.title = "Topics — WESTLAKE.SARL";
  if (progressEl) progressEl.style.width = "0%";
  await ensurePostsLoaded();

  const grouped = state.categories.map((cat) => {
    const items = state.posts.filter((p) => p.category === cat);
    return { cat, items };
  });

  appEl.innerHTML = `
    <div style="margin-bottom: 24px;">
      <div class="eyebrow">TAXONOMY // SIGNAL MATRIX</div>
      <h1 class="hero-title" style="font-size: 2rem;">专题索引与技术标签</h1>
      <p class="hero-desc">按工程领域浏览全部技术日志，点击任意文章或标签可直接跳转。</p>
    </div>
    <div class="panel-grid">
      ${grouped
        .map(
          ({ cat, items }) => `
        <div class="info-card">
          <div class="card-top" style="margin-bottom: 12px;">
            <span class="log-id">${escapeHtml(cat.toUpperCase())}</span>
            <span class="category-badge">${items.length} 篇</span>
          </div>
          <div style="display:flex; flex-direction:column; gap:10px;">
            ${items
              .map(
                (p) => `
              <a href="/post/${escapeHtml(p.slug)}" data-topic-slug="${escapeHtml(p.slug)}" style="padding:10px 12px; border-radius:10px; border:1px solid var(--border); background:var(--bg-elevated); display:block;">
                <div class="mono" style="font-size:11px; color:var(--cyan);">${escapeHtml(p.code)} · ${escapeHtml(p.date)}</div>
                <div style="font-weight:600; color:var(--text-strong); margin-top:2px;">${escapeHtml(p.title)}</div>
              </a>
            `
              )
              .join("")}
          </div>
        </div>
      `
        )
        .join("")}
    </div>
  `;

  appEl.querySelectorAll("[data-topic-slug]").forEach((el) => {
    el.addEventListener("click", (e) => {
      e.preventDefault();
      navigate(`/post/${encodeURIComponent(el.getAttribute("data-topic-slug"))}`);
    });
  });
}

function renderAboutView() {
  document.title = "About — WESTLAKE.SARL";
  if (progressEl) progressEl.style.width = "0%";
  appEl.innerHTML = `
    <div style="margin-bottom: 24px;">
      <div class="eyebrow">SYSTEM ARCHITECTURE // WESTLAKE.SARL</div>
      <h1 class="hero-title" style="font-size: 2rem;">关于本技术博客站点</h1>
      <p class="hero-desc">运行在 Cloudflare Workers + D1 数据库之上的实时 Markdown 工程博客。</p>
    </div>
    <div class="panel-grid">
      <div class="info-card">
        <h3>架构栈（Edge-Native + D1）</h3>
        <p>采用 Cloudflare Workers + Static Assets + D1（SQLite）架构。所有文章、草稿与共鸣计数持久化在 D1 数据库中，动态接口与 RSS 2.0 Feed 由全球边缘节点实时渲染输出。</p>
        <div class="tag-row">
          <span class="tag-chip">Cloudflare Workers</span>
          <span class="tag-chip">Cloudflare D1</span>
          <span class="tag-chip">Static Assets</span>
          <span class="tag-chip">RSS 2.0</span>
        </div>
      </div>
      <div class="info-card">
        <h3>在线 Markdown 写作后台</h3>
        <p>访问 <a href="/admin" data-route="/admin" style="color:var(--cyan); text-decoration:underline;">Studio (/admin)</a> 即可通过实时分屏 Markdown 编辑器随时随地创作、预览、保存草稿并发布上线。</p>
        <div class="tag-row">
          <span class="tag-chip">Markdown Studio</span>
          <span class="tag-chip">⌘K Command Palette</span>
          <span class="tag-chip">Live Telemetry</span>
        </div>
      </div>
    </div>
  `;
}

/* ---------------- Online Markdown Studio (/admin) ---------------- */

function getAdminHeaders(extra = {}) {
  const token = localStorage.getItem(ADMIN_TOKEN_KEY) || "";
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function adminApiFetch(path, options = {}) {
  const headers = getAdminHeaders(options.headers || {});
  if (options.body && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function insertAtCursor(textarea, before, after = "", placeholder = "") {
  const start = textarea.selectionStart ?? 0;
  const end = textarea.selectionEnd ?? 0;
  const selected = textarea.value.slice(start, end) || placeholder;
  const replacement = `${before}${selected}${after}`;
  textarea.setRangeText(replacement, start, end, "select");
  textarea.focus();
  textarea.dispatchEvent(new Event("input"));
}

function renderAdminLogin(errorMsg = "") {
  document.title = "Studio Login — WESTLAKE.SARL";
  appEl.innerHTML = `
    <div class="admin-auth-card">
      <div class="eyebrow" style="margin-bottom:14px;">STUDIO ACCESS // AUTHENTICATION</div>
      <h1>登录在线 Markdown 写作后台</h1>
      <p style="color:var(--muted); font-size:0.93rem; margin:0 0 18px;">
        请输入管理员口令（<code>ADMIN_TOKEN</code>），或通过已配置的 Cloudflare Access 会话进入。
      </p>
      <form id="admin-login-form" style="display:flex; flex-direction:column; gap:12px;">
        <div class="field-group">
          <label class="field-label" for="admin-token-input">ADMIN TOKEN</label>
          <input
            id="admin-token-input"
            class="field-input mono"
            type="password"
            placeholder="本地开发默认口令见 .dev.vars（westlake-local-admin）"
            autocomplete="current-password"
            required
          />
        </div>
        ${
          errorMsg
            ? `<div class="studio-toast err">${escapeHtml(errorMsg)}</div>`
            : ""
        }
        <div style="display:flex; gap:10px; align-items:center; justify-content:space-between; margin-top:4px;">
          <button type="button" class="btn-secondary" id="auth-back-home">← 返回首页</button>
          <button type="submit" class="btn-primary">验证并进入 Studio</button>
        </div>
      </form>
    </div>
  `;

  document.getElementById("auth-back-home")?.addEventListener("click", () => navigate("/"));
  document.getElementById("admin-login-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const token = document.getElementById("admin-token-input")?.value.trim() || "";
    if (!token) return;
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    const check = await adminApiFetch("/api/admin/session");
    if (!check.ok) {
      localStorage.removeItem(ADMIN_TOKEN_KEY);
      renderAdminLogin(check.data?.error || `鉴权失败（HTTP ${check.status}）`);
      return;
    }
    await renderAdminStudio(check.data);
  });
}

async function renderAdminStudio(session) {
  document.title = "Markdown Studio — WESTLAKE.SARL";
  const listRes = await adminApiFetch("/api/admin/posts");
  if (!listRes.ok) {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    renderAdminLogin(listRes.data?.error || "登录状态已失效，请重新验证");
    return;
  }

  let adminPosts = listRes.data.posts || [];
  let activeId = null;
  let sidebarFilter = "all";
  let sidebarQuery = "";
  let splitMode = "split";

  const makeBlankDraft = () => ({
    id: null,
    title: "",
    slug: "",
    code: "",
    category: "Edge Computing",
    tags: ["Cloudflare", "Notes"],
    accent: "cyan",
    date: new Date().toISOString().slice(0, 10),
    summary: "",
    featured: false,
    status: "draft",
    contentMd: `在这里输入正文段落，支持 **加粗**、*斜体*、\`行内代码\` 与 [链接](https://westlake.sarl)。

## 一、核心背景

> 提示：右侧目录会自动提取所有 \`## 二级标题\`。

## 二、代码与架构实践

\`\`\`javascript
export default {
  async fetch(request) {
    return Response.json({ ok: true, domain: "westlake.sarl" });
  },
};
\`\`\`
`,
  });

  appEl.innerHTML = `
    <div class="admin-shell">
      <div class="admin-topbar">
        <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
          <span class="eyebrow" style="margin:0;">MARKDOWN STUDIO // D1 PERSISTENCE</span>
          <span class="mono" style="font-size:12px; color:var(--muted);">
            AUTH: ${escapeHtml(session.mode)} (${escapeHtml(session.user)})
          </span>
        </div>
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
          <button type="button" class="btn-primary" id="studio-new-btn">+ 新建文章</button>
          <button type="button" class="btn-secondary" id="studio-logout-btn">退出登录</button>
        </div>
      </div>

      <div class="admin-grid">
        <aside class="admin-sidebar">
          <input
            id="studio-side-search"
            class="field-input"
            type="search"
            placeholder="搜索文章或编号..."
          />
          <div class="md-btn-group" id="studio-status-tabs">
            <button type="button" class="md-btn active" data-st="all">全部</button>
            <button type="button" class="md-btn" data-st="published">已发布</button>
            <button type="button" class="md-btn" data-st="draft">草稿</button>
          </div>
          <div id="studio-post-list" class="admin-sidebar-list"></div>
        </aside>

        <section class="admin-workspace">
          <div class="meta-grid">
            <div class="field-group span-2">
              <label class="field-label" for="ed-title">文章标题 *</label>
              <input id="ed-title" class="field-input" type="text" placeholder="例如：构建全球低延迟边缘 API" />
            </div>
            <div class="field-group">
              <label class="field-label" for="ed-slug">URL Slug（留空自动生成）</label>
              <input id="ed-slug" class="field-input mono" type="text" placeholder="my-new-signal" />
            </div>

            <div class="field-group">
              <label class="field-label" for="ed-code">日志编号（留空自增）</label>
              <input id="ed-code" class="field-input mono" type="text" placeholder="LOG-006" />
            </div>
            <div class="field-group">
              <label class="field-label" for="ed-category">技术分类</label>
              <input id="ed-category" class="field-input" type="text" placeholder="Edge Computing" />
            </div>
            <div class="field-group">
              <label class="field-label" for="ed-tags">标签（英文逗号分隔）</label>
              <input id="ed-tags" class="field-input" type="text" placeholder="Cloudflare, D1, Markdown" />
            </div>

            <div class="field-group">
              <label class="field-label" for="ed-accent">强调色</label>
              <select id="ed-accent" class="field-select">
                <option value="cyan">Cyan（电光青）</option>
                <option value="emerald">Emerald（荧光绿）</option>
                <option value="violet">Violet（星云紫）</option>
                <option value="amber">Amber（琥珀金）</option>
                <option value="blue">Blue（深空蓝）</option>
              </select>
            </div>
            <div class="field-group">
              <label class="field-label" for="ed-date">发布日期</label>
              <input id="ed-date" class="field-input mono" type="date" />
            </div>
            <div class="field-group" style="justify-content:flex-end;">
              <label style="display:flex; align-items:center; gap:8px; height:36px; cursor:pointer; font-size:13px;">
                <input id="ed-featured" type="checkbox" />
                <span>设为精选 Spotlight</span>
              </label>
            </div>

            <div class="field-group span-3">
              <label class="field-label" for="ed-summary">摘要（留空将自动截取正文）</label>
              <input id="ed-summary" class="field-input" type="text" placeholder="一句话概括文章核心结论..." />
            </div>
          </div>

          <div class="md-toolbar">
            <div class="md-btn-group">
              <button type="button" class="md-btn" data-md="h2">H2</button>
              <button type="button" class="md-btn" data-md="bold">加粗</button>
              <button type="button" class="md-btn" data-md="code">行内代码</button>
              <button type="button" class="md-btn" data-md="fence">代码块</button>
              <button type="button" class="md-btn" data-md="quote">引用</button>
              <button type="button" class="md-btn" data-md="list">列表</button>
              <button type="button" class="md-btn" data-md="link">链接</button>
            </div>
            <div class="md-btn-group" id="studio-view-modes">
              <span id="studio-live-stats" class="mono" style="font-size:11px; color:var(--faint); margin-right:6px;"></span>
              <button type="button" class="md-btn active" data-mode="split">分屏</button>
              <button type="button" class="md-btn" data-mode="edit">仅编辑</button>
              <button type="button" class="md-btn" data-mode="preview">仅预览</button>
            </div>
          </div>

          <div id="studio-split" class="studio-split">
            <div class="studio-editor-wrap">
              <textarea
                id="ed-markdown"
                class="studio-textarea"
                placeholder="使用 Markdown 编写文章...（支持 Tab 缩进、⌘S / Ctrl+S 快速保存）"
              ></textarea>
            </div>
            <div class="studio-preview-wrap">
              <div id="ed-preview" class="article-body"></div>
            </div>
          </div>

          <div class="studio-actions">
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
              <button type="button" class="btn-secondary" id="studio-save-draft">保存草稿</button>
              <button type="button" class="btn-primary" id="studio-publish-btn">发布上线</button>
              <button type="button" class="btn-secondary" id="studio-view-live" hidden>预览前台 →</button>
              <button type="button" class="btn-danger" id="studio-delete-btn" hidden>删除文章</button>
            </div>
            <span id="studio-toast" class="studio-toast"></span>
          </div>
        </section>
      </div>
    </div>
  `;

  const listEl = document.getElementById("studio-post-list");
  const titleInput = document.getElementById("ed-title");
  const slugInput = document.getElementById("ed-slug");
  const codeInput = document.getElementById("ed-code");
  const catInput = document.getElementById("ed-category");
  const tagsInput = document.getElementById("ed-tags");
  const accentSelect = document.getElementById("ed-accent");
  const dateInput = document.getElementById("ed-date");
  const featuredCheck = document.getElementById("ed-featured");
  const summaryInput = document.getElementById("ed-summary");
  const mdTextarea = document.getElementById("ed-markdown");
  const previewEl = document.getElementById("ed-preview");
  const liveStatsEl = document.getElementById("studio-live-stats");
  const splitEl = document.getElementById("studio-split");
  const toastEl = document.getElementById("studio-toast");
  const viewLiveBtn = document.getElementById("studio-view-live");
  const deleteBtn = document.getElementById("studio-delete-btn");

  const showToast = (msg, isError = false) => {
    toastEl.textContent = msg;
    toastEl.classList.toggle("err", isError);
  };

  const syncPreview = () => {
    const rendered = renderMarkdown(mdTextarea.value);
    previewEl.innerHTML = rendered.html || `<p style="color:var(--faint);">开始输入 Markdown 以实时预览...</p>`;
    enhanceCodeBlocks(previewEl);
    liveStatsEl.textContent = `${rendered.readTime} · ${rendered.toc.length} TOC`;
  };

  const fillEditor = (post) => {
    activeId = post.id ?? null;
    titleInput.value = post.title || "";
    slugInput.value = post.slug || "";
    codeInput.value = post.code || "";
    catInput.value = post.category || "Edge Computing";
    tagsInput.value = Array.isArray(post.tags) ? post.tags.join(", ") : "";
    accentSelect.value = post.accent || "cyan";
    dateInput.value = post.date || new Date().toISOString().slice(0, 10);
    featuredCheck.checked = Boolean(post.featured);
    summaryInput.value = post.summary || "";
    mdTextarea.value = post.contentMd || "";

    viewLiveBtn.hidden = !(activeId && post.status === "published" && post.slug);
    deleteBtn.hidden = !activeId;
    syncPreview();
    renderSidebarList();
  };

  const renderSidebarList = () => {
    const filtered = adminPosts.filter((p) => {
      const stOk = sidebarFilter === "all" || p.status === sidebarFilter;
      const q = sidebarQuery.trim().toLowerCase();
      const qOk =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q);
      return stOk && qOk;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `<div style="padding:18px; text-align:center; color:var(--faint); font-size:13px;">暂无文章</div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map(
        (p) => `
      <button type="button" class="admin-post-item ${p.id === activeId ? "active" : ""}" data-admin-id="${p.id}">
        <div class="card-top">
          <span class="log-id">${escapeHtml(p.code)}</span>
          <span class="status-pill ${escapeHtml(p.status)}">${p.status === "published" ? "PUB" : "DRAFT"}</span>
        </div>
        <div class="admin-post-title">${escapeHtml(p.title)}</div>
      </button>
    `
      )
      .join("");

    listEl.querySelectorAll("[data-admin-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = Number(btn.getAttribute("data-admin-id"));
        showToast("正在加载文章...");
        const detail = await adminApiFetch(`/api/admin/posts/${id}`);
        if (detail.ok && detail.data?.post) {
          fillEditor(detail.data.post);
          showToast("");
        } else {
          showToast(detail.data?.error || "加载失败", true);
        }
      });
    });
  };

  const refreshAdminPosts = async () => {
    const latest = await adminApiFetch("/api/admin/posts");
    if (latest.ok) {
      adminPosts = latest.data.posts || [];
      renderSidebarList();
    }
    state.posts = [];
  };

  const savePost = async (targetStatus) => {
    const payload = {
      title: titleInput.value.trim(),
      slug: slugInput.value.trim(),
      code: codeInput.value.trim(),
      category: catInput.value.trim() || "Engineering",
      tags: tagsInput.value
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      accent: accentSelect.value,
      published_at: dateInput.value,
      featured: featuredCheck.checked,
      summary: summaryInput.value.trim(),
      content_md: mdTextarea.value,
      status: targetStatus,
    };

    showToast(targetStatus === "published" ? "正在发布到 D1..." : "正在保存草稿...");
    const isUpdate = Boolean(activeId);
    const res = await adminApiFetch(
      isUpdate ? `/api/admin/posts/${activeId}` : "/api/admin/posts",
      {
        method: isUpdate ? "PUT" : "POST",
        body: JSON.stringify(payload),
      }
    );

    if (!res.ok) {
      showToast(res.data?.error || `保存失败（HTTP ${res.status}）`, true);
      return;
    }

    const saved = res.data.post;
    await refreshAdminPosts();
    fillEditor(saved);
    showToast(
      targetStatus === "published"
        ? `已发布到 D1 (${saved.code} · /post/${saved.slug})`
        : `草稿已保存到 D1 (${saved.code})`
    );
  };

  mdTextarea.addEventListener("input", syncPreview);
  mdTextarea.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      insertAtCursor(mdTextarea, "  ");
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      const current = adminPosts.find((p) => p.id === activeId);
      savePost(current?.status === "published" ? "published" : "draft");
    }
  });

  document.querySelectorAll("[data-md]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.getAttribute("data-md");
      if (action === "h2") insertAtCursor(mdTextarea, "\n## ", "\n", "二级标题");
      else if (action === "bold") insertAtCursor(mdTextarea, "**", "**", "加粗文本");
      else if (action === "code") insertAtCursor(mdTextarea, "`", "`", "code");
      else if (action === "fence")
        insertAtCursor(mdTextarea, "\n```javascript\n", "\n```\n", 'console.log("westlake.sarl");');
      else if (action === "quote") insertAtCursor(mdTextarea, "\n> ", "\n", "引用内容");
      else if (action === "list") insertAtCursor(mdTextarea, "\n- ", "\n", "列表项");
      else if (action === "link") insertAtCursor(mdTextarea, "[", "](https://westlake.sarl)", "链接标题");
    });
  });

  document.getElementById("studio-view-modes")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mode]");
    if (!btn) return;
    splitMode = btn.getAttribute("data-mode") || "split";
    splitEl.className = `studio-split${splitMode === "split" ? "" : ` mode-${splitMode}`}`;
    document.querySelectorAll("#studio-view-modes [data-mode]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-mode") === splitMode);
    });
  });

  document.getElementById("studio-side-search")?.addEventListener("input", (e) => {
    sidebarQuery = e.target.value;
    renderSidebarList();
  });

  document.getElementById("studio-status-tabs")?.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-st]");
    if (!btn) return;
    sidebarFilter = btn.getAttribute("data-st") || "all";
    document.querySelectorAll("#studio-status-tabs [data-st]").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-st") === sidebarFilter);
    });
    renderSidebarList();
  });

  document.getElementById("studio-new-btn")?.addEventListener("click", () => {
    fillEditor(makeBlankDraft());
    showToast("已切换至新建文章草稿");
  });

  document.getElementById("studio-logout-btn")?.addEventListener("click", () => {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    renderAdminLogin("已退出登录");
  });

  document.getElementById("studio-save-draft")?.addEventListener("click", () => savePost("draft"));
  document.getElementById("studio-publish-btn")?.addEventListener("click", () => savePost("published"));
  viewLiveBtn?.addEventListener("click", () => {
    const slug = slugInput.value.trim();
    if (slug) navigate(`/post/${encodeURIComponent(slug)}`);
  });

  deleteBtn?.addEventListener("click", async () => {
    if (!activeId) return;
    if (!window.confirm("确定要从 D1 数据库永久删除这篇文章吗？")) return;
    const res = await adminApiFetch(`/api/admin/posts/${activeId}`, { method: "DELETE" });
    if (!res.ok) {
      showToast(res.data?.error || "删除失败", true);
      return;
    }
    await refreshAdminPosts();
    fillEditor(makeBlankDraft());
    showToast("文章已从 D1 删除");
  });

  if (adminPosts.length > 0) {
    const first = await adminApiFetch(`/api/admin/posts/${adminPosts[0].id}`);
    if (first.ok && first.data?.post) {
      fillEditor(first.data.post);
      return;
    }
  }
  fillEditor(makeBlankDraft());
}

async function renderAdminView() {
  if (progressEl) progressEl.style.width = "0%";
  const check = await adminApiFetch("/api/admin/session");
  if (!check.ok) {
    renderAdminLogin("");
    return;
  }
  await renderAdminStudio(check.data);
}

async function renderRoute() {
  if (state.cleanupView) {
    state.cleanupView();
    state.cleanupView = null;
  }

  const pathname = window.location.pathname;
  updateActiveNav(pathname);
  window.scrollTo({ top: 0, behavior: "auto" });

  if (pathname === "/topics") {
    await renderTopicsView();
    return;
  }
  if (pathname === "/about") {
    renderAboutView();
    return;
  }
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    await renderAdminView();
    return;
  }
  if (pathname.startsWith("/post/")) {
    const slug = decodeURIComponent(pathname.slice("/post/".length).replace(/\/+$/, ""));
    await renderPostView(slug);
    return;
  }
  await renderHomeView();
}

/* ---------------- Command Palette (⌘K / Ctrl+K) ---------------- */

function buildCommandItems(query) {
  const q = query.trim().toLowerCase();
  const postItems = state.posts
    .filter(
      (p) =>
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
    )
    .map((p) => ({
      title: `${p.code} · ${p.title}`,
      meta: p.category,
      action: () => navigate(`/post/${encodeURIComponent(p.slug)}`),
    }));

  const actions = [
    {
      title: "切换主题（Dark / Lab Light）",
      meta: "THEME",
      action: () => {
        const current = document.documentElement.getAttribute("data-theme");
        applyTheme(current === "light" ? "dark" : "light");
      },
    },
    {
      title: "返回 Signals 首页",
      meta: "ROUTE /",
      action: () => navigate("/"),
    },
    {
      title: "浏览 Topics 专题索引",
      meta: "ROUTE /topics",
      action: () => navigate("/topics"),
    },
    {
      title: "打开在线写作后台（Markdown Studio）",
      meta: "ROUTE /admin",
      action: () => navigate("/admin"),
    },
    {
      title: "查看 About 系统架构",
      meta: "ROUTE /about",
      action: () => navigate("/about"),
    },
    {
      title: "订阅 RSS 2.0 Feed (/rss.xml)",
      meta: "XML",
      action: () => window.open("/rss.xml", "_blank", "noopener"),
    },
  ].filter((a) => !q || a.title.toLowerCase().includes(q) || a.meta.toLowerCase().includes(q));

  return [...postItems, ...actions];
}

function renderCommandResults() {
  state.cmdItems = buildCommandItems(cmdInput.value);
  if (state.cmdSelectedIndex >= state.cmdItems.length) {
    state.cmdSelectedIndex = Math.max(0, state.cmdItems.length - 1);
  }

  if (state.cmdItems.length === 0) {
    cmdResults.innerHTML = `<div style="padding: 18px; text-align:center; color: var(--muted);">没有匹配的文章或命令</div>`;
    return;
  }

  cmdResults.innerHTML = state.cmdItems
    .map(
      (item, idx) => `
      <button type="button" class="cmd-item ${idx === state.cmdSelectedIndex ? "selected" : ""}" data-cmd-idx="${idx}">
        <span class="cmd-item-title">${escapeHtml(item.title)}</span>
        <span class="cmd-item-meta">${escapeHtml(item.meta)}</span>
      </button>
    `
    )
    .join("");

  cmdResults.querySelectorAll("[data-cmd-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-cmd-idx"));
      const item = state.cmdItems[idx];
      closeCommandPalette();
      item?.action();
    });
  });
}

async function openCommandPalette() {
  await ensurePostsLoaded();
  state.cmdOpen = true;
  state.cmdSelectedIndex = 0;
  cmdBackdrop.hidden = false;
  cmdInput.value = "";
  renderCommandResults();
  cmdInput.focus();
}

function closeCommandPalette() {
  state.cmdOpen = false;
  cmdBackdrop.hidden = true;
}

function initCommandPalette() {
  document.getElementById("open-cmd-btn")?.addEventListener("click", openCommandPalette);
  cmdBackdrop?.addEventListener("click", (e) => {
    if (e.target === cmdBackdrop) closeCommandPalette();
  });

  cmdInput?.addEventListener("input", () => {
    state.cmdSelectedIndex = 0;
    renderCommandResults();
  });

  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (state.cmdOpen) closeCommandPalette();
      else openCommandPalette();
      return;
    }

    if (!state.cmdOpen) return;

    if (e.key === "Escape") {
      e.preventDefault();
      closeCommandPalette();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (state.cmdItems.length > 0) {
        state.cmdSelectedIndex = (state.cmdSelectedIndex + 1) % state.cmdItems.length;
        renderCommandResults();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (state.cmdItems.length > 0) {
        state.cmdSelectedIndex =
          (state.cmdSelectedIndex - 1 + state.cmdItems.length) % state.cmdItems.length;
        renderCommandResults();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = state.cmdItems[state.cmdSelectedIndex];
      closeCommandPalette();
      item?.action();
    }
  });
}

/* ---------------- Bootstrap ---------------- */

function initNavigation() {
  document.addEventListener("click", (e) => {
    const link = e.target.closest("a[data-route]");
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const target = link.getAttribute("data-route");
    if (target) navigate(target);
  });

  window.addEventListener("popstate", () => {
    renderRoute();
  });
}

initTheme();
startClock();
initNavigation();
initCommandPalette();
fetchTelemetry();
renderRoute();
