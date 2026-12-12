// Reads the text OCR'd from a slab label: cert number, grader, grade, card name.
(function (root) {
  const GRADE_WORDS = "GEM\\s*-?\\s*MT|GEM\\s*MINT|PRISTINE|BLACK\\s*LABEL|MINT\\s*\\+?|NM\\s*-?\\s*MT\\s*\\+?|NEAR\\s*MINT|NM\\s*\\+?|EX\\s*-?\\s*MT\\s*\\+?|EX\\s*\\+?|VG\\s*-?\\s*EX\\s*\\+?|VG|GOOD|FAIR|POOR|PR|FR|GD";
  const GRADE_RE = new RegExp("(" + GRADE_WORDS + ")\\s*[:\\-]?\\s*(10|[1-9](?:\\.5)?)(?![\\d.])", "i");

  function certOf(text) {
    // Cert numbers are 7 to 10 digits on their own (ignore years and card numbers).
    const nums = (text.replace(/[Oo](?=\d)|(?<=\d)[Oo]/g, "0").match(/(?<![\d#\/])\d{7,10}(?![\d\/])/g) || []);
    if (!nums.length) return "";
    return nums.sort((a, b) => b.length - a.length)[0];
  }

  function companyOf(text, fallback) {
    if (/\bPSA\b/i.test(text)) return "PSA";
    if (/\bCGC\b/i.test(text)) return "CGC";
    if (/BECKETT|\bBGS\b|\bBVG\b/i.test(text)) return "BGS";
    if (/\bSGC\b/i.test(text)) return "SGC";
    return fallback || "";
  }

  // Grade words, most specific first. Plain "EX" only counts right before a number on the same line
  // (so a card called "Charizard ex" isn't read as an EX grade).
  const WORDS = [["GEM MT",/GEM\s*-?\s*M(T|INT)/i],["PRISTINE",/PRISTINE/i],["BLACK LABEL",/BLACK\s*LABEL/i],["NM-MT",/NM\s*-\s*MT/i],["EX-MT",/EX\s*-\s*MT/i],["VG-EX",/VG\s*-\s*EX/i],["MINT",/\bMINT\b/],["NM",/\bNM\b/],["VG",/\bVG\b/],["GOOD",/\bGOOD\b/],["EX",/\bEX[ \t]*\+?[ \t]*(?:10|[1-9](?:\.5)?)\b/]];
  const SAME_LINE = new RegExp("(" + GRADE_WORDS + ")[ \\t]*[:\\-]?[ \\t]*(10|[1-9](?:\\.5)?)(?![\\d.])", "i");
  // PSA's scale: each grade word goes with one number, so the two can check each other.
  const PSA_SCALE = { "GEM MT": 10, "MINT": 9, "NM-MT": 8, "NM": 7, "EX-MT": 6, "EX": 5, "VG-EX": 4, "VG": 3, "GOOD": 2, "FR": 1.5, "PR": 1 };
  // Long grade words are distinctive enough to trust anywhere on the label. Short ones (NM, EX, VG,
  // GOOD, FR, PR) turn up in noise from the card art, so they only count right next to a grade number.
  const STRONG = [["GEM MT", /GEM\s*-?\s*M(T|INT)/i], ["PRISTINE", /PRISTINE/i], ["BLACK LABEL", /BLACK\s*LABEL/i],
    ["NM-MT", /NM\s*-\s*MT/i], ["EX-MT", /EX\s*-\s*MT/i], ["VG-EX", /VG\s*-\s*EX/i], ["MINT", /\bMINT\b/i]];
  const NUM = /^(10|[1-9](?:\.5)?)$/;
  const SHORT_SAME_LINE = /\b(NM|EX|VG|GOOD|FAIR|POOR|FR|PR)\s*\+?\s*(10|[1-9](?:\.5)?)\s*$/;
  function gradeOf(text, company) {
    const T = text.toUpperCase();
    const lines = text.split(/\n/).map(l => l.trim());
    const isPSA = (company || "PSA") === "PSA";
    const result = (word, num, plus) => {
      if (!num) {
        if (isPSA && PSA_SCALE[word] != null) return { word: word + (plus ? "+" : ""), grade: String(PSA_SCALE[word] + (plus && PSA_SCALE[word] < 10 ? 0.5 : 0)), sure: false };
        return { word, grade: "", sure: false };
      }
      // word and number agree -> sure. If they disagree, keep the number (it's printed big) but don't trust it yet.
      const agree = !isPSA || PSA_SCALE[word] == null || Math.floor(Number(num)) === PSA_SCALE[word];
      return { word: word + (plus ? "+" : ""), grade: num, sure: agree };
    };

    // 1) a strong word, with its number on the same line or the next line
    for (let i = 0; i < lines.length; i++) {
      const w = STRONG.find(x => x[1].test(lines[i]));
      if (!w) continue;
      const after = lines[i].split(w[1]).pop();
      const plus = /^\s*-?\s*\+/.test(after) || /\+/.test(after.slice(0, 3));
      const same = after.replace(/[+\s:\-]/g, " ").trim().split(/\s+/).find(t => NUM.test(t));
      const next = (lines[i + 1] || "").split(/\s+/).filter(Boolean);
      const below = next.length && next.length <= 3 ? next.find(t => NUM.test(t)) : "";
      return result(w[0], same || below || "", plus);
    }
    // 2) a short word only when a number sits right after it, at the end of a line
    for (const l of lines) {
      const m = l.toUpperCase().match(SHORT_SAME_LINE);
      if (m) {
        const word = { FAIR: "FR", POOR: "PR" }[m[1]] || m[1];
        if (word === "EX" && /\bex\s*\d/.test(l)) continue; // "Charizard ex 10" is the card, not an EX grade
        return { word, grade: m[2], sure: false }; // short words show up in noise: never trusted alone
      }
    }
    if (/\bAUTH(ENTIC)?\b/.test(T)) return { word: "AUTHENTIC", grade: "A", sure: true };
    // 3) a lone grade number on its own short line
    for (const l of lines) {
      const toks = l.split(/\s+/).filter(Boolean);
      if (toks.length <= 2 && toks.some(t => NUM.test(t)) && !/#/.test(l)) return { word: "", grade: toks.find(t => NUM.test(t)), sure: false };
    }
    return null;
  }

  const stripGrade = s => s.replace(new RegExp(SAME_LINE.source, "gi"), (m, w) => /^ex$/.test(w.trim()) ? m.replace(/\s*(10|[1-9](\.5)?)$/, "") : " ").replace(/\s(10|[1-9](?:\.5)?)\s*$/, "").replace(/\b(GEM\s*-?\s*M(T|INT)|PRISTINE|NM\s*-\s*MT|EX\s*-\s*MT|VG\s*-\s*EX|MINT)\b/gi, " ").replace(/\s+GEM(\s*-?\s*M\w{0,3})?\s*$/i, "").replace(/\s+/g, " ").trim();

  // PSA-style lines: "2023 POKEMON SV OBSIDIAN FLAMES" / "#223 CHARIZARD ex" / "SPECIAL ILLUSTRATION RARE"
  // the edge of the slab often reads as junk like "11]" or "{18" in front of the first word
  const dejunk = s => String(s || "").replace(/^(?:[^A-Za-z\s]+\s+)+/, "").replace(/^F\.?A\.?\s?\/\s?/i, "").trim();   // "FA/KOFFING" -> "KOFFING" (FA stays in the description)
  // a line that is the rarity (SPECIAL ILLUSTRATION RARE, ULTRA RARE ...) is never the card name
  const isRarityLine = l => /^\W*(SPECIAL|SHINY|SSR|ILLUS\w*|ULTRA|DOUBLE|HYPER|SECRET|SUPER\s+RARE|ART\s+RARE|RARE|HOLO|REV(ERSE)?\.?\s+HOLO|1ST\s+ED\w*|SHADOWLESS|PROMO)\b/i.test(dejunk(l));
  // the rarity line, tidied up even when the reader garbles part of it ("SPECIAL ILLUSTRATION FAH")
  function rarityOf(text) {
    const t = String(text || "").toUpperCase();
    if (/SPECIAL\s*ILL|SPECIAL\s*ILUS/.test(t)) return "SPECIAL ILLUSTRATION RARE";
    if (/SPECIAL\s*ART/.test(t)) return "SPECIAL ART RARE";
    if (/HYPER\s*R/.test(t)) return "HYPER RARE";
    if (/\bULTRA\s*R|^\W*L?TRA\s+RARE/m.test(t)) return "ULTRA RARE";
    if (/DOUBLE\s*R/.test(t)) return "DOUBLE RARE";
    if (/\bILL?US(T|TR|TRATION)?\.?\s*(R|$)|^\W*ILLUSTRATION\b/m.test(t)) return "ILLUSTRATION RARE";
    if (/\bSUPER\s*RARE\b/.test(t)) return "SUPER RARE";
    if (/\bART\s*RARE\b/.test(t)) return "ART RARE";
    return "";
  }
  function nameOf(lines) {
    nameOf.weak = false;
    lines = lines.filter(l => !isRarityLine(l));
    const hashLine = lines.find(l => /#\s?[A-Z]{0,4}\d+/i.test(l));
    if (hashLine) {
      const n = stripGrade(hashLine.replace(/^.*?#\s?[A-Z]{0,4}[\d\/]+\s*/i, ""));
      if (n.length >= 3) return n;
    }
    // modern PSA labels: year + set on line 1, card name on line 2
    const yi = lines.findIndex(l => /\b(199\d|20[0-3]\d)\b/.test(l) && /POK[EÉ]MON|P\.\s?M\.|\bJPN\b|DISNEY|LORCANA|ONE\s?PIECE|BANDAI/i.test(l));
    if (yi >= 0 && lines[yi + 1]) {
      const n = stripGrade(lines[yi + 1].replace(/#\s?[A-Z]{0,4}[\d\/]+/gi, ""));
      if ((n.match(/[A-Za-z]/g) || []).length >= 3 && !/^(SUPER|SPECIAL|ILLUSTRATION|ART|HOLO|1ST)\b/i.test(n)) return n;
    }
    const cand = lines.filter(l => /[a-z]{3}/i.test(l) && !/^\d{4}\b/.test(l) && !GRADE_RE.test(l) && !isRarityLine(l));
    nameOf.weak = true;
    return stripGrade(cand.sort((a, b) => b.length - a.length)[0] || "");
  }

  /* ---------- the grade is the number printed directly above the cert number ---------- */
  const gnum = t => {
    // needs at least one real digit: a lone "|" or "l" is usually the slab's edge, not a 1
    if (!/\d/.test(String(t || ""))) return "";
    const c = String(t || "").replace(/[Oo]/g, "0").replace(/[lI|!]/g, "1").replace(/[^\d.]/g, "");
    return /^(10|[1-9](\.5)?)$/.test(c) ? c : "";
  };
  // Using word positions from the image: the closest grade-sized number above the cert, lined up with it.
  function gradeFromBoxes(words, cert) {
    if (!words || !cert) return "";
    const cw = words.find(w => String(w.text).replace(/\D/g, "").includes(cert));
    if (!cw) return "";
    const b = cw.bbox, h = Math.max(4, b.y1 - b.y0);
    let best = "", gap = Infinity;
    for (const w of words) {
      if (w === cw) continue;
      const g = gnum(w.text); if (!g) continue;
      const wb = w.bbox;
      const above = wb.y1 <= b.y0 + h * 0.4 && b.y0 - wb.y1 < h * 5;
      const lined = wb.x1 >= b.x0 - h * 2 && wb.x0 <= b.x1 + h * 2;
      if (above && lined && b.y0 - wb.y1 < gap) { gap = b.y0 - wb.y1; best = g; }
    }
    return best;
  }
  // Using text order only: the last grade-sized number on the line(s) just above the cert line.
  function gradeAboveCert(text, cert) {
    if (!cert) return "";
    const lines = String(text).split(/\n/).map(l => l.trim()).filter(Boolean);
    const i = lines.findIndex(l => l.replace(/\D/g, "").includes(cert));
    for (const k of [i - 1, i - 2]) {
      if (k < 0) break;
      const toks = lines[k].split(/\s+/).reverse();
      for (const t of toks) { const g = gnum(t); if (g) return g; if (/[A-Za-z]{2}/.test(t)) break; }
    }
    return "";
  }

  function readLabel(raw, fallbackCompany, words) {
    const text = String(raw || "").replace(/[|_~`]/g, " ").replace(/[ \t]+/g, " ");
    const lines = text.split(/\n+/).map(s => s.trim()).filter(s => s.replace(/[^a-z0-9]/gi, "").length >= 2);
    const cert = certOf(text);
    const company = companyOf(text, fallbackCompany);
    let g = gradeOf(text, company);
    const boxed = gradeFromBoxes(words, cert);
    const above = boxed || gradeAboveCert(text, cert);
    if (above) {
      const wordFits = g && g.word && PSA_SCALE[g.word.replace("+", "")] != null && Math.floor(PSA_SCALE[g.word.replace("+", "")]) === Math.floor(Number(above));
      const ci = lines.findIndex(l => l.replace(/\D/g, "").includes(cert));
      const cleanLine = ci > 0 && lines[ci - 1].split(/\s+/).length <= 2 && !/[A-Za-z]{2}/.test(lines[ci - 1]);
      const trusted = !!boxed || wordFits || cleanLine;
      // the number above the cert IS the grade; the word is only kept when it matches
      const w = g && g.word && (company !== "PSA" || PSA_SCALE[g.word.replace("+", "")] == null || Math.floor(PSA_SCALE[g.word.replace("+", "")]) === Math.floor(Number(above))) ? g.word : "";
      g = { word: w, grade: above, sure: trusted, from: "above cert" };
    } else if (g) g = { ...g, sure: false }; // without the position check, don't fully trust it
    const desc = lines.filter(l => !(cert && l.replace(/\D/g, "") === cert)).join(" ").replace(cert, "").replace(/\s+/g, " ").trim();
    const year = (desc.match(/\b(199\d|20[0-3]\d)\b/) || [])[1] || "";
    const yearLines = lines.filter(l => /\b(199\d|20[0-3]\d)\b/.test(l));
    const setLine = yearLines.find(l => /POK[EÉ]MON|P\.\s?M\.|\bJPN\b|DISNEY|LORCANA|ONE\s?PIECE|BANDAI|WOTC/i.test(l)) || yearLines[0] || "";
    return {
      cert,
      company,
      grade: g ? g.grade : "",
      gradeWord: g ? g.word : "",
      gradeSure: !!(g && g.sure),
      name: dejunk(nameOf(lines.filter(l => !(cert && l.includes(cert))))),
      nameWeak: nameOf.weak,
      rarity: rarityOf(text),
      set: dejunk(stripGrade(setLine.replace(/\b(199\d|20[0-3]\d)\b/, "").replace(/#\s?[A-Z]{0,4}[\d\/]+/gi, ""))),
      year,
      desc
    };
  }

  /* ---------- name spell-check ----------
     The camera sometimes misreads a letter or two (CHARIZARO, UMBRE0N). Each word of the name is
     compared with real Pokémon names and the Tier 1 character lists, and snapped to the closest one
     when it is only a letter or two off. Card terms (ex, VMAX, HOLO…) are left alone. */
  const KEEP = new Set("EX GX V VMAX VSTAR HOLO PRIME LV X FULL ART SPECIAL ILLUSTRATION RARE EDITION 1ST SHADOWLESS REVERSE REV FOIL TEAM ROCKET'S DARK LIGHT SHINING CRYSTAL GOLD STAR DELTA MEGA M RADIANT ALOLAN GALARIAN HISUIAN PALDEAN TAG TRAINER GALLERY ENCHANTED PROMO BREAK LEGEND BABY BLACK STAR SECRET ALT ALTERNATE TERA AND THE OF".split(" "));
  let DICT = null;
  function dict(extra) {
    const words = new Set();
    const add = n => String(n).toUpperCase().split(/[\s\-]+/).forEach(w => { if (w.replace(/[^A-Z]/g, "").length >= 3) words.add(w.replace(/[^A-Z'.]/g, "")); });
    (root.POKEMON_NAMES || []).forEach(add);
    (extra || []).forEach(add);
    return [...words];
  }
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let low = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < low) low = cur[j];
      }
      if (low > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  const OCR_FIX = { "0": "O", "1": "I", "5": "S", "8": "B", "6": "G", "|": "I", "$": "S" };
  function fixWord(w, words) {
    if ((w.match(/[A-Za-z]/g) || []).length < 2 || (w.match(/\d/g) || []).length > (w.match(/[A-Za-z]/g) || []).length) return w;
    const core = w.toUpperCase().replace(/[01568|$]/g, c => OCR_FIX[c]).replace(/[^A-Z'.]/g, "");
    if (core.length < 4 || KEEP.has(core) || words.includes(core)) return w === core || /^[A-Z'.]+$/i.test(w) ? w : core;
    const max = core.length >= 7 ? 2 : 1;
    let best = null, bestD = max + 1, tie = false;
    for (const d of words) {
      const k = dist(core, d, max);
      if (k < bestD) { best = d; bestD = k; tie = false; } else if (k === bestD) tie = true;
    }
    return best && !tie ? best : w;
  }
  function fixName(name, extraNames) {
    if (!DICT || extraNames) DICT = dict(extraNames);
    return String(name || "").split(/(\s+|-)/).map(t => /^\s+$|^-$/.test(t) || !t ? t : fixWord(t, DICT)).join("").trim();
  }

  root.Label = { rarityOf, cleanName: n => dejunk(stripGrade(String(n || ""))), readLabel, certOf, gradeOf, fixName, gradeFromBoxes, gradeAboveCert };
})(typeof window !== "undefined" ? window : globalThis);
