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
    ["ir_ar", "Illustration Rare (IR) & Art Rare (AR)", /\b(ir|ar|chr|csr)\b|illustration\s?rare|\bart\s?rare|character\s?(super\s?)?rare/i],
    ["mid_era_full_art", "Mid-era full art (BW / XY / SM)", /full\s?art/i]
  ];

  const NAMES = { t1: "Tier 1", t2: "Tier 2", misc: "Miscellaneous" };

  const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hasWord = (hay, name) => new RegExp("(^|[^a-z0-9])" + escRe(name.toLowerCase()) + "($|[^a-z0-9])").test(hay);

  // Turn label text (from the camera, a typed line, or a PSA record) into a card object.
  function parseText(text, lists) {
    const line = String(text || "");
    const t = line.toLowerCase();
    const f = {};
    f.sir_sar = /\b(sir|sar)\b|special\s?(illustration|art)\s?rare|s\.?i\.?r\b/i.test(line);
    for (const r of T2) if (r[2]) f[r[0]] = r[2].test(line);
    if (f.sir_sar) f.ir_ar = false;
    if (f.full_art_mega) f.mid_era_full_art = false;
    f.first_edition = /1st\s?ed|first\s?ed/i.test(line);
    f.holo = /holo/i.test(line) && !/rev(erse|\.)?\s?holo/i.test(line);
    const yr = (line.match(/\b(199\d|20[0-3]\d)\b/) || [])[1];
    f.vintage = (yr && +yr <= 2003) || /base set|jungle|fossil|team rocket|gym (heroes|challenge)|\bneo\b|wotc|vintage|legendary collection/i.test(line);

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
    if ((fr === "pokemon" || fr === "unknown") && f.sir_sar) return { tier: "t1", why: "Special Illustration / Special Art Rare" };
    for (const [key, label] of [["pokemon", "Pokémon"], ["disney", "Disney"], ["onepiece", "One Piece"]]) {
      if (fr !== key && fr !== "unknown") continue;
      const hit = lists[key].find(n => hasWord(hay, n));
      if (hit) return { tier: "t1", why: `${label} goat: ${hit}` };
    }
    const g = c.grade || {};
    if (fr === "pokemon" || fr === "unknown") {
      const psa6 = /psa/i.test(g.company || "") && Number(g.grade) >= 6;
      if (f.e_reader) return { tier: "t2", why: "e-Reader card" };
      if (f.legendary_collection_reverse_holo) return { tier: "t2", why: "Legendary Collection reverse holo" };
      if (f.first_edition && f.holo && psa6) return { tier: "t2", why: `1st Edition holo, PSA ${g.grade}` };
      if (f.vintage && f.holo && psa6) return { tier: "t2", why: `Vintage holo, PSA ${g.grade}` };
      for (const r of T2) if (r[2] !== null && f[r[0]]) return { tier: "t2", why: r[1] };
    }
    let extra = "";
    if ((f.first_edition || f.vintage) && f.holo) {
      extra = !g.grade ? " (vintage holo, no grade read)"
        : !/psa/i.test(g.company || "") ? ` (vintage holo, but Tier 2 needs PSA 6+; this is ${g.company || "?"} ${g.grade})`
        : ` (vintage holo, but PSA ${g.grade} is under 6)`;
    }
    return { tier: "misc", why: "Not on either list" + extra };
  }

  root.Rules = { DEFAULT_LISTS, T2, NAMES, parseText, classify, hasWord };
})(typeof window !== "undefined" ? window : globalThis);
