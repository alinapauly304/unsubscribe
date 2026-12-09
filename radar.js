import { scan, unsubscribe, archive } from "./gmail.js";

const $ = (id) => document.getElementById(id);
let senders = [];
let done = {}; // email -> { how, archived, at }

const ago = (t) => {
  const d = Math.floor((Date.now() - t) / 86400000);
  return d < 1 ? "today" : d < 30 ? `${d}d ago` : `${Math.floor(d / 30)}mo ago`;
};
const td = (cls, ...kids) => { const e = document.createElement("td"); if (cls) e.className = cls; e.append(...kids); return e; };
const status = (t) => ($("status").textContent = t);

function progress(text, frac) {
  status(text);
  $("prog").style.display = frac == null ? "none" : "block";
  $("prog").firstElementChild.style.width = `${Math.round((frac || 0) * 100)}%`;
}

function render() {
  const list = $("onlyNever").checked ? senders.filter((s) => s.unread === s.count) : senders;
  $("stats").hidden = $("tbl").hidden = !senders.length;
  $("empty").hidden = !!senders.length;
  if (!senders.length) return;
  $("s-senders").textContent = senders.length;
  $("s-emails").textContent = senders.reduce((a, s) => a + s.count, 0).toLocaleString();
  $("s-never").textContent = senders.filter((s) => s.unread === s.count).length;
  $("s-done").textContent = Object.keys(done).length;

  $("rows").replaceChildren(...list.map((s) => {
    const tr = document.createElement("tr");
    const opened = Math.round(((s.count - s.unread) / s.count) * 100);
    const chk = Object.assign(document.createElement("input"), { type: "checkbox", className: "sel" });
    chk.dataset.email = s.email;
    chk.onchange = updateBulk;

    const who = document.createElement("div"); who.className = "who";
    who.append(Object.assign(document.createElement("b"), { textContent: s.name }), Object.assign(document.createElement("span"), { textContent: s.email }));
    const pill = Object.assign(document.createElement("span"), {
      className: "pill " + (opened === 0 ? "" : opened < 25 ? "mid" : "ok"),
      textContent: opened === 0 ? "never" : opened + "%",
    });

    const acts = document.createElement("div"); acts.className = "acts";
    const result = Object.assign(document.createElement("span"), { className: "result" });
    if (done[s.email]) {
      tr.className = "done"; chk.disabled = true;
      result.textContent = label(done[s.email]);
      acts.append(result);
    } else {
      const u = Object.assign(document.createElement("button"), { textContent: "Unsubscribe + archive", className: "danger" });
      const a = Object.assign(document.createElement("button"), { textContent: "Archive only" });
      u.onclick = () => act([s], true);
      a.onclick = () => act([s], false);
      acts.append(result, u, a);
    }
    tr.append(td("", chk), td("", who), td("n", String(s.count)), td("", pill), td("n", ago(s.lastAt)), td("", acts));
    return tr;
  }));
  updateBulk();
}

const label = (d) => (d.how ? { "one-click": "✓ Unsubscribed", email: "✓ Unsubscribe email sent", "link-opened": "↗ Finish in opened tab" }[d.how] + " · " : "") + `${d.archived} archived`;

function updateBulk() {
  const n = document.querySelectorAll(".sel:checked").length;
  $("bulk").disabled = !n;
  $("bulk").textContent = n ? `Unsubscribe + archive ${n} selected` : "Unsubscribe + archive selected";
}

async function act(list, unsub) {
  // Ask for site access up-front, inside the click, for one-click unsubscribe POSTs.
  if (unsub) {
    const origins = [...new Set(list.filter((s) => s.oneClick && s.unsub?.https?.[0]).map((s) => new URL(s.unsub.https[0]).origin + "/*"))];
    if (origins.length) await chrome.permissions.request({ origins }).catch(() => false);
  }
  let i = 0;
  for (const s of list) {
    progress(`Cleaning ${s.name} (${++i}/${list.length})…`, i / list.length);
    try {
      const how = unsub ? await unsubscribe(s) : null;
      const archived = await archive(s.email);
      done[s.email] = { how, archived, at: Date.now() };
    } catch (e) {
      status(`${s.email}: ${e.message}`);
    }
  }
  await chrome.storage.local.set({ done });
  progress(`Done. ${list.length} sender${list.length > 1 ? "s" : ""} cleaned.`);
  render();
}

$("scan").onclick = async () => {
  $("scan").disabled = true;
  try {
    senders = await scan({ days: +$("days").value, max: +$("max").value, onProgress: progress });
    await chrome.storage.local.set({ senders, scannedAt: Date.now() });
    progress(`Scan finished: ${senders.length} mailing lists.`);
    render();
  } catch (e) {
    progress("Scan failed: " + e.message);
  } finally { $("scan").disabled = false; }
};
$("onlyNever").onchange = render;
$("all").onchange = (e) => { document.querySelectorAll(".sel:not(:disabled)").forEach((c) => (c.checked = e.target.checked)); updateBulk(); };
$("bulk").onclick = () => {
  const emails = new Set([...document.querySelectorAll(".sel:checked")].map((c) => c.dataset.email));
  act(senders.filter((s) => emails.has(s.email)), true);
};

// Restore last scan
const saved = await chrome.storage.local.get(["senders", "done", "scannedAt"]);
senders = saved.senders || []; done = saved.done || {};
if (saved.scannedAt) status(`Last scan ${ago(saved.scannedAt)}. Scan again to refresh.`);
render();
