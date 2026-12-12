// Tier rules for the AC Goat List (Tier 1) and AC Baby Goat List (Tier 2).
// Everything else is Miscellaneous. Tier 1 is checked first.
(function (root) {
  const DEFAULT_LISTS = {
    pokemon: ["Charizard","Pikachu","Mew","Mewtwo","Rayquaza","Gengar","Lugia","Dragonite","Flareon","Umbreon","Leafeon","Sylveon","Glaceon","Espeon","Vaporeon","Eevee","Jolteon"],
    disney: ["Mickey Mouse","Minnie Mouse","Cinderella","Ariel","Elsa","Woody","Stitch","Belle","Snow White","Donald","Buzz","Mike","Sully","Goofy"],
    onepiece: ["Luffy","Nami","Zoro","Chopper","Boa Hancock","Nico Robin","Sanji","Ace","Shanks","Uta"]
  };

  // [flag, label, keyword regex used on label / typed text]
  const T2 = [
    ["e_reader", "Any and all e-Reader cards", /e-?reader|expedition|aquapolis|skyridge/i],
    ["legendary_collection_reverse_holo", "Legendary Collection reverse holo", /legendary collection.*(reverse|rev\.?\s?(holo|foil))|(reverse|rev\.?\s?(holo|foil)).*legendary collection/i],
    ["alternate_art", "Alternate Art", /\balt(ernate)?\.?\s?art\b/i],
    ["first_ed_holo_psa6", "1st Edition holo, PSA 6+", null],
    ["vintage_holo_psa6", "Vintage holo, PSA 6+", null],
    ["gold_star", "Gold Star", /gold\s?star|☆|★/i],
    ["silver_border_ex", "Silver border EX", /silver\s?border/i],
    ["tag_team", "Tag Team", /tag\s?team/i],
    ["lv_x", "Lv. X", /\blv\.?\s?x\b|level\s?x\b/i],
    ["full_art_mega", "Full art Megas", /(mega|\bm\s+\w+).*full\s?art|full\s?art.*(mega|\bm\s+\w+)/i],
    ["vmax_alt_or_trainer_gallery", "VMAX alt art / Trainer Gallery", /vmax.*alt|alt.*vmax|trainer\s?gallery|\btg\s?\d+/i],
    ["prime", "PRIME", /\bprime\b/i],
    ["triumphant", "Triumphant", /triumphant/i],
    ["ir_ar", "Illustration Rare (IR), Art Rare (AR) or Character Rare (CHR)", /\b(ir|ar|chr|csr)\b|\bill(?:ust(?:ration|r)?|us)?\.?\s?rare|\bart\s?rare|character\s?(super\s?)?rare/i],
    ["mid_era_full_art", "Mid-era full art (BW / XY / SM)", /full\s?art/i]
  ];

  // "misc" is kept as the internal key for Tier 4 so lists saved before Tier 3/4 existed still load.
  const NAMES = { t1: "Tier 1", t2: "Tier 2", t3: "Tier 3", misc: "Tier 4", unk: "Unknown tier" };
  const TIERS = ["t1", "t2", "t3", "misc", "unk"];

  // Tier 3 (AC List): checked after Tier 1 and 2. Vintage holo / non-holo are decided in classify().
  const T3 = [
    ["half_art_mega", "Half art Mega"],
    ["v_full_art", "V or VSTAR full art"],
    ["hyper_rare", "Hyper rare (gold)"],
    ["secret_rare", "Secret rare (rainbow)"],
    ["modern_full_art", "Modern full art (ultra rare)"],
    ["half_art_ex", "Half art ex"],
    ["half_art_rule", "Half art GX / V / VMAX / VSTAR"],
    ["low_grade_holo_vintage", "Low grade holo vintage"],
    ["non_holo_vintage", "Non-holo vintage"]
  ];

  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hasWord = (hay, name) => new RegExp("(^|[^a-z0-9])" + escRe(name.toLowerCase()) + "($|[^a-z0-9])").test(hay);

  // Turn label text (from the camera, a typed line, or a PSA record) into a card object.
  function parseText(text, lists) {
    const line = String(text || "");
    const t = line.toLowerCase();
    const f = {};
    f.sir_sar = /\b(sir|sar)\b|special\s?(ill(?:ust(?:ration|r)?|us)?\.?|art)\s?rare|special\s?illus|special\s?art\b|\bs\.i\.r\b/i.test(line);
    for (const r of T2) if (r[2]) f[r[0]] = r[2].test(line);
    // Rarity stars (Scarlet & Violet era on): 1 gold star = Illustration Rare, 2 = Special Illustration Rare, 3 = Hyper Rare.
    // Older cards with a single star are Gold Stars (2004-2007), so the year decides what one star means.
    const yStar = Number((line.match(/\b(199\d|20[0-3]\d)\b/) || [])[1] || 0);
    const stars = Math.max(0, ...(line.match(/[★☆]+/g) || []).map(m => m.length));
    if (stars && !/gold\s?star/i.test(line) && (!yStar || yStar >= 2023)) {
      f.gold_star = false;
      if (stars === 1) f.ir_ar = true;
      else if (stars === 2) f.sir_sar = true;
      else f.hyper_rare_star = true;
    }
    if (f.sir_sar) f.ir_ar = false;
    if (f.full_art_mega) f.mid_era_full_art = false;

    // ---- era-aware full arts: BW/XY/SM (2011-2019) stay Tier 2, SWSH/SV (2020+) are Tier 3 ----
    const y = Number((line.match(/\b(199\d|20[0-3]\d)\b/) || [])[1] || 0);
    // set names that contain V / VMAX / VSTAR / GX words, so they don't make every card in the set look like one
    const noSet = line.replace(/\b(vstar\s+universe|vmax\s+climax|vmax\s+rising|vstar\s*(&|and)?\s*vmax\s+high\s+class|high\s+class\s+pack\s+gx|gx\s+ultra\s+shiny|gx\s+starter|v\s+starter|start\s+deck\s+v|v-?union|vmax\s+special\s+set|vstar\s+special\s+set)\b/ig, " ");
    const faPrefix = /(^|[\s#\d])F\.?A\.?\s?\/\s?[A-Z]/i.test(line);
    const fullArt = /full\s?art/i.test(line) || faPrefix;
    const isV = /\b(v|vstar|v-star)\b/i.test(noSet) && !/\bvmax\b/i.test(noSet);
    // "MEGA EVOLUTION", "MEGA BRAVE", "MEGA SYMPHONIA", "MEGA DREAM" are set names, not Mega cards
    const mega = /\bmega\b(?!\s+(evolution|brave|symphonia|dream)\b)|\bm\s+[a-z]/i.test(line);
    const exTok = /\bex\b/i.test(line);
    if (faPrefix) f.mid_era_full_art = true;
    // A Japanese "FA/" card with no ex / GX / V / VMAX / VSTAR is a Character Rare (CHR) or Art Rare: Tier 2
    if (faPrefix && !/\b(ex|gx|v|vmax|vstar|v-star|break|lv\.?\s?x)\b/i.test(noSet) && !mega && !f.sir_sar) f.ir_ar = true;
    if (f.mid_era_full_art) {
      const midEra = y ? (y >= 2011 && y <= 2019) : (/\bgx\b/i.test(line) || /\bEX\b/.test(line));
      if (!midEra || isV) f.mid_era_full_art = false;
    }
    // ---- Silver Border EX: a Pokémon-ex card from the EX era, 2003-2007 ----
    // Set names like "EX DELTA SPECIES" also say EX, so drop that part before looking for the card's own "ex".
    const noSetEx = line.replace(/\b(pokemon\s+(?:japanese\s+)?)ex\s+(?=[a-z])/ig, "$1").replace(/^\s*ex\s+(?=[a-z])/i, "");
    const cardEx = /\bex\b/i.test(noSetEx);
    const exEra = y ? (y >= 2003 && y <= 2007) : /\bpokemon\s+ex\s+[a-z]/i.test(line) && cardEx;
    if (cardEx && exEra) f.silver_border_ex = true;
    // Ultra Rare / SR cards are full arts too (that's how PSA labels modern full arts)
    const urSr = /(\bu|\b)l?tra\s?rare|super\s?rare|\bsr\b/i.test(line);
    // Tier 2 "Full Art Megas" are the XY era ones (M ___ EX, 2014-2017). The new Mega ___ ex full arts
    // (Ultra Rare / SR, 2025 on) are modern full arts: Tier 3.
    const xyMega = y ? y <= 2019 : !/\bmega\b(?!\s+(evolution|brave|symphonia|dream)\b)/i.test(line);
    if (!mega || !xyMega) f.full_art_mega = false;
    if (mega && xyMega && urSr && !f.sir_sar) f.full_art_mega = true;
    if (f.full_art_mega) f.mid_era_full_art = false;
    f.v_full_art = fullArt && isV;
    f.hyper_rare = !!f.hyper_rare_star || /hyper\s?rare|gold\s?rare|\bur\b/i.test(line) || (/\bgold\b/i.test(line) && !f.gold_star);
    delete f.hyper_rare_star;
    f.secret_rare = /\bsecret\b|rainbow|\bhr\b/i.test(line);
    f.modern_full_art = !f.mid_era_full_art && !f.v_full_art && !f.full_art_mega &&
      (urSr || (fullArt && (!y || y >= 2020)));
    f.half_art_mega = mega && exTok && !fullArt && !urSr && !f.full_art_mega && !f.sir_sar && !f.ir_ar && !f.hyper_rare && !f.secret_rare;
    const special = f.sir_sar || f.ir_ar || f.alternate_art || f.vmax_alt_or_trainer_gallery || f.tag_team || fullArt ||
      f.hyper_rare || f.secret_rare || f.modern_full_art || f.gold_star;
    f.half_art_ex = cardEx && !mega && !special;
    // half art GX / V / VMAX / VSTAR are Tier 3 like half art ex
    f.half_art_rule = /\b(gx|v|vmax|vstar|v-star)\b/i.test(noSet) && !mega && !special && !urSr && !f.lv_x && !f.prime;
    f.jp_shiny_ultra = /\bssr\b|shiny\s?super\s?rare/i.test(line) || (/japanese|\bjp\b/i.test(line) && /shiny\s?ultra\s?rare/i.test(line));
    f.first_edition = /1st\s?ed|first\s?ed/i.test(line);
    f.holo = /(\b|_)holo(foil)?\b/i.test(line) && !/rev(erse|\.)?\s?holo/i.test(line);
    const yr = (line.match(/\b(199\d|20[0-3]\d)\b/) || [])[1];
    f.vintage = (yr && +yr <= 2003) || /base set|jungle|fossil|team rocket|gym (heroes|challenge)|\bneo\b|wotc|vintage|legendary collection/i.test(line);
    // EX era (2003-2007) holos count as vintage holos too; EX era non-holos don't
    f.ex_era = (yr && +yr >= 2003 && +yr <= 2007) || /\bpokemon\s+(japanese\s+)?ex\s+[a-z]/i.test(line);
    const vintageHolo = f.vintage || f.ex_era;
    f.vintage_holo = vintageHolo && f.holo;
    // EX era holos are hard to judge, so they always get a warning
    if (/skyridge|aquapolis|expedition|e-?reader/i.test(line)) f.ex_era = false;
    f.caution = !!(f.ex_era && f.holo) || f.jp_shiny_ultra;

    let fr = "unknown";
    if (/lorcana|disney/.test(t)) fr = "disney";
    else if (/one\s?piece|\bop-?\d|\bst-?\d|bandai/.test(t)) fr = "onepiece";
    else if (/pok[eé]mon|\b(ex|gx|vmax|vstar)\b|base set/.test(t) || lists.pokemon.some(n => hasWord(t, n))) fr = "pokemon";
    else if (lists.disney.some(n => hasWord(t, n))) fr = "disney";
    else if (lists.onepiece.some(n => hasWord(t, n))) fr = "onepiece";

    return { name: line, franchise: fr, flags: f, year: yr || "" };
  }

  function classify(c, lists) {
    const f = c.flags || {};
    const fr = c.franchise || "unknown";
    const hay = [c.name, c.desc].join(" | ").toLowerCase();
    if (f.sir_sar) return { tier: "t1", why: "Special Illustration / Special Art Rare" };
    for (const [key, label] of [["pokemon", "Pokémon"], ["disney", "Disney"], ["onepiece", "One Piece"]]) {
      if (fr !== key && fr !== "unknown") continue;
      const hit = lists[key].find(n => hasWord(hay, n));
      if (hit) return { tier: "t1", why: `${label} goat: ${hit}` };
    }
    const g = c.grade || {};
    // Japanese Shiny Ultra Rares (SSR) are Tier 4 even though they are ex full arts (character cards stay Tier 1 above)
    if ((fr === "pokemon" || fr === "unknown") && f.jp_shiny_ultra) return { tier: "unk", why: "Japanese Shiny Ultra Rare (SSR): tier not decided yet" };
    if (fr === "pokemon" || fr === "unknown") {
      const psa6 = /psa/i.test(g.company || "") && Number(g.grade) >= 6;
      if (f.e_reader) return { tier: "t2", why: "e-Reader card" };
      if (f.legendary_collection_reverse_holo) return { tier: "t2", why: "Legendary Collection reverse holo" };
      if (f.first_edition && f.holo && psa6) return { tier: "t2", why: `1st Edition holo, PSA ${g.grade}` };
      if (f.vintage_holo && psa6) return { tier: "t2", why: `Vintage holo, PSA ${g.grade}` };
      for (const r of T2) if (r[2] !== null && f[r[0]]) return { tier: "t2", why: r[1] };
    }
    if (fr === "pokemon" || fr === "unknown") {
      for (const [k, label] of T3) {
        if (k === "low_grade_holo_vintage" || k === "non_holo_vintage") continue;
        if (f[k]) return { tier: "t3", why: label };
      }
      if ((f.first_edition || f.vintage_holo) && f.holo) {
        const why = !g.grade ? "Low grade holo vintage (no grade read; Tier 2 if PSA 6+)"
          : !/psa/i.test(g.company || "") ? `Low grade holo vintage (Tier 2 needs PSA 6+; this is ${g.company || "?"} ${g.grade})`
          : `Low grade holo vintage (PSA ${g.grade} is under 6)`;
        return { tier: "t3", why };
      }
      if (f.vintage && !f.holo) return { tier: "t3", why: "Non-holo vintage" };
    }
    return { tier: "misc", why: "Everything else" };
  }

  const CAUTION = "Proceed with caution";
  const caution = c => !!(c && c.flags && (c.flags.caution || c.flags.jp_shiny_ultra));
  const cautionWhy = c => {
    const f = (c && c.flags) || {};
    if (f.jp_shiny_ultra) return "Japanese Shiny Ultra Rare (SSR). There's no set tier for these yet, so check the price before buying.";
    return "EX era holo (2003–2007). These are hard to judge, so check the card closely before buying.";
  };
  root.Rules = { DEFAULT_LISTS, T2, T3, NAMES, TIERS, CAUTION, caution, cautionWhy, parseText, classify, hasWord };
})(typeof window !== "undefined" ? window : globalThis);
