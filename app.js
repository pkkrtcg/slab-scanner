(() => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const { NAMES } = Rules;

let lists = store.get("ss.lists", Rules.DEFAULT_LISTS);
let slabs = store.get("ss.slabs", []);
let psaCache = store.get("ss.psa", {});
let settings = Object.assign({ defco: "PSA", sound: true, usepsa: true }, store.get("ss.settings", {}));
let view = "t1";
let psaAvailable = false;

/* ---------------- status & feedback ---------------- */
function status(msg, err) { $("status").textContent = msg; $("status").className = err ? "err" : ""; }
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
  // info: {cert, company, grade, gradeWord, name, set, year, desc, number, source}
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
function placed(s) {
  const r = Rules.classify(s, lists);
  return s.override ? { tier: s.override, why: "Moved by hand (rules said " + NAMES[r.tier] + ")" } : r;
}
function save() { store.set("ss.slabs", slabs); }

/* ---------------- PSA lookup ---------------- */
async function checkPsa() {
  try {
    const r = await fetch("api/psa?ping=1", { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") || "").includes("json")) throw new Error("no api");
    const j = await r.json();
    psaAvailable = !!j.ok;
  } catch (e) { psaAvailable = false; }
  $("psaPill").textContent = psaAvailable && settings.usepsa ? "PSA lookup: on" : "PSA lookup: off";
}
async function psaLookup(cert) {
  if (psaCache[cert]) return psaCache[cert];
  const r = await fetch("api/psa?cert=" + encodeURIComponent(cert));
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("PSA " + r.status);
  const j = await r.json();
  psaCache[cert] = j; store.set("ss.psa", psaCache);
  return j;
}
async function enrich(slab) {
  if (!psaAvailable || !settings.usepsa || !slab.cert) return;
  if (slab.grade.company && slab.grade.company !== "PSA") return;
  try {
    const p = await psaLookup(slab.cert);
    if (!p) { if (slab.source === "camera") status("PSA has no record of cert " + slab.cert + " — check the number.", true); return; }
    const gm = String(p.grade || "").match(/(10|[1-9](?:\.5)?)\s*$/);
    const fresh = buildSlab({
      cert: slab.cert, company: "PSA", grade: gm ? gm[1] : slab.grade.grade,
      gradeWord: String(p.grade || "").replace(/(10|[1-9](\.5)?)\s*$/, "").trim(), gradeSure: true,
      name: p.subject || slab.name, set: p.brand || slab.set, year: p.year || slab.year,
      number: p.number || "", desc: [p.category, p.variety].filter(Boolean).join(" "), source: "PSA"
    });
    fresh.at = slab.at; fresh.override = slab.override;
    const i = slabs.findIndex(s => s.id === slab.id);
    if (i >= 0) { slabs[i] = fresh; save(); render(); if (lastId === fresh.id) showLast(fresh); }
  } catch (e) { /* lookup failed; keep what the label said */ }
}

/* ---------------- adding ---------------- */
let lastId = null;
function addSlab(info) {
  if (info.cert) {
    const dupe = slabs.find(s => s.cert === info.cert);
    if (dupe) { status("Already scanned: " + dupe.name + " (cert " + dupe.cert + ")"); return null; }
  }
  const s = buildSlab(info);
  slabs.unshift(s); save();
  lastId = s.id; showLast(s);
  view = placed(s).tier; render();
  enrich(s);
  return s;
}
function showLast(s) {
  const p = placed(s), el = $("last");
  el.className = p.tier; el.hidden = false;
  el.innerHTML = `<b>${esc(NAMES[p.tier])}</b><div>${esc(s.name)}${s.set ? " · " + esc(s.set) : ""}</div>
    <div class="gbig">${s.grade.grade ? esc(gradeText(s)) : "Grade not read"}</div>
    <div class="g">${s.cert ? "cert " + esc(s.cert) : "no cert"}${s.certSure === false ? " · <strong>check this number</strong>" : ""}${s.source === "PSA" ? " · PSA verified" : ""} <button class="mini" data-name="${esc(s.id)}">Fix name</button><button class="mini" data-cert="${esc(s.id)}">Fix cert</button></div>
    <div class="note">${esc(p.why)}</div>`;
}

/* ---------------- list ---------------- */
const GRADES = ["", "10", "9.5", "9", "8.5", "8", "7.5", "7", "6.5", "6", "5.5", "5", "4.5", "4", "3.5", "3", "2.5", "2", "1.5", "1", "A"];
function gradeText(s, short) {
  const g = s.grade;
  if (g.grade === "A") return (g.company || "") + " Authentic";
  return [g.company, short ? "" : g.word, g.grade].filter(Boolean).join(" ") + (g.edited ? " (set by hand)" : "");
}
function certLink(s) {
  const n = String(s.cert || "").replace(/\D/g, ""), co = (s.grade.company || "").toUpperCase();
  if (n.length < 5) return "";
  if (co === "PSA") return `<a href="https://www.psacard.com/cert/${n}" target="_blank" rel="noopener">PSA cert page</a>`;
  if (co === "CGC") return `<a href="https://www.cgccards.com/certlookup/${n}/" target="_blank" rel="noopener">CGC cert page</a>`;
  return "";
}
function render() {
  const groups = { t1: [], t2: [], misc: [] };
  for (const s of slabs) groups[placed(s).tier].push(s);
  $("n1").textContent = groups.t1.length; $("n2").textContent = groups.t2.length; $("n3").textContent = groups.misc.length;
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.t === view));
  const items = groups[view];
  $("list").innerHTML = items.length ? items.map(s => {
    const p = placed(s);
    const meta = [s.set, s.number ? "#" + s.number : "", s.cert ? "cert " + s.cert + (s.certSure === false ? " (check)" : "") : "", s.source === "PSA" ? "PSA verified" : ""].filter(Boolean).join(" · ");
    return `<div class="item">
      <div class="top"><span class="gb${s.grade.grade ? "" : " none"}">${esc(s.grade.grade ? gradeText(s, true) : "No grade")}</span><div class="nm">${esc(s.name)}</div></div>
      ${meta ? `<div class="meta">${esc(meta)}</div>` : ""}
      <div class="why">${esc(p.why)}</div>
      <div class="acts">
        <select data-id="${esc(s.id)}" aria-label="Move slab">${["auto", "t1", "t2", "misc"].map(t => `<option value="${t}"${(s.override || "auto") === t ? " selected" : ""}>${t === "auto" ? "Auto tier" : "Move to " + NAMES[t]}</option>`).join("")}</select>
        <select data-grade="${esc(s.id)}" aria-label="Set grade">${GRADES.map(g => `<option value="${g}"${String(s.grade.grade) === g ? " selected" : ""}>${g === "" ? "Grade ?" : g === "A" ? "Authentic" : "Grade " + g}</option>`).join("")}</select>
        <button data-name="${esc(s.id)}">Fix name</button>
        <button data-cert="${esc(s.id)}">Fix cert</button>
        <button data-del="${esc(s.id)}">Remove</button>
        ${certLink(s)}
      </div></div>`;
  }).join("") : `<div class="empty">No ${NAMES[view]} slabs yet.</div>`;
}
document.querySelector(".tabs").addEventListener("click", e => { const b = e.target.closest("button"); if (b) { view = b.dataset.t; render(); } });
$("list").addEventListener("change", e => {
  const gid = e.target.dataset.grade;
  if (gid) { const s = slabs.find(x => x.id === gid); s.grade.grade = e.target.value; s.grade.sure = true; s.grade.word = ""; s.grade.edited = true; if (!s.grade.company) s.grade.company = settings.defco; save(); render(); if (lastId === s.id) showLast(s); return; }
  const id = e.target.dataset.id; if (!id) return; const s = slabs.find(x => x.id === id); s.override = e.target.value === "auto" ? null : e.target.value; save(); render(); });
function fixCert(id) {
  const s = slabs.find(x => x.id === id); if (!s) return;
  const v = window.prompt("Cert number for " + s.name, s.cert || "");
  if (v == null) return;
  const n = v.replace(/\D/g, "");
  if (n.length < 5) { status("That doesn't look like a cert number.", true); return; }
  if (slabs.some(x => x !== s && x.cert === n)) { status("Cert " + n + " is already in your list.", true); return; }
  s.cert = n; s.certSure = true; save(); render(); if (lastId === s.id) showLast(s);
  status("Cert updated to " + n + ".");
  enrich(s);
}
function fixName(id) {
  const s = slabs.find(x => x.id === id); if (!s) return;
  const v = window.prompt("Card name (as on the label)", s.name || "");
  if (v == null || !v.trim()) return;
  s.name = v.trim();
  const p = Rules.parseText([s.year, s.set, s.name, s.desc].join(" "), lists);
  s.franchise = p.franchise; s.flags = p.flags;
  save(); render(); if (lastId === s.id) showLast(s);
  status("Name updated — tier re-checked.");
}
$("last").addEventListener("click", e => { if (e.target.dataset.name) return fixName(e.target.dataset.name); const id = e.target.dataset.cert; if (id) fixCert(id); });
$("list").addEventListener("click", e => { if (e.target.dataset.name) return fixName(e.target.dataset.name); if (e.target.dataset.cert) return fixCert(e.target.dataset.cert); const id = e.target.dataset.del; if (!id) return; slabs = slabs.filter(x => x.id !== id); save(); render(); });

/* ---------------- manual add ---------------- */
$("add").addEventListener("click", () => {
  const v = $("manual").value.trim(); if (!v) return;
  if (/^\d{5,12}$/.test(v)) {
    if (!psaAvailable) { status("PSA lookup isn't set up, so a cert number alone can't be looked up. Type the label text instead.", true); return; }
    addSlab({ cert: v, company: "PSA", name: "Looking up cert " + v + "…", source: "manual" });
  } else {
    const l = Label.readLabel(v.replace(/\s+(?=(GEM|MINT|NM|EX|VG)\b)/i, "\n"), settings.defco);
    const typed = Rules.parseText(v, lists);
    const gm = v.match(/\b(PSA|CGC|BGS|SGC|TAG)\s*(10|[1-9](?:\.5)?)\b/i);
    addSlab({ ...l, name: v, desc: v, company: gm ? gm[1].toUpperCase() : l.company, grade: gm ? gm[2] : l.grade, year: typed.year, source: "manual" });
  }
  $("manual").value = "";
});
$("manual").addEventListener("keydown", e => { if (e.key === "Enter") $("add").click(); });

/* ---------------- export ---------------- */
function rows() {
  return slabs.map(s => { const p = placed(s); return [NAMES[p.tier], s.name, s.set, s.year, s.number, s.grade.company, s.grade.grade, s.cert, p.why]; });
}
$("csv").addEventListener("click", () => {
  const q = v => '"' + String(v ?? "").replace(/"/g, '""') + '"';
  const csv = [["Tier", "Card", "Set", "Year", "Number", "Grader", "Grade", "Cert", "Reason"], ...rows()].map(r => r.map(q).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "slabs-" + new Date().toLocaleDateString("en-CA") + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
});
$("copy").addEventListener("click", async () => {
  const txt = ["t1", "t2", "misc"].map(t => {
    const g = rows().filter(r => r[0] === NAMES[t]);
    return `${NAMES[t]} (${g.length})\n` + g.map(r => `- ${r[1]}${r[2] ? " · " + r[2] : ""} · ${[r[5], r[6]].filter(Boolean).join(" ")}${r[7] ? " · cert " + r[7] : ""}`).join("\n");
  }).join("\n\n");
  try { await navigator.clipboard.writeText(txt); status("List copied."); } catch (e) { status("Couldn't copy — try Export CSV.", true); }
});
let clearArmed = 0;
$("clear").addEventListener("click", () => {
  if (Date.now() - clearArmed < 3000) { slabs = []; save(); render(); $("last").hidden = true; status("Cleared."); $("clear").textContent = "Clear all"; clearArmed = 0; }
  else { clearArmed = Date.now(); $("clear").textContent = "Tap again to clear"; setTimeout(() => { $("clear").textContent = "Clear all"; }, 3000); }
});

/* ---------------- settings ---------------- */
$("defco").value = settings.defco; $("sound").checked = settings.sound; $("usepsa").checked = settings.usepsa;
["defco", "sound", "usepsa"].forEach(id => $(id).addEventListener("change", () => {
  settings = { defco: $("defco").value, sound: $("sound").checked, usepsa: $("usepsa").checked };
  store.set("ss.settings", settings); checkPsa();
}));
function fillLists() { $("lp").value = lists.pokemon.join("\n"); $("ld").value = lists.disney.join("\n"); $("lo").value = lists.onepiece.join("\n"); }
function readLists() {
  const p = id => $(id).value.split("\n").map(s => s.trim()).filter(Boolean);
  lists = { pokemon: p("lp"), disney: p("ld"), onepiece: p("lo") };
  store.set("ss.lists", lists); render();
}
fillLists();
["lp", "ld", "lo"].forEach(id => $(id).addEventListener("change", readLists));
$("restore").addEventListener("click", () => { lists = JSON.parse(JSON.stringify(Rules.DEFAULT_LISTS)); fillLists(); readLists(); });
$("t2rules").textContent = Rules.T2.map(r => r[1]).join(" · ");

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
function cropGuide(video) {
  // Map the on-screen guide box onto the video's own pixels (video uses object-fit: cover).
  const vw = video.videoWidth, vh = video.videoHeight;
  const box = $("cam").getBoundingClientRect(), g = $("guide").getBoundingClientRect();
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
  // Grayscale + contrast stretch: slab labels are dark text on a light label.
  const img = ctx.getImageData(0, 0, W, H), d = img.data;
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
function readBarcode(canvas) {
  if (!zx) return "";
  const { Z, r } = zx;
  try {
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    const txt = r.decode(bmp).getText();
    r.reset();
    const m = String(txt).match(/(\d{7,10})(?!.*\d{7,10})/); // a QR may hold a link ending in the cert
    return m ? m[1] : "";
  } catch (e) { try { r.reset(); } catch (_) {} return ""; }
}

/* ---------------- deciding on a cert ----------------
   Each frame can vote for a cert three ways: the barcode (counts most), a digits-only text pass,
   and the normal text pass. A cert is accepted when the barcode has read it, or the text passes
   agree on it across frames and clearly outvote any other reading. */
const fresh = () => ({ votes: {}, barcode: {}, best: null, grades: {}, names: {}, frames: 0, misses: 0 });
let cand = fresh();
let cooldownCert = "", cooldownUntil = 0;
async function readFrame(canvas) {
  const w = await getWorker();
  const bar = readBarcode(canvas);
  const { data } = await w.recognize(canvas);
  let digits = "";
  const l0 = Label.readLabel(data.text || "", settings.defco);
  if (l0.cert || bar) {
    // second pass that can only see digits: fixes O/0, B/8, S/5 and friends
    await w.setParameters({ tessedit_char_whitelist: "0123456789" });
    try { digits = Label.certOf((await w.recognize(canvas)).data.text || ""); } finally { await w.setParameters({ tessedit_char_whitelist: "" }); }
  }
  return handleText(data.text || "", { bar, digits });
}
function vote(cert, n) { if (cert) cand.votes[cert] = (cand.votes[cert] || 0) + n; }
const nameExtras = () => [...lists.pokemon, ...lists.disney, ...lists.onepiece];
function handleText(text, extra = {}) {
  const l = Label.readLabel(text, settings.defco);
  if (l.name) l.name = Label.fixName(l.name, nameExtras());
  const bar = extra.bar || "", digits = extra.digits || "";
  if (!l.cert && !bar && !digits) {
    if (++cand.misses >= 3) { cand = fresh(); $("guide").classList.remove("hit"); }
    return null;
  }
  cand.misses = 0; cand.frames++;
  if (bar) { vote(bar, 5); cand.barcode[bar] = true; }
  vote(digits, 2);
  vote(l.cert, 1);
  if (l.grade) cand.grades[l.grade] = (cand.grades[l.grade] || 0) + 1;
  if (l.name && l.name.length >= 3) cand.names[l.name] = (cand.names[l.name] || 0) + 1;
  const score = r => (r.gradeSure ? 100 : r.grade ? 50 : 0) + Math.min(r.desc.length, 49);
  if (!cand.best || score(l) > score(cand.best)) cand.best = l;

  const ranked = Object.entries(cand.votes).sort((a, b) => b[1] - a[1]);
  const [lead, leadVotes] = ranked[0];
  const runnerUp = ranked[1] ? ranked[1][1] : 0;
  if (lead === cooldownCert && Date.now() < cooldownUntil) return null;
  $("guide").classList.add("hit");

  const certOk = cand.barcode[lead] || (leadVotes >= 6 && leadVotes >= runnerUp * 2);
  const b = cand.best;
  const agreed = b.grade && (b.gradeSure || cand.grades[b.grade] >= 2);
  status(`Reading cert ${lead}${cand.barcode[lead] ? " (barcode)" : ""} · ${b.grade ? "grade " + b.grade : "looking for the grade"}…`);
  if (!certOk && cand.frames < 10) return null;
  if (!agreed && cand.frames < 6) return null;

  const certSure = !!(cand.barcode[lead] || (leadVotes >= 6 && leadVotes >= runnerUp * 2));
  // the name read most often across the frames wins
  const topName = Object.entries(cand.names).sort((x, y) => y[1] - x[1])[0];
  const chosen = { ...b, cert: lead, name: topName ? topName[0] : b.name };
  cand = fresh();
  cooldownCert = lead; cooldownUntil = Date.now() + 4000;
  const s = addSlab({ ...chosen, certSure, source: "camera" });
  if (s) {
    beep(); flash();
    if (!certSure) status(`Got ${s.name}, but double-check cert ${s.cert} — tap Fix cert if it's wrong.`, true);
    else if (!s.grade.grade) status("Got " + s.name + " but couldn't read the grade — set it in the list below.", true);
    else status(`Got it — ${s.name}, ${s.grade.company} ${s.grade.grade}. Next slab.`);
  }
  return s;
}

/* ---------------- camera ---------------- */
let stream = null, running = false, busy = false, wakeLock = null, track = null;
async function startCamera() {
  status("Starting camera…");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (e) {
    status(e && e.name === "NotAllowedError" ? "Camera permission was denied. Allow camera access for this site in Settings, then try again." : "Couldn't open the camera: " + (e && e.message || e), true);
    return;
  }
  const v = $("video"); v.srcObject = stream; await v.play().catch(() => {});
  track = stream.getVideoTracks()[0];
  try {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (caps.torch) $("torch").hidden = false;
    if (caps.focusMode && caps.focusMode.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
  } catch (e) {}
  $("start").hidden = true; $("guide").hidden = false; $("camtools").hidden = false;
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch (e) {}
  status("Loading text reader…");
  getBarcode().catch(() => {});
  try { await getWorker(); } catch (e) { status("Couldn't load the text reader. Check your connection and reload.", true); return; }
  running = true; $("pause").textContent = "Pause";
  status("Scanning — hold a slab label in the box.");
  loop();
}
async function loop() {
  if (!running) return;
  const v = $("video");
  if (!busy && v.readyState >= 2 && v.videoWidth) {
    busy = true;
    try { await readFrame(cropGuide(v)); } catch (e) {}
    busy = false;
  }
  setTimeout(loop, 150);
}
$("go").addEventListener("click", () => {
  // unlock audio on the tap (iOS)
  try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch (e) {}
  startCamera();
});
$("pause").addEventListener("click", () => {
  running = !running; $("pause").textContent = running ? "Pause" : "Resume";
  status(running ? "Scanning — hold a slab label in the box." : "Paused.");
  if (running) loop();
});
let torchOn = false;
$("torch").addEventListener("click", () => { torchOn = !torchOn; track?.applyConstraints({ advanced: [{ torch: torchOn }] }).catch(() => {}); });
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible" && running) { try { wakeLock = await navigator.wakeLock?.request("screen"); } catch (e) {} }
});
if (!navigator.mediaDevices?.getUserMedia) {
  $("go").disabled = true;
  $("start").querySelector("p").textContent = "This browser can't open the camera here. Open the site in Safari or Chrome over https.";
}

// warm up the text reader in the background so the first scan is quick
setTimeout(() => { getWorker().catch(() => {}); getBarcode().catch(() => {}); }, 1500);

/* ---------------- boot ---------------- */
render();
checkPsa();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

// test hook (used for local testing with still images)
window.__slab = { readFrame, drawForOcr, handleText, get slabs() { return slabs; } };
})();
