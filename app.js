(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const { NAMES } = Rules;
const READY = "Line up the slab — label at the top";
const SHORT = { t1: "Tier 1", t2: "Tier 2", t3: "Tier 3", misc: "Tier 4", unk: "Unknown" };

let lists = store.get("ss.lists", Rules.DEFAULT_LISTS);
let slabs = store.get("ss.slabs", []);
let psaCache = store.get("ss.psa", {});
let settings = Object.assign({ sound: true, usepsa: true }, store.get("ss.settings", {}), { defco: "PSA" });   // PSA slabs only
let view = "all";
let psaAvailable = false;

/* ---------------- photos (kept in IndexedDB, so they don't fill up normal storage) ---------------- */
const photos = {};
const photoDB = (() => {
  let dbp = null;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("slab-photos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("p");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (mode, fn) => { const db = await open(); return new Promise((res) => { const t = db.transaction("p", mode); const out = fn(t.objectStore("p")); t.oncomplete = () => res(out && out.result); t.onerror = () => res(null); }); };
  return {
    put: (k, v) => tx("readwrite", s => s.put(v, k)).catch(() => {}),
    del: k => tx("readwrite", s => s.delete(k)).catch(() => {}),
    clear: () => tx("readwrite", s => s.clear()).catch(() => {}),
    async loadAll() {
      try {
        const db = await open();
        await new Promise(res => {
          const t = db.transaction("p", "readonly"), st = t.objectStore("p");
          const c = st.openCursor();
          c.onsuccess = () => { const cur = c.result; if (cur) { photos[cur.key] = cur.value; cur.continue(); } };
          t.oncomplete = res; t.onerror = res;
        });
      } catch (e) {}
    }
  };
})();
const PH = `<div class="ph"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8"/></svg></div>`;
const img = s => photos[s.id] ? `<img alt="" src="${photos[s.id]}">` : PH;

// Grab the whole slab inside the corner brackets as a small JPEG.
const snap = document.createElement("canvas");
function capturePhoto() {
  try {
    const v = $("video"); if (!v.videoWidth) return "";
    const vw = v.videoWidth, vh = v.videoHeight;
    const box = $("cam").getBoundingClientRect(), g = $("frame").getBoundingClientRect();
    const scale = Math.max(box.width / vw, box.height / vh);
    const offX = (vw * scale - box.width) / 2, offY = (vh * scale - box.height) / 2;
    const sx = (g.left - box.left + offX) / scale, sy = (g.top - box.top + offY) / scale;
    const sw = g.width / scale, sh = g.height / scale;
    snap.width = 360; snap.height = Math.round(360 * sh / sw);
    snap.getContext("2d").drawImage(v, sx, sy, sw, sh, 0, 0, snap.width, snap.height);
    return snap.toDataURL("image/jpeg", 0.78);
  } catch (e) { return ""; }
}

/* ---------------- status & feedback ---------------- */
function status(msg, err, busy) {
  const h = $("hint"); h.hidden = false;
  h.className = err ? "err" : "";
  h.innerHTML = (busy ? '<span class="dot"></span>' : "") + esc(msg);
}
let audio;
function beep() {
  if (!settings.sound) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 1320; o.type = "sine";
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.18);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.2);
  } catch (e) {}
  if (navigator.vibrate) navigator.vibrate(80);
}
function flash() { const f = $("flash"); f.classList.add("on"); requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove("on"))); }

/* ---------------- tiering ---------------- */
function buildSlab(info) {
  const text = [info.year, info.set, info.number ? "#" + info.number : "", info.name, info.desc].join(" ");
  const parsed = Rules.parseText(text, lists);
  return {
    id: info.cert || Math.random().toString(36).slice(2, 10),
    cert: info.cert || "",
    certSure: info.certSure !== false,
    name: info.name || "Unknown card",
    set: info.set || "",
    year: info.year || parsed.year || "",
    number: info.number || "",
    desc: info.desc || "",
    grade: { company: info.company || "", grade: info.grade || "", word: info.gradeWord || "", sure: !!info.gradeSure },
    franchise: parsed.franchise,
    flags: parsed.flags,
    source: info.source || "camera",
    at: Date.now(),
    override: null
  };
}
function reparse(s) { const p = Rules.parseText([s.year, s.set, s.number ? "#" + s.number : "", s.name, s.desc].join(" "), lists); s.franchise = p.franchise; s.flags = p.flags; }
function placed(s) {
  const r = Rules.classify(s, lists);
  return s.override ? { tier: s.override, why: "Moved by hand (rules said " + NAMES[r.tier] + ": " + r.why + ")" } : r;
}
function save() { store.set("ss.slabs", slabs); }

/* ---------------- PSA lookup ----------------
   Two ways: a server function at api/psa (Vercel), or straight from the phone with the
   user's own PSA token, which is kept only in this phone's storage (never in the code). */
let psaToken = store.get("ss.psatoken", "");
let psaState = "";   // "", "ok", "blocked", "badtoken", "limit"
function psaText() {
  if (!settings.usepsa) return "PSA lookup is switched off.";
  if (psaAvailable) return "PSA lookup is on (server).";
  if (!psaToken) return "Paste your PSA API token above to look up each cert on PSA.";
  return { ok: "PSA lookup is working.", blocked: "PSA refused the request from this browser. Label reading is used instead.",
    badtoken: "PSA rejected the token. Check it was pasted in full.", limit: "PSA's daily lookup limit is used up. Try again tomorrow." }[psaState]
    || "PSA token saved. It's checked on your next scan.";
}
async function checkPsa() {
  try {
    const r = await fetch("api/psa?ping=1", { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error("no api");
    psaAvailable = !!(await r.json()).ok;
  } catch (e) { psaAvailable = false; }
  $("psaPill").textContent = psaText();
}
function psaShape(c) {
  return { cert: String(c.CertNumber), year: c.Year || "", brand: c.Brand || "", category: c.Category || "",
    number: c.CardNumber || "", subject: c.Subject || "", variety: c.Variety || "", grade: c.CardGrade || "",
    gradeDescription: c.GradeDescription || "", population: c.TotalPopulation ?? null };
}
async function psaLookup(cert) {
  if (psaCache[cert]) return psaCache[cert];
  let j;
  if (psaAvailable) {
    const r = await fetch("api/psa?cert=" + encodeURIComponent(cert));
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("PSA " + r.status);
    j = await r.json();
  } else {
    let r;
    try {
      r = await fetch("https://api.psacard.com/publicapi/cert/GetByCertNumber/" + encodeURIComponent(cert),
        { headers: { Authorization: "bearer " + psaToken } });
    } catch (e) { psaState = "blocked"; $("psaPill").textContent = psaText(); throw e; }
    if (r.status === 401 || r.status === 403) { psaState = "badtoken"; $("psaPill").textContent = psaText(); throw new Error("token"); }
    if (r.status === 429) { psaState = "limit"; $("psaPill").textContent = psaText(); throw new Error("limit"); }
    if (r.status === 404 || r.status === 204) return null;
    if (!r.ok) throw new Error("PSA " + r.status);
    const body = await r.json();
    psaState = "ok"; $("psaPill").textContent = psaText();
    if (!body || !body.PSACert || !body.PSACert.CertNumber) return null;
    j = psaShape(body.PSACert);
  }
  psaCache[cert] = j; store.set("ss.psa", psaCache);
  return j;
}
const psaReady = () => settings.usepsa && (psaAvailable || psaToken);
async function enrich(slab, loud) {
  if (!psaReady() || !slab.cert) { if (loud) status("Add your PSA token in settings first.", true); return; }
  if (slab.grade.company && slab.grade.company !== "PSA") return;
  try {
    const p = await psaLookup(slab.cert);
    if (!p) { slab.psaMissing = true; save(); render(); if (loud) status("PSA has no record of cert " + slab.cert + ". Check the number.", true); return; }
    const gm = String(p.grade || "").match(/(10|[1-9](?:\.5)?)\s*$/);
    const auth = /auth/i.test(p.grade || "");
    const upd = buildSlab({
      cert: slab.cert, company: "PSA", grade: gm ? gm[1] : auth ? "A" : slab.grade.grade,
      gradeWord: String(p.grade || "").replace(/(10|[1-9](\.5)?)\s*$/, "").trim(), gradeSure: true,
      name: p.subject || slab.name, set: [p.brand].filter(Boolean).join(" ") || slab.set, year: p.year || slab.year,
      number: p.number || "", desc: [p.category, p.variety].filter(Boolean).join(" "), source: "PSA"
    });
    upd.id = slab.id; upd.at = slab.at; upd.override = slab.override; upd.certSure = true;
    const i = slabs.findIndex(s => s.id === slab.id);
    if (i >= 0) { slabs[i] = upd; save(); render(); }
    if (loud) status("Updated from PSA: " + upd.name);
    return upd;
  } catch (e) { if (loud) status("PSA lookup failed. " + psaText(), true); }
}

/* ---------------- adding ---------------- */
function addSlab(info, photo) {
  if (info.cert) {
    const dupe = slabs.find(s => s.cert === info.cert);
    if (dupe) { status("Already scanned: " + dupe.name); return null; }
  }
  const s = buildSlab(info);
  slabs.unshift(s); save();
  if (photo) { photos[s.id] = photo; photoDB.put(s.id, photo); }
  render(); toast(s);
  enrich(s).then(u => { if (u && $("toast").classList.contains("show")) toast(u); });
  return s;
}
let toastTimer;
function toast(s) {
  const p = placed(s), t = $("toast");
  t.innerHTML = `${img(s)}<div><b>${esc(s.name)}</b><small>${esc([s.set, s.cert ? "cert " + s.cert : ""].filter(Boolean).join(" · "))}</small>
    <div style="margin-top:6px"><span class="tier ${p.tier}">${esc(SHORT[p.tier])}</span>${cautionTag(s)}</div></div>
    <span class="grade num${s.grade.grade && s.grade.sure !== false ? "" : " warn"}">${esc(gradeShort(s))}</span>`;
  t.classList.add("show"); t.onclick = () => openDetail(s.id);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}

/* ---------------- list ---------------- */
const GRADES = ["", "10", "9.5", "9", "8.5", "8", "7.5", "7", "6.5", "6", "5.5", "5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1", "A"];
const cautionTag = s => Rules.caution(s) ? ' <span class="caution">⚠ ' + Rules.CAUTION + '</span>' : "";
function gradeShort(s) {
  const g = s.grade;
  if (!g.grade) return (g.company || "") + " ?";
  if (g.grade === "A") return (g.company || "") + " AUTH";
  return [g.company, g.grade].filter(Boolean).join(" ");
}
function certLink(s) {
  const n = String(s.cert || "").replace(/\D/g, ""), co = (s.grade.company || "").toUpperCase();
  if (n.length < 5) return "";
  if (co === "PSA") return `<a class="btn soft" href="https://www.psacard.com/cert/${n}" target="_blank" rel="noopener">View cert on PSA</a>`;
  return "";
}
function render() {
  const groups = { t1: [], t2: [], t3: [], misc: [], unk: [] };
  for (const s of slabs) groups[placed(s).tier].push(s);
  $("nAll").textContent = slabs.length; $("n1").textContent = groups.t1.length; $("n2").textContent = groups.t2.length; $("n3").textContent = groups.t3.length; $("n4").textContent = groups.misc.length; $("n5").textContent = groups.unk.length;
  $("segUnk").hidden = !groups.unk.length && view !== "unk"; document.querySelector(".seg").classList.toggle("six", !$("segUnk").hidden);
  $("count").textContent = slabs.length + (slabs.length === 1 ? " slab" : " slabs");
  document.querySelectorAll(".seg button").forEach(b => b.setAttribute("aria-pressed", b.dataset.t === view));
  const items = view === "all" ? slabs : groups[view];
  $("list").innerHTML = items.length ? items.map(s => {
    const p = placed(s);
    const flagged = s.certSure === false || !s.grade.grade || s.grade.sure === false;
    return `<div class="srow" data-id="${esc(s.id)}"><button class="sdel" data-del="${esc(s.id)}" tabindex="-1">Remove</button><button class="row" data-open="${esc(s.id)}">
      ${img(s)}
      <div>
        <div class="nm">${esc(s.name)}</div>
        <div class="sub">${esc([s.set, s.number ? "#" + s.number : ""].filter(Boolean).join(" · ") || "—")}</div>
        <div class="sub2">${s.cert ? "Cert " + esc(s.cert) : "No cert"}${flagged ? ' · <span class="flag">check</span>' : ""}${s.source === "PSA" ? " · PSA verified" : ""}</div>${Rules.caution(s) ? '<div class="sub2">' + cautionTag(s) + '</div>' : ""}
      </div>
      <div class="side"><span class="grade num${s.grade.grade && s.grade.sure !== false ? "" : " warn"}">${esc(gradeShort(s))}</span><span class="tier ${p.tier}">${esc(SHORT[p.tier])}</span></div>
    </button></div>`;
  }).join("") + (items.length > 1 || view !== "all" ? `<button class="clearTier" id="clearTier">Remove all ${view === "all" ? "" : esc(NAMES[view]) + " "}(${items.length})</button>` : "") : `<div class="empty">${slabs.length ? "Nothing in " + esc(NAMES[view]) + " yet." : "Scanned slabs show up here."}</div>`;
}
document.querySelector(".seg").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { view = b.dataset.t; render(); } });
$("list").addEventListener("click", e => {
  if (Date.now() - swipedAt < 400) return;               // the tap that ended a swipe
  const d = e.target.closest("[data-del]"); if (d) { removeSlabs([d.dataset.del]); return; }
  const c = e.target.closest("#clearTier");
  if (c) {
    if (!c.dataset.armed) { c.dataset.armed = 1; c.textContent = "Tap again to remove " + c.textContent.replace(/^Remove all /, ""); setTimeout(() => { if (c.isConnected) render(); }, 3000); return; }
    const ids = (view === "all" ? slabs : slabs.filter(s => placed(s).tier === view)).map(s => s.id);
    removeSlabs(ids); return;
  }
  const open = document.querySelector(".srow.open");
  if (open) { closeSwipe(open); return; }                  // first tap just closes an open row
  const r = e.target.closest("[data-open]"); if (r) openDetail(r.dataset.open);
});

/* ---------------- removing: swipe left, Remove all, Undo ---------------- */
let undoBuf = null, undoTimer, swipedAt = 0;
function removeSlabs(ids) {
  if (!ids.length) return;
  const set = new Set(ids);
  const gone = slabs.map((s, i) => ({ s, i })).filter(x => set.has(x.s.id));
  finishUndo();
  slabs = slabs.filter(s => !set.has(s.id)); save(); render();
  undoBuf = { gone, photos: Object.fromEntries(ids.map(id => [id, photos[id]]).filter(x => x[1])) };
  const u = $("undo");
  u.querySelector("span").textContent = gone.length === 1 ? "Removed " + gone[0].s.name : "Removed " + gone.length + " slabs";
  u.classList.add("show");
  clearTimeout(undoTimer); undoTimer = setTimeout(finishUndo, 6000);
}
function finishUndo() {   // photos are only deleted for good once Undo is no longer offered
  clearTimeout(undoTimer); $("undo").classList.remove("show");
  if (!undoBuf) return;
  for (const { s } of undoBuf.gone) { delete photos[s.id]; photoDB.del(s.id); }
  undoBuf = null;
}
$("undoBtn").addEventListener("click", () => {
  if (!undoBuf) return;
  for (const { s, i } of undoBuf.gone.sort((a, b) => a.i - b.i)) if (!slabs.some(x => x.id === s.id)) slabs.splice(Math.min(i, slabs.length), 0, s);
  Object.assign(photos, undoBuf.photos);
  undoBuf = null; clearTimeout(undoTimer); $("undo").classList.remove("show");
  save(); render();
});
const OPEN_W = 96;
function closeSwipe(row) { const b = row.querySelector(".row"); b.style.transition = ""; b.style.transform = ""; row.classList.remove("open"); }
(function swipe() {
  let row = null, x0 = 0, y0 = 0, dx = 0, base = 0, mode = "";
  const list = $("list");
  list.addEventListener("touchstart", e => {
    const r = e.target.closest(".srow"); if (!r || e.target.closest(".sdel")) { row = null; return; }
    document.querySelectorAll(".srow.open").forEach(o => { if (o !== r) closeSwipe(o); });
    row = r; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; mode = "";
    base = r.classList.contains("open") ? -OPEN_W : 0;
  }, { passive: true });
  list.addEventListener("touchmove", e => {
    if (!row) return;
    const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (!mode) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; mode = Math.abs(mx) > Math.abs(my) ? "h" : "v"; }
    if (mode !== "h") return;
    e.preventDefault();
    dx = Math.min(0, base + mx);
    const b = row.querySelector(".row"); b.style.transition = "none"; b.style.transform = `translateX(${dx}px)`;
    row.classList.toggle("far", dx < -row.offsetWidth * 0.5);
  }, { passive: false });
  list.addEventListener("touchend", () => {
    if (!row || mode !== "h") { row = null; return; }
    swipedAt = Date.now();
    const b = row.querySelector(".row"); b.style.transition = "";
    if (dx < -row.offsetWidth * 0.5) {                     // long swipe: remove straight away
      b.style.transform = "translateX(-110%)"; const id = row.dataset.id;
      setTimeout(() => removeSlabs([id]), 180);
    } else if (dx < -OPEN_W / 2) { b.style.transform = `translateX(${-OPEN_W}px)`; row.classList.add("open"); }
    else closeSwipe(row);
    row.classList.remove("far"); row = null;
  });
})();

/* ---------------- sheet ---------------- */
const sheet = $("sheet");
function setSheet(open) { sheet.classList.toggle("open", open); $("expand").innerHTML = open ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>' : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M6 15l6-6 6 6"/></svg>'; }
$("expand").addEventListener("click", () => setSheet(!sheet.classList.contains("open")));
$("grab").addEventListener("click", () => setSheet(!sheet.classList.contains("open")));
let dragY = null;
$("grab").addEventListener("touchstart", e => { dragY = e.touches[0].clientY; }, { passive: true });
$("grab").addEventListener("touchend", e => { if (dragY == null) return; const dy = e.changedTouches[0].clientY - dragY; if (Math.abs(dy) > 30) setSheet(dy < 0); dragY = null; });

/* ---------------- modals ---------------- */
function showModal(id, on) { const m = $(id); m.classList.toggle("show", on); m.setAttribute("aria-hidden", !on); }
document.querySelectorAll(".modal").forEach(m => m.addEventListener("click", e => { if (e.target === m || e.target.closest("[data-close]")) showModal(m.id, false); }));

function openDetail(id) {
  const s = slabs.find(x => x.id === id); if (!s) return;
  const p = placed(s);
  $("dTitle").textContent = s.name;
  $("dBody").innerHTML = `
    ${photos[s.id] ? `<img class="photo" alt="Photo of the slab" src="${photos[s.id]}">` : ""}
    <div class="fields">
      <div class="field"><label for="fName">Card name</label><input id="fName" value="${esc(s.name)}"></div>
      <div class="field"><label for="fSet">Set</label><input id="fSet" value="${esc(s.set)}"></div>
      <div class="two">
        <div class="field"><label for="fCert">Cert number${s.certSure === false ? ' <span class="flag">· check</span>' : ""}</label><input id="fCert" inputmode="numeric" value="${esc(s.cert)}"></div>
        <div class="field"><label for="fGrade">${esc(s.grade.company || settings.defco)} grade${s.grade.grade && s.grade.sure !== false ? "" : ' <span class="flag">· check</span>'}</label>
          <select id="fGrade">${GRADES.map(g => `<option value="${g}"${String(s.grade.grade) === g ? " selected" : ""}>${g === "" ? "Not set" : g === "A" ? "Authentic" : g}</option>`).join("")}</select></div>
      </div>
      <div class="field"><label for="fTier">Tier</label>
        <select id="fTier">${["auto", "t1", "t2", "t3", "misc", "unk"].map(t => `<option value="${t}"${(s.override || "auto") === t ? " selected" : ""}>${t === "auto" ? "Automatic (" + NAMES[Rules.classify(s, lists).tier] + ")" : NAMES[t]}</option>`).join("")}</select></div>
      ${Rules.caution(s) ? '<div class="why cwarn"><b>⚠ ' + Rules.CAUTION + '</b>' + esc(Rules.cautionWhy(s)) + '</div>' : ""}
      <div class="why"><b>Why ${esc(NAMES[p.tier])}</b>${esc(p.why)}</div>
    </div>
    <div class="acts">
      <button class="btn primary" id="fSave">Save changes</button>
      ${(s.grade.company || settings.defco) === "PSA" && s.cert ? '<button class="btn soft" id="fPsa">' + (s.source === "PSA" ? "Refresh from PSA" : "Get details from PSA") + '</button>' : ""}
      ${certLink(s)}
      <button class="btn danger" id="fDel">Remove slab</button>
    </div>`;
  $("fSave").onclick = () => {
    const n = $("fCert").value.replace(/\D/g, "");
    if (n && slabs.some(x => x !== s && x.cert === n)) { $("fCert").setCustomValidity("Already in your list"); $("fCert").reportValidity(); return; }
    if (n !== s.cert) { s.cert = n; s.certSure = true; }
    if ($("fName").value.trim()) s.name = $("fName").value.trim();
    s.set = $("fSet").value.trim();
    const g = $("fGrade").value;
    if (g !== String(s.grade.grade)) { s.grade.grade = g; s.grade.word = ""; s.grade.edited = true; if (!s.grade.company) s.grade.company = settings.defco; }
    if (g) s.grade.sure = true;
    s.override = $("fTier").value === "auto" ? null : $("fTier").value;
    reparse(s); save(); render(); showModal("detail", false);
  };
  if ($("fPsa")) $("fPsa").onclick = async () => {
    const n = $("fCert").value.replace(/\D/g, ""); if (n && n !== s.cert) { s.cert = n; delete psaCache[n]; }
    $("fPsa").textContent = "Looking up…";
    const u = await enrich(s, true); showModal("detail", false); if (u) openDetail(u.id);
  };
  $("fDel").onclick = () => {
    if ($("fDel").dataset.armed) { slabs = slabs.filter(x => x.id !== s.id); delete photos[s.id]; photoDB.del(s.id); save(); render(); showModal("detail", false); }
    else { $("fDel").dataset.armed = 1; $("fDel").textContent = "Tap again to remove"; }
  };
  showModal("detail", true);
}

/* ---------------- settings & tools ---------------- */
$("gear").addEventListener("click", () => showModal("settings", true));
$("add").addEventListener("click", () => {
  const v = $("manual").value.trim(); if (!v) return;
  if (/^\d{7,10}$/.test(v.replace(/\s/g, ""))) {
    const cert = v.replace(/\s/g, "");
    if (!psaReady()) { $("manual").setCustomValidity("Add your PSA token below to look up a cert number"); $("manual").reportValidity(); return; }
    const s = addSlab({ cert, certSure: true, company: "PSA", name: "Cert " + cert, source: "manual" });
    $("manual").value = ""; showModal("settings", false); setSheet(true); return;
  }
  if (/\b(CGC|BGS|BECKETT|SGC)\b/i.test(v)) { $("manual").setCustomValidity("This scanner is for PSA slabs only"); $("manual").reportValidity(); return; }
  const l = Label.readLabel(v.replace(/\s+(?=(GEM|MINT|NM|EX|VG)\b)/i, "\n"), settings.defco);
  const typed = Rules.parseText(v, lists);
  const gm = v.match(/\b(PSA|CGC|BGS|SGC|TAG)\s*(10|[1-9](?:\.5)?)\b/i);
  const certM = v.match(/\b\d{7,10}\b/);
  addSlab({ ...l, cert: certM ? certM[0] : l.cert, name: v, desc: v, company: gm ? gm[1].toUpperCase() : l.company, grade: gm ? gm[2] : l.grade, gradeSure: gm ? true : l.gradeSure, year: typed.year, source: "manual" });
  $("manual").value = ""; showModal("settings", false); setSheet(true);
});
$("manual").addEventListener("keydown", e => { if (e.key === "Enter") $("add").click(); });
function rows() {
  return slabs.map(s => { const p = placed(s); return [NAMES[p.tier], s.name, s.set, s.year, s.number, s.grade.company, s.grade.grade, s.cert, p.why, Rules.caution(s) ? Rules.CAUTION : ""]; });
}
$("csv").addEventListener("click", () => {
  const q = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const csv = [["Tier", "Card", "Set", "Year", "Number", "Grader", "Grade", "Cert", "Reason", "Warning"], ...rows()].map(r => r.map(q).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "slabs-" + new Date().toLocaleDateString("en-CA") + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
});
$("copy").addEventListener("click", async () => {
  const txt = ["t1", "t2", "t3", "misc", "unk"].filter(t => t !== "unk" || slabs.some(s => placed(s).tier === "unk")).map(t => {
    const g = rows().filter(r => r[0] === NAMES[t]);
    return `${NAMES[t]} (${g.length})\n` + g.map(r => `- ${r[1]}${r[2] ? " · " + r[2] : ""} · ${[r[5], r[6]].filter(Boolean).join(" ")}${r[7] ? " · cert " + r[7] : ""}${r[9] ? " · ⚠ " + r[9].toUpperCase() : ""}`).join("\n");
  }).join("\n\n");
  try { await navigator.clipboard.writeText(txt); $("copy").textContent = "Copied"; } catch (e) { $("copy").textContent = "Couldn't copy"; }
  setTimeout(() => { $("copy").textContent = "Copy list"; }, 2000);
});
$("clear").addEventListener("click", () => {
  if ($("clear").dataset.armed) { slabs = []; for (const k in photos) delete photos[k]; photoDB.clear(); save(); render(); $("clear").textContent = "Clear all slabs"; delete $("clear").dataset.armed; showModal("settings", false); }
  else { $("clear").dataset.armed = 1; $("clear").textContent = "Tap again to clear everything"; setTimeout(() => { $("clear").textContent = "Clear all slabs"; delete $("clear").dataset.armed; }, 3000); }
});
$("sound").checked = settings.sound; $("usepsa").checked = settings.usepsa;
["sound", "usepsa"].forEach(id => $(id).addEventListener("change", () => {
  settings = { defco: "PSA", sound: $("sound").checked, usepsa: $("usepsa").checked };
  store.set("ss.settings", settings); checkPsa();
}));
$("psatoken").value = psaToken;
$("psatoken").addEventListener("change", () => { psaToken = $("psatoken").value.replace(/^\s*bearer\s+/i, "").replace(/\s/g, ""); $("psatoken").value = psaToken; store.set("ss.psatoken", psaToken); psaState = ""; $("psaPill").textContent = psaText(); });
function fillLists() { $("lp").value = lists.pokemon.join("\n"); $("ld").value = lists.disney.join("\n"); $("lo").value = lists.onepiece.join("\n"); }
function readLists() {
  const p = id => $(id).value.split("\n").map(s => s.trim()).filter(Boolean);
  lists = { pokemon: p("lp"), disney: p("ld"), onepiece: p("lo") };
  store.set("ss.lists", lists); slabs.forEach(s => { if (s.source !== "PSA") { s.name = Label.cleanName(s.name) || s.name; s.set = Label.cleanName(s.set); } reparse(s); }); save(); render();
}
fillLists();
["lp", "ld", "lo"].forEach(id => $(id).addEventListener("change", readLists));
$("restore").addEventListener("click", () => { lists = JSON.parse(JSON.stringify(Rules.DEFAULT_LISTS)); fillLists(); readLists(); });
$("t2rules").textContent = Rules.T2.map(r => r[1]).join(" · ");
$("t3rules").textContent = Rules.T3.map(r => r[1]).join(" · ");

/* ---------------- OCR ---------------- */
let worker = null, workerReady = null;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
function getWorker() {
  if (!workerReady) workerReady = (async () => {
    if (!window.Tesseract) await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js");
    worker = await Tesseract.createWorker("eng", 1, {
      workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
      corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
      langPath: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int",
      logger: m => { if (m.status === "loading language traineddata" || m.status === "loading tesseract core") $("loadnote").textContent = "Loading text reader… " + Math.round((m.progress || 0) * 100) + "%"; }
    });
    await worker.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" });
    $("loadnote").textContent = "";
    return worker;
  })();
  return workerReady;
}

const work = document.createElement("canvas");
const barc = document.createElement("canvas");
function cropGuide(video) {
  // Map the on-screen guide box onto the video's own pixels (video uses object-fit: cover).
  const vw = video.videoWidth, vh = video.videoHeight;
  const box = $("cam").getBoundingClientRect(), g = $("labelzone").getBoundingClientRect();
  const scale = Math.max(box.width / vw, box.height / vh);
  const offX = (vw * scale - box.width) / 2, offY = (vh * scale - box.height) / 2;
  const sx = (g.left - box.left + offX) / scale, sy = (g.top - box.top + offY) / scale;
  const sw = g.width / scale, sh = g.height / scale;
  return drawForOcr(video, sx, sy, sw, sh);
}
function drawForOcr(src, sx, sy, sw, sh) {
  const W = 1400, H = Math.round(W * sh / sw);
  work.width = W; work.height = H;
  const ctx = work.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H), d = img.data;
  // Barcode copy from the red channel only: PSA's red label border turns near-white and stops
  // confusing the barcode reader, while the black bars stay black.
  const bw = Math.min(W, 900), bh = Math.round(H * bw / W);
  barc.width = bw; barc.height = bh;
  const bctx = barc.getContext("2d", { willReadFrequently: true });
  bctx.drawImage(src, sx, sy, sw, sh, 0, 0, bw, bh);
  const bi = bctx.getImageData(0, 0, bw, bh), bd = bi.data;
  for (let i = 0; i < bd.length; i += 4) bd[i + 1] = bd[i + 2] = bd[i];
  bctx.putImageData(bi, 0, 0);
  // Grayscale + contrast stretch for text: slab labels are dark text on a light label.
  let lo = 255, hi = 0;
  for (let i = 0; i < d.length; i += 16) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; if (y < lo) lo = y; if (y > hi) hi = y; }
  const k = 255 / Math.max(40, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const y = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] - lo) * k; d[i] = d[i + 1] = d[i + 2] = y < 0 ? 0 : y > 255 ? 255 : y; }
  ctx.putImageData(img, 0, 0);
  return work;
}

/* ---------------- barcode ---------------- */
// PSA and CGC labels carry a barcode that encodes the cert number exactly, so it beats reading the digits.
let zx = null, zxReady = null;
function getBarcode() {
  if (!zxReady) zxReady = (async () => {
    if (!window.ZXing) await loadScript("https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js");
    const Z = window.ZXing, hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.ITF, Z.BarcodeFormat.CODABAR, Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.DATA_MATRIX]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const r = new Z.MultiFormatReader(); r.setHints(hints);
    zx = { Z, r };
    return zx;
  })();
  return zxReady;
}
const bwin = document.createElement("canvas");
function decodeIn(canvas, x, y, w, h) {
  const { Z, r } = zx;
  bwin.width = Math.round(w); bwin.height = Math.round(h);
  bwin.getContext("2d").drawImage(canvas, x, y, w, h, 0, 0, bwin.width, bwin.height);
  try {
    const txt = r.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(bwin)))).getText();
    r.reset();
    const m = String(txt).match(/(\d{7,10})(?!.*\d{7,10})/); // a QR may hold a link ending in the cert
    return m ? m[1] : "";
  } catch (e) { try { r.reset(); } catch (_) {} return ""; }
}
// Line-by-line barcode scan. Each pixel row is turned into black/white with a local threshold, and any
// dark stretch wider than a barcode bar could be (background, slab edge, red border) is blanked out,
// so it can't throw the reader off. Then Code 128 / Code 39 decoding is tried on the row both ways.
function readBarcodeRows(canvas) {
  const { Z } = zx;
  const W = canvas.width, H = canvas.height;
  const d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  const readers = [new Z.Code128Reader(), new Z.Code39Reader()];
  const lum = new Float32Array(W), pre = new Float64Array(W + 1);
  const half = Math.max(8, Math.round(W / 40)), maxRun = Math.max(10, Math.round(W * 0.035));
  const order = [];
  for (let k = 0; k * 3 < H / 2; k++) { order.push(Math.round(H / 2) + k * 3); if (k) order.push(Math.round(H / 2) - k * 3); }
  for (const y of order) {
    if (y < 1 || y >= H - 1) continue;
    for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; lum[x] = d[i]; pre[x + 1] = pre[x] + d[i]; }
    const ba = new Z.BitArray(W);
    let run = 0;
    const black = new Uint8Array(W);
    for (let x = 0; x < W; x++) {
      const a = Math.max(0, x - half), b = Math.min(W, x + half + 1);
      const mean = (pre[b] - pre[a]) / (b - a);
      black[x] = (lum[x] < mean - 8 && lum[x] < 170) || lum[x] < 60 ? 1 : 0;
    }
    for (let x = 0; x <= W; x++) {
      if (x < W && black[x]) { run++; continue; }
      if (run && run <= maxRun) for (let k = x - run; k < x; k++) ba.set(k);
      run = 0;
    }
    for (const r of readers) {
      for (let pass = 0; pass < 2; pass++) {
        try {
          const t = r.decodeRow(y, ba, null).getText();
          const m = String(t).match(/\d{7,10}/);
          if (m) return m[0];
        } catch (e) {}
        ba.reverse();
      }
    }
  }
  return "";
}
function readBarcode(canvas) {
  if (!zx) return "";
  return readBarcodeRows(canvas) || decodeIn(canvas, 0, 0, canvas.width, canvas.height); // rows first; QR / 2D codes via the full reader
}

/* ---------------- deciding on a cert ----------------
   Each frame can vote for a cert three ways: the barcode (counts most), a digits-only text pass,
   and the normal text pass. A cert is accepted when the barcode has read it, or the text passes
   agree on it across frames and clearly outvote any other reading. */
const fresh = () => ({ votes: {}, barcode: {}, best: null, grades: {}, gradeReads: {}, names: {}, sets: {}, years: {}, rarities: {}, frames: 0, misses: 0 });
let cand = fresh();
let cooldownCert = "", cooldownUntil = 0;
const wordsOf = d => d.words && d.words.length ? d.words : (d.blocks || []).flatMap(b => (b.paragraphs || []).flatMap(p => (p.lines || []).flatMap(l => l.words || [])));
async function readFrame(canvas) {
  const w = await getWorker();
  const bar = readBarcode(barc.width ? barc : canvas);
  const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
  let digits = "", aboveGrade = "";
  const l0 = Label.readLabel(data.text || "", settings.defco, wordsOf(data));
  if (l0.cert || bar) {
    // second pass that can only see digits: fixes O/0, B/8, S/5, and reads the grade number cleanly
    await w.setParameters({ tessedit_char_whitelist: "0123456789." });
    try {
      const d = (await w.recognize(canvas, {}, { text: true, blocks: true })).data;
      digits = Label.certOf(d.text || "");
      const cert = bar || digits || l0.cert;
      aboveGrade = Label.gradeFromBoxes(wordsOf(d), cert) || Label.gradeAboveCert(d.text || "", cert);
    } finally { await w.setParameters({ tessedit_char_whitelist: "" }); }
  }
  return handleText(data.text || "", { bar, digits, aboveGrade, words: wordsOf(data) });
}
function vote(cert, n) { if (cert) cand.votes[cert] = (cand.votes[cert] || 0) + n; }
const nameExtras = () => [...lists.pokemon, ...lists.disney, ...lists.onepiece];
function handleText(text, extra = {}) {
  const l = Label.readLabel(text, settings.defco, extra.words);
  // PSA slabs only: a CGC / Beckett / SGC label is skipped, never saved
  if (l.company && l.company !== "PSA") {
    cand = fresh(); $("frame").classList.remove("hit");
    status("Not a PSA slab (" + l.company + "). This scanner only takes PSA.", true);
    return null;
  }
  // the number right above the cert, read by the digits-only pass, is the grade
  if (extra.aboveGrade) { if (l.grade !== extra.aboveGrade) l.gradeWord = ""; l.grade = extra.aboveGrade; l.gradeSure = true; }
  if (l.name) l.name = Label.fixName(l.name, nameExtras());
  const bar = extra.bar || "", digits = extra.digits || "";
  if (!l.cert && !bar && !digits) {
    if (++cand.misses >= 3) { cand = fresh(); $("frame").classList.remove("hit"); if (running) status(READY); }
    return null;
  }
  cand.misses = 0; cand.frames++;
  if (bar) { vote(bar, 5); cand.barcode[bar] = true; }
  // PSA cert numbers are 8 or 9 digits; a text read of another length on a PSA label is a misread
  const okLen = c => !c || c.length === 8 || c.length === 9;
  if (okLen(digits)) vote(digits, 2);
  if (okLen(l.cert)) vote(l.cert, 1);
  if (!Object.keys(cand.votes).length) return null;
  // grade votes: a read where the word and number agree (GEM MT + 10) counts three times
  if (l.grade) {
    cand.grades[l.grade] = (cand.grades[l.grade] || 0) + (l.gradeSure ? 3 : 1);
    if (!cand.gradeReads[l.grade] || (l.gradeSure && !cand.gradeReads[l.grade].gradeSure)) cand.gradeReads[l.grade] = l;
  }
  // a name read from its proper place on the label counts 3 times; a best guess counts once
  if (l.name && l.name.length >= 3) cand.names[l.name] = (cand.names[l.name] || 0) + (l.nameWeak ? 1 : 3);
  if (l.set && l.set.length >= 3) cand.sets[l.set] = (cand.sets[l.set] || 0) + 1;
  if (l.year) cand.years[l.year] = (cand.years[l.year] || 0) + 1;
  if (l.rarity) cand.rarities[l.rarity] = (cand.rarities[l.rarity] || 0) + 1;
  const score = r => (r.gradeSure ? 100 : r.grade ? 50 : 0) + Math.min(r.desc.length, 49);
  if (!cand.best || score(l) > score(cand.best)) cand.best = l;

  const ranked = Object.entries(cand.votes).sort((a, b) => b[1] - a[1]);
  const [lead, leadVotes] = ranked[0];
  const runnerUp = ranked[1] ? ranked[1][1] : 0;
  if (lead === cooldownCert && Date.now() < cooldownUntil) return null;
  $("frame").classList.add("hit");

  const certOk = cand.barcode[lead] || (leadVotes >= 6 && leadVotes >= runnerUp * 2);
  const b = cand.best;
  const gRank = Object.entries(cand.grades).sort((x, y) => y[1] - x[1]);
  const topGrade = gRank[0] ? gRank[0][0] : "", topG = gRank[0] ? gRank[0][1] : 0, nextG = gRank[1] ? gRank[1][1] : 0;
  const agreed = !!topGrade && topG >= 3 && topG >= nextG * 2;
  status(`Reading… cert ${lead}${topGrade ? " · grade " + topGrade + (agreed ? "" : "?") : ""}`, false, true);
  // Only save (and take the photo) on a frame where the WHOLE label is readable:
  // the cert, the grade above it, the card name on its own line and the year/set line.
  const strongName = Object.values(cand.names).some(v => v >= 3);
  const certHere = l.cert === lead || digits === lead || bar === lead;
  const nameHere = !!l.name && l.name.length >= 3 && !l.nameWeak;
  const setHere = !!(l.year || l.set);
  const missing = !certHere || !certOk ? "cert" : !l.grade || !agreed ? "grade" : !nameHere || !strongName ? "card name" : !setHere ? "year and set" : "";
  if (missing) {
    status(cand.frames > 25 ? "Still can't read the " + missing + ". Move closer, fill the dashed box with the label and tilt to cut glare."
      : `Reading… waiting for the ${missing}`, false, true);
    return null;
  }

  const certSure = true;
  // the name read most often across the frames wins
  const topName = Object.entries(cand.names).sort((x, y) => y[1] - x[1])[0];
  const gr = topGrade ? cand.gradeReads[topGrade] : null;
  const top = o => (Object.entries(o).sort((x, y) => y[1] - x[1])[0] || [])[0] || "";
  const rarity = top(cand.rarities);
  const chosen = { ...b, cert: lead, name: topName ? topName[0] : b.name, set: top(cand.sets) || b.set, year: top(cand.years) || b.year,
    desc: [b.desc, rarity && !b.desc.toUpperCase().includes(rarity) ? rarity : ""].filter(Boolean).join(" "),
    grade: topGrade, gradeWord: gr ? gr.gradeWord : "", gradeSure: agreed };
  cand = fresh();
  cooldownCert = lead; cooldownUntil = Date.now() + 4000;
  const photo = capturePhoto();
  const s = addSlab({ ...chosen, certSure, source: "camera" }, photo);
  if (s) {
    beep(); flash(); $("frame").classList.remove("hit");
    if (!certSure) status("Check the cert number on this one", true);
    else if (!s.grade.grade) status("Grade not read — tap the slab to set it", true);
    else if (!s.grade.sure) status("Grade " + s.grade.grade + " needs a check", true);
    else status("Got it — next slab");
    setTimeout(() => { if (running && !cand.frames) status(READY); }, 2600);
  }
  return s;
}

/* ---------------- camera ---------------- */
let stream = null, running = false, busy = false, wakeLock = null, track = null;
const PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.9l12-7.5a1 1 0 0 0 0-1.8l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>';
async function startCamera() {
  $("loadnote").textContent = "Starting camera…";
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false });
  } catch (e) {
    $("start").hidden = false;
    $("loadnote").textContent = e && e.name === "NotAllowedError" ? "Camera access was blocked. Allow the camera for this site in Settings → Safari → Camera, then try again." : "Couldn't open the camera: " + (e && e.message || e);
    return;
  }
  const v = $("video"); v.srcObject = stream; await v.play().catch(() => {});
  track = stream.getVideoTracks()[0];
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (caps.torch) $("torch").hidden = false;
    if (caps.focusMode && caps.focusMode.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
  } catch (e) {}
  $("start").hidden = true; $("frame").hidden = false; setSheet(false);
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch (e) {}
  status("Loading text reader…", false, true);
  getBarcode().catch(() => {});
  try { await getWorker(); } catch (e) { status("Couldn't load the text reader — check your connection", true); return; }
  running = true;
  status(READY);
  loop();
}
async function loop() {
  if (!running) return;
  const v = $("video");
  if (!busy && v.readyState >= 2 && v.videoWidth && !document.querySelector(".modal.show")) {
    busy = true;
    try { await readFrame(cropGuide(v)); } catch (e) {}
    busy = false;
  }
  setTimeout(loop, 150);
}
$("go").addEventListener("click", () => {
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {}
  startCamera();
});
$("viewList").addEventListener("click", () => { $("start").hidden = true; setSheet(true); status("Tap play to start scanning"); });
$("startSettings").addEventListener("click", () => { $("start").hidden = true; setSheet(false); status("Tap play to start scanning"); showModal("settings", true); });
$("pause").addEventListener("click", () => {
  if (!stream) { $("start").hidden = true; startCamera(); return; }
  running = !running;
  $("pause").innerHTML = running ? PAUSE_ICON : PLAY_ICON;
  $("pause").setAttribute("aria-label", running ? "Pause scanning" : "Resume scanning");
  status(running ? READY : "Paused — tap play to keep scanning");
  if (running) loop();
});
let torchOn = false;
$("torch").addEventListener("click", () => { torchOn = !torchOn; $("torch").setAttribute("aria-pressed", torchOn); track?.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(() => {}); });
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && running) { try { wakeLock = await navigator.wakeLock?.request("screen"); } catch (e) {} }
});
if (!navigator.mediaDevices?.getUserMedia) {
  $("go").disabled = true;
  $("loadnote").textContent = "This browser can't open the camera here. Open the site in Safari over https.";
}

// warm up the text reader in the background so the first scan is quick
setTimeout(() => { getWorker().catch(() => {}); getBarcode().catch(() => {}); }, 1200);

/* ---------------- boot ---------------- */
function updStart() { $("viewList").textContent = slabs.length ? `View my list (${slabs.length})` : "View my list"; }
slabs.forEach(s => { if (s.source !== "PSA") { s.name = Label.cleanName(s.name) || s.name; s.set = Label.cleanName(s.set); } reparse(s); }); save(); // re-check saved slabs against the current tier rules
render(); updStart();
photoDB.loadAll().then(render);
checkPsa();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// test hook (used for local testing with still images)
window.__slab = { readFrame, drawForOcr, handleText, readBarcode, getBarcode, barc, openDetail, get slabs() { return slabs; } };
})();
