import { estimateReadTime, renderMarkdown } from "./markdown.js";

const VALID_ACCENTS = new Set(["cyan", "emerald", "violet", "amber", "blue"]);
const VALID_STATUSES = new Set(["draft", "published"]);

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function logRequest(request, status, event = "http_request") {
  const url = new URL(request.url);
  console.log(
    JSON.stringify({
      event,
      method: request.method,
      path: url.pathname,
      status,
      colo: request.cf?.colo ?? "LOCAL",
    })
  );
}

function isSpaRoute(pathname) {
  return (
    pathname === "/topics" ||
    pathname === "/about" ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname.startsWith("/post/")
  );
}

function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const ab = enc.encode(String(a ?? ""));
  const bb = enc.encode(String(b ?? ""));
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i += 1) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function requireAdmin(request, env) {
  const trustAccess = String(env.TRUST_CF_ACCESS ?? "").toLowerCase() === "true";
  const accessEmail = request.headers.get("Cf-Access-Authenticated-User-Email");
  if (trustAccess && accessEmail) {
    return { authorized: true, mode: "cloudflare-access", user: accessEmail };
  }

  const configuredToken = typeof env.ADMIN_TOKEN === "string" ? env.ADMIN_TOKEN.trim() : "";
  if (!configuredToken) {
    return {
      authorized: false,
      status: 503,
      error: "Admin authentication is not configured on this Worker",
    };
  }

  const authHeader = request.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = match ? match[1].trim() : "";

  if (!provided || !constantTimeEqual(provided, configuredToken)) {
    return {
      authorized: false,
      status: 401,
      error: "Unauthorized: invalid or missing admin token",
    };
  }

  return { authorized: true, mode: "bearer-token", user: "admin" };
}

function parseTags(rawTags) {
  if (Array.isArray(rawTags)) {
    return rawTags.map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
  }
  if (typeof rawTags === "string") {
    try {
      const parsed = JSON.parse(rawTags);
      if (Array.isArray(parsed)) {
        return parsed.map((t) => String(t).trim()).filter(Boolean).slice(0, 10);
      }
    } catch {
      return rawTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 10);
    }
  }
  return [];
}

function sanitizeSlug(rawSlug, fallbackTitle) {
  const source = String(rawSlug || fallbackTitle || "")
    .trim()
    .toLowerCase();
  const ascii = source
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ascii || `signal-${Date.now().toString(36)}`;
}

function mapPostSummary(row) {
  return {
    id: row.id,
    slug: row.slug,
    code: row.code,
    title: row.title,
    summary: row.summary,
    date: row.published_at,
    readTime: row.read_time,
    category: row.category,
    tags: parseTags(row.tags_json),
    featured: Boolean(row.featured),
    accent: row.accent,
    status: row.status,
    resonances: Number(row.resonances ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPostDetail(row) {
  const rendered = renderMarkdown(row.content_md);
  return {
    ...mapPostSummary(row),
    contentMd: row.content_md,
    contentHtml: rendered.html,
    toc: rendered.toc,
    readTime: row.read_time || rendered.readTime,
  };
}

function escapeXml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function buildRssXml(origin, posts) {
  const siteUrl = origin || "https://westlake.sarl";
  const items = posts
    .map((post) => {
      const link = `${siteUrl}/post/${post.slug}`;
      const pubDate = new Date(`${post.date}T00:00:00Z`).toUTCString();
      return `    <item>
      <title>${escapeXml(`[${post.code}] ${post.title}`)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="true">${escapeXml(link)}</guid>
      <pubDate>${escapeXml(pubDate)}</pubDate>
      <category>${escapeXml(post.category)}</category>
      <description>${escapeXml(post.summary)}</description>
    </item>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>WESTLAKE.SARL // SIGNAL &amp; SYSTEMS</title>
    <link>${escapeXml(siteUrl)}</link>
    <description>探索边缘计算、AI 系统、设计工程与底层架构的科技博客</description>
    <language>zh-CN</language>
    <atom:link href="${escapeXml(`${siteUrl}/rss.xml`)}" rel="self" type="application/rss+xml" />
${items}
  </channel>
</rss>`;
}

async function nextLogCode(db) {
  const { results } = await db.prepare("SELECT code FROM posts").all();
  let maxNum = 0;
  for (const row of results || []) {
    const m = String(row.code || "").match(/(\d+)$/);
    if (m) {
      maxNum = Math.max(maxNum, Number(m[1]));
    }
  }
  return `LOG-${String(maxNum + 1).padStart(3, "0")}`;
}

async function normalizePostPayload(body, db, existingRow = null) {
  const title = String(body?.title ?? "").trim();
  const contentMd = String(body?.content_md ?? body?.contentMd ?? "").trim();
  if (!title) {
    return { error: "文章标题不能为空" };
  }
  if (!contentMd) {
    return { error: "Markdown 正文不能为空" };
  }

  const slug = sanitizeSlug(body?.slug || existingRow?.slug, title);
  const codeRaw = String(body?.code ?? "").trim();
  const code = codeRaw || existingRow?.code || (await nextLogCode(db));
  const summary =
    String(body?.summary ?? "").trim() ||
    contentMd
      .replace(/```[\s\S]*?```/g, "")
      .replace(/[#>*`\[\]\-]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
  const category = String(body?.category ?? "").trim() || "Engineering";
  const tags = parseTags(body?.tags ?? body?.tags_json ?? []);
  const accent = VALID_ACCENTS.has(body?.accent) ? body.accent : "cyan";
  const featured = body?.featured ? 1 : 0;
  const status = VALID_STATUSES.has(body?.status) ? body.status : "draft";
  const publishedAt =
    String(body?.published_at ?? body?.date ?? "").trim() ||
    existingRow?.published_at ||
    new Date().toISOString().slice(0, 10);
  const readTime = estimateReadTime(contentMd);

  return {
    data: {
      slug,
      code,
      title,
      summary,
      content_md: contentMd,
      category,
      tags_json: JSON.stringify(tags),
      accent,
      featured,
      status,
      published_at: publishedAt,
      read_time: readTime,
    },
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "GET" && pathname === "/api/hello") {
      const res = jsonResponse({
        ok: true,
        message: "Hello, World from Cloudflare Workers!",
        domain: "westlake.sarl",
        timestamp: new Date().toISOString(),
      });
      logRequest(request, 200, "api_hello");
      return res;
    }

    if (request.method === "GET" && pathname === "/api/telemetry") {
      const cf = request.cf ?? {};
      const countRow = await env.DB.prepare(
        "SELECT COUNT(*) AS count FROM posts WHERE status = 'published'"
      ).first();

      const res = jsonResponse({
        ok: true,
        domain: "westlake.sarl",
        colo: cf.colo ?? "LOCAL-DEV",
        country: cf.country ?? "EDGE",
        httpProtocol: cf.httpProtocol ?? "HTTP/1.1",
        tlsVersion: cf.tlsVersion ?? "TLSv1.3",
        postCount: Number(countRow?.count ?? 0),
        storage: "Cloudflare D1",
        timestamp: new Date().toISOString(),
      });
      logRequest(request, 200, "api_telemetry");
      return res;
    }

    if (request.method === "GET" && pathname === "/api/posts") {
      const categoryFilter = url.searchParams.get("category")?.trim() || "";
      const tagFilter = url.searchParams.get("tag")?.trim() || "";
      const queryFilter = url.searchParams.get("q")?.trim().toLowerCase() || "";

      const { results } = await env.DB.prepare(
        `SELECT id, slug, code, title, summary, category, tags_json, accent,
                featured, status, published_at, read_time, resonances,
                created_at, updated_at
         FROM posts
         WHERE status = 'published'
         ORDER BY published_at DESC, id DESC`
      ).all();

      const allPublished = (results || []).map(mapPostSummary);
      const categories = [...new Set(allPublished.map((p) => p.category))];
      const tags = [...new Set(allPublished.flatMap((p) => p.tags))];

      let filtered = allPublished;
      if (categoryFilter && categoryFilter !== "All") {
        filtered = filtered.filter((post) => post.category === categoryFilter);
      }
      if (tagFilter) {
        filtered = filtered.filter((post) => post.tags.includes(tagFilter));
      }
      if (queryFilter) {
        filtered = filtered.filter(
          (post) =>
            post.title.toLowerCase().includes(queryFilter) ||
            post.summary.toLowerCase().includes(queryFilter) ||
            post.code.toLowerCase().includes(queryFilter) ||
            post.category.toLowerCase().includes(queryFilter) ||
            post.tags.some((t) => t.toLowerCase().includes(queryFilter))
        );
      }

      const res = jsonResponse({
        ok: true,
        posts: filtered,
        categories,
        tags,
        total: filtered.length,
      });
      logRequest(request, 200, "api_posts_list");
      return res;
    }

    const resonateMatch = pathname.match(/^\/api\/posts\/([^/]+)\/resonate$/);
    if (request.method === "POST" && resonateMatch) {
      const slug = decodeURIComponent(resonateMatch[1]);
      const updated = await env.DB.prepare(
        `UPDATE posts
         SET resonances = resonances + 1,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE slug = ? AND status = 'published'
         RETURNING resonances`
      )
        .bind(slug)
        .first();

      if (!updated) {
        logRequest(request, 404, "api_resonate_not_found");
        return jsonResponse({ ok: false, error: "Post not found" }, 404);
      }

      logRequest(request, 200, "api_resonate");
      return jsonResponse({
        ok: true,
        slug,
        resonances: Number(updated.resonances),
      });
    }

    const postMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
    if (request.method === "GET" && postMatch) {
      const slug = decodeURIComponent(postMatch[1]);
      const row = await env.DB.prepare(
        `SELECT * FROM posts WHERE slug = ? AND status = 'published' LIMIT 1`
      )
        .bind(slug)
        .first();

      if (!row) {
        logRequest(request, 404, "api_post_not_found");
        return jsonResponse({ ok: false, error: "Post not found" }, 404);
      }

      const { results: ordered } = await env.DB.prepare(
        `SELECT slug, code, title
         FROM posts
         WHERE status = 'published'
         ORDER BY published_at DESC, id DESC`
      ).all();

      const list = ordered || [];
      const idx = list.findIndex((p) => p.slug === slug);
      const prev = idx > 0 ? list[idx - 1] : null;
      const next = idx !== -1 && idx < list.length - 1 ? list[idx + 1] : null;
      const post = mapPostDetail(row);

      logRequest(request, 200, "api_post_detail");
      return jsonResponse({
        ok: true,
        post,
        resonances: post.resonances,
        prev,
        next,
      });
    }

    if (request.method === "GET" && pathname === "/rss.xml") {
      const { results } = await env.DB.prepare(
        `SELECT slug, code, title, summary, category, tags_json, accent,
                featured, status, published_at, read_time, resonances,
                created_at, updated_at
         FROM posts
         WHERE status = 'published'
         ORDER BY published_at DESC, id DESC`
      ).all();

      const posts = (results || []).map(mapPostSummary);
      const xml = buildRssXml(url.origin, posts);
      logRequest(request, 200, "rss_feed");
      return new Response(xml, {
        status: 200,
        headers: {
          "content-type": "application/rss+xml; charset=utf-8",
          "cache-control": "public, max-age=120",
        },
      });
    }

    // ---------------- Admin Studio APIs (/api/admin/*) ----------------
    if (pathname.startsWith("/api/admin/")) {
      const auth = requireAdmin(request, env);
      if (!auth.authorized) {
        logRequest(request, auth.status, "admin_auth_rejected");
        return jsonResponse({ ok: false, error: auth.error }, auth.status);
      }

      if (request.method === "GET" && pathname === "/api/admin/session") {
        logRequest(request, 200, "admin_session");
        return jsonResponse({ ok: true, mode: auth.mode, user: auth.user });
      }

      if (request.method === "GET" && pathname === "/api/admin/posts") {
        const { results } = await env.DB.prepare(
          `SELECT id, slug, code, title, summary, category, tags_json, accent,
                  featured, status, published_at, read_time, resonances,
                  created_at, updated_at
           FROM posts
           ORDER BY updated_at DESC, id DESC`
        ).all();

        const posts = (results || []).map(mapPostSummary);
        logRequest(request, 200, "admin_posts_list");
        return jsonResponse({ ok: true, posts, total: posts.length });
      }

      if (request.method === "POST" && pathname === "/api/admin/posts") {
        let body;
        try {
          body = await request.json();
        } catch {
          return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
        }

        const normalized = await normalizePostPayload(body, env.DB);
        if (normalized.error) {
          return jsonResponse({ ok: false, error: normalized.error }, 400);
        }

        const d = normalized.data;
        try {
          const inserted = await env.DB.prepare(
            `INSERT INTO posts (
              slug, code, title, summary, content_md, category, tags_json,
              accent, featured, status, published_at, read_time
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING *`
          )
            .bind(
              d.slug,
              d.code,
              d.title,
              d.summary,
              d.content_md,
              d.category,
              d.tags_json,
              d.accent,
              d.featured,
              d.status,
              d.published_at,
              d.read_time
            )
            .first();

          logRequest(request, 201, "admin_post_create");
          return jsonResponse({ ok: true, post: mapPostDetail(inserted) }, 201);
        } catch (err) {
          const msg = String(err?.message || "");
          if (msg.includes("UNIQUE") || msg.includes("constraint")) {
            logRequest(request, 409, "admin_post_conflict");
            return jsonResponse(
              { ok: false, error: `Slug "${d.slug}" 已存在，请更换 Slug` },
              409
            );
          }
          throw err;
        }
      }

      const adminIdMatch = pathname.match(/^\/api\/admin\/posts\/(\d+)$/);
      if (adminIdMatch) {
        const postId = Number(adminIdMatch[1]);

        if (request.method === "GET") {
          const row = await env.DB.prepare("SELECT * FROM posts WHERE id = ?")
            .bind(postId)
            .first();
          if (!row) {
            logRequest(request, 404, "admin_post_not_found");
            return jsonResponse({ ok: false, error: "Post not found" }, 404);
          }
          logRequest(request, 200, "admin_post_get");
          return jsonResponse({ ok: true, post: mapPostDetail(row) });
        }

        if (request.method === "PUT") {
          const existing = await env.DB.prepare("SELECT * FROM posts WHERE id = ?")
            .bind(postId)
            .first();
          if (!existing) {
            logRequest(request, 404, "admin_post_not_found");
            return jsonResponse({ ok: false, error: "Post not found" }, 404);
          }

          let body;
          try {
            body = await request.json();
          } catch {
            return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
          }

          const normalized = await normalizePostPayload(body, env.DB, existing);
          if (normalized.error) {
            return jsonResponse({ ok: false, error: normalized.error }, 400);
          }

          const d = normalized.data;
          try {
            const updated = await env.DB.prepare(
              `UPDATE posts
               SET slug = ?,
                   code = ?,
                   title = ?,
                   summary = ?,
                   content_md = ?,
                   category = ?,
                   tags_json = ?,
                   accent = ?,
                   featured = ?,
                   status = ?,
                   published_at = ?,
                   read_time = ?,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
               WHERE id = ?
               RETURNING *`
            )
              .bind(
                d.slug,
                d.code,
                d.title,
                d.summary,
                d.content_md,
                d.category,
                d.tags_json,
                d.accent,
                d.featured,
                d.status,
                d.published_at,
                d.read_time,
                postId
              )
              .first();

            logRequest(request, 200, "admin_post_update");
            return jsonResponse({ ok: true, post: mapPostDetail(updated) });
          } catch (err) {
            const msg = String(err?.message || "");
            if (msg.includes("UNIQUE") || msg.includes("constraint")) {
              logRequest(request, 409, "admin_post_conflict");
              return jsonResponse(
                { ok: false, error: `Slug "${d.slug}" 已被其他文章占用` },
                409
              );
            }
            throw err;
          }
        }

        if (request.method === "DELETE") {
          const deleted = await env.DB.prepare(
            "DELETE FROM posts WHERE id = ? RETURNING id"
          )
            .bind(postId)
            .first();
          if (!deleted) {
            logRequest(request, 404, "admin_post_not_found");
            return jsonResponse({ ok: false, error: "Post not found" }, 404);
          }
          logRequest(request, 200, "admin_post_delete");
          return jsonResponse({ ok: true, deletedId: Number(deleted.id) });
        }
      }

      logRequest(request, 404, "admin_unknown");
      return jsonResponse({ ok: false, error: "Admin API route not found" }, 404);
    }

    if (pathname.startsWith("/api/")) {
      logRequest(request, 404, "api_unknown");
      return jsonResponse({ ok: false, error: "API route not found" }, 404);
    }

    if (
      (request.method === "GET" || request.method === "HEAD") &&
      isSpaRoute(pathname) &&
      env.ASSETS
    ) {
      const assetReq = new Request(new URL("/index.html", request.url), {
        method: request.method,
        headers: request.headers,
      });
      const assetRes = await env.ASSETS.fetch(assetReq);
      logRequest(request, assetRes.status, "spa_fallback");
      return assetRes;
    }

    logRequest(request, 404, "not_found");
    return new Response("Not Found", { status: 404 });
  },
};
