// Gmail API helpers. Only metadata (headers + labels) is read, never message bodies.
const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/";

async function token(interactive = true) {
  const r = await chrome.identity.getAuthToken({ interactive });
  return typeof r === "string" ? r : r.token;
}

export async function api(path, opts = {}, attempt = 0) {
  const t = await token();
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json", ...(opts.headers || {}) },
  });
  if (res.status === 401 && attempt === 0) {
    await chrome.identity.removeCachedAuthToken({ token: t });
    return api(path, opts, 1);
  }
  if ((res.status === 429 || res.status >= 500) && attempt < 4) {
    await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    return api(path, opts, attempt + 1);
  }
  if (!res.ok) throw new Error(`Gmail API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

export async function listIds(q, max = Infinity) {
  const ids = [];
  let pageToken = "";
  do {
    const r = await api(`messages?maxResults=500&q=${encodeURIComponent(q)}${pageToken ? "&pageToken=" + pageToken : ""}`);
    (r.messages || []).forEach((m) => ids.push(m.id));
    pageToken = r.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

async function pool(items, n, fn, onEach) {
  let i = 0, done = 0;
  const out = new Array(items.length);
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      out[k] = await fn(items[k]).catch(() => null);
      onEach?.(++done, items.length);
    }
  }));
  return out;
}

export function parseFrom(v = "") {
  const m = v.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>/);
  const email = (m ? m[2] : v).trim().toLowerCase();
  return { name: (m && m[1].trim()) || email.split("@")[0], email };
}

export function parseListUnsub(v = "") {
  const urls = [...v.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
  return { https: urls.filter((u) => /^https:/i.test(u)), mailto: urls.filter((u) => /^mailto:/i.test(u)) };
}

// Scan recent mail, keep only list mail (has List-Unsubscribe), group by sender.
export async function scan({ days = 90, max = 2000, onProgress } = {}) {
  onProgress?.("Listing messages…", 0);
  const ids = await listIds(`newer_than:${days}d -in:sent -in:chats -in:drafts`, max);
  const qs = ["From", "List-Unsubscribe", "List-Unsubscribe-Post"].map((h) => "&metadataHeaders=" + h).join("");
  const msgs = await pool(ids, 8, (id) => api(`messages/${id}?format=metadata${qs}`),
    (d, n) => onProgress?.(`Reading headers ${d}/${n}`, d / n));

  const senders = new Map();
  for (const m of msgs) {
    if (!m) continue;
    const h = Object.fromEntries((m.payload?.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
    if (!h["list-unsubscribe"]) continue;
    const { name, email } = parseFrom(h.from);
    const at = Number(m.internalDate);
    const s = senders.get(email) || { name, email, count: 0, unread: 0, lastAt: 0, ids: [], unsub: null, oneClick: false };
    s.count++;
    if (m.labelIds?.includes("UNREAD")) s.unread++;
    s.ids.push(m.id);
    if (at > s.lastAt) {
      s.lastAt = at; s.name = name;
      s.unsub = parseListUnsub(h["list-unsubscribe"]);
      s.oneClick = /one-click/i.test(h["list-unsubscribe-post"] || "");
    }
    senders.set(email, s);
  }
  return [...senders.values()].sort((a, b) => b.unread / b.count - a.unread / a.count || b.count - a.count);
}

const b64url = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// Returns how it was done: "one-click" | "email" | "link-opened".
export async function unsubscribe(s) {
  const https = s.unsub?.https?.[0];
  if (s.oneClick && https) {
    const res = await fetch(https, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "List-Unsubscribe=One-Click",
    }).catch(() => null);
    if (res?.ok) return "one-click";
  }
  const mailto = s.unsub?.mailto?.[0];
  if (mailto) {
    const u = new URL(mailto);
    const to = decodeURIComponent(u.pathname);
    const subject = u.searchParams.get("subject") || "unsubscribe";
    const body = u.searchParams.get("body") || "unsubscribe";
    const raw = b64url(`To: ${to}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body}`);
    await api("messages/send", { method: "POST", body: JSON.stringify({ raw }) });
    return "email";
  }
  if (https) { chrome.tabs.create({ url: https, active: false }); return "link-opened"; }
  throw new Error("No unsubscribe method in headers");
}

// Archive everything from this sender still in the inbox (any age).
export async function archive(email) {
  const ids = await listIds(`from:(${email}) in:inbox`);
  for (let i = 0; i < ids.length; i += 1000) {
    await api("messages/batchModify", { method: "POST", body: JSON.stringify({ ids: ids.slice(i, i + 1000), removeLabelIds: ["INBOX"] }) });
  }
  return ids.length;
}
