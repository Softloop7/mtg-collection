// MTG Collection app: views and card data.
"use strict";

// ---- Card data -----------------------------------------------------------
const D = {
  meta: null,
  cards: [],        // {n, t, m, v, c, ci, l}
  printings: [],    // [id, card, set, number, rarity, finishes, released, promo, lang]
  sets: [],
  setByCode: new Map(),
  products: [],
  productById: new Map(),
  printingIndex: new Map(),  // scryfall id -> printing row index
  printingsOfCard: [],       // card index -> [printing row index], newest first
  nameKey: [],               // card index -> lowercase searchable name
};
const P = { ID: 0, CARD: 1, SET: 2, NUM: 3, RARITY: 4, FIN: 5, DATE: 6, PROMO: 7, LANG: 8 };

async function loadData() {
  const meta = await (await fetch("data/meta.json", { cache: "no-store" })).json();
  const v = "?v=" + meta.version;
  const get = async (f) => (await fetch("data/" + f + v)).json();
  const [cards, printings, sets, products] = await Promise.all([get("cards.json"), get("printings.json"), get("sets.json"), get("products.json")]);
  Object.assign(D, { meta, cards, printings, sets, products });
  D.setByCode = new Map(sets.map((s) => [s.code, s]));
  D.productById = new Map(products.map((p) => [p.id, p]));
  D.printingIndex = new Map();
  D.printingsOfCard = cards.map(() => []);
  printings.forEach((p, i) => { D.printingIndex.set(p[P.ID], i); D.printingsOfCard[p[P.CARD]].push(i); });
  D.printingsOfCard.forEach((list) => list.sort((a, b) => (printings[b][P.DATE] || "").localeCompare(printings[a][P.DATE] || "")));
  D.nameKey = cards.map((c) => fold(c.n));
  D.printingsOfSet = new Map();
  printings.forEach((p, i) => { const l = D.printingsOfSet.get(p[P.SET]); l ? l.push(i) : D.printingsOfSet.set(p[P.SET], [i]); });
  const numKey = (n) => [parseInt(n, 10) || 0, n];
  for (const list of D.printingsOfSet.values()) list.sort((a, b) => {
    const [x, xs] = numKey(printings[a][P.NUM]), [y, ys] = numKey(printings[b][P.NUM]);
    return x - y || xs.localeCompare(ys);
  });
  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({ type: "prune-data", version: meta.version });
  }
}

const fold = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 /]/g, "");

function cardImage(scryfallId, size = "small") {
  return `https://cards.scryfall.io/${size}/front/${scryfallId[0]}/${scryfallId[1]}/${scryfallId}.jpg`;
}
const setName = (code) => (D.setByCode.get(code) || { name: code.toUpperCase() }).name;
const FINISH_LABEL = { n: "Regular", f: "Foil", e: "Etched" };
const CONDITIONS = ["", "NM", "LP", "MP", "HP", "DMG"];

// Card search: exact start of name first, then start of a word, then anywhere.
function searchCards(q, limit = 60) {
  q = fold(q.trim());
  if (q.length < 2) return [];
  const a = [], b = [], c = [];
  for (let i = 0; i < D.nameKey.length; i++) {
    const k = D.nameKey[i];
    const at = k.indexOf(q);
    if (at < 0) continue;
    if (at === 0) a.push(i); else if (k[at - 1] === " " || k[at - 1] === "/") b.push(i); else c.push(i);
    if (a.length >= limit) break;
  }
  const byLen = (x, y) => D.cards[x].n.length - D.cards[y].n.length;
  return [...a.sort(byLen), ...b.sort(byLen), ...c].slice(0, limit);
}

// ---- Collection summaries --------------------------------------------------
// Totals per card across every printing, finish and place.
function summarize(filterPlace) {
  const byCard = new Map();
  for (const [key, e] of Store.entries()) {
    if (filterPlace && e.l !== filterPlace) continue;
    const pi = D.printingIndex.get(e.p);
    if (pi === undefined) continue;
    const ci = D.printings[pi][P.CARD];
    let s = byCard.get(ci);
    if (!s) byCard.set(ci, (s = { card: ci, total: 0, foil: 0, printings: new Set(), keys: [], t: 0 }));
    s.total += e.q;
    if (e.f !== "n") s.foil += e.q;
    s.printings.add(pi);
    s.keys.push(key);
    s.t = Math.max(s.t, e.t);
  }
  return byCard;
}

const TYPES = ["Creature", "Instant", "Sorcery", "Artifact", "Enchantment", "Planeswalker", "Land", "Battle"];
const mainType = (t) => TYPES.find((x) => t.split("—")[0].includes(x)) || "Other";
const COLOR_RANK = (c) => (c.length === 0 ? 6 : c.length > 1 ? 5 : "WUBRG".indexOf(c));

// ---- Small helpers ---------------------------------------------------------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
function manaHtml(cost) {
  if (!cost) return "";
  return cost.replace(/\{([^}]+)\}/g, (_, sym) => {
    const s = sym.replace("/", "");
    const cls = /^[WUBRGC]$/.test(s) ? "m-" + s : /^[WUBRG]{2}$|^[WUBRG]P$|^2[WUBRG]$/.test(s) ? "m-h" : "m-n";
    return `<i class="pip ${cls}">${esc(sym.replace("/", ""))}</i>`;
  }).replace(" // ", '<span class="muted"> // </span>');
}
let toastTimer = null;
function toast(msg, actionLabel, action) {
  const el = $("#toast");
  el.innerHTML = `<span>${esc(msg)}</span>` + (actionLabel ? ` <button class="link">${esc(actionLabel)}</button>` : "");
  el.hidden = false;
  if (actionLabel) el.querySelector("button").onclick = () => { el.hidden = true; action(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), actionLabel ? 8000 : 2500);
}
const prefs = {
  get(k, d) { try { return JSON.parse(localStorage.getItem("pref." + k)) ?? d; } catch { return d; } },
  set(k, v) { localStorage.setItem("pref." + k, JSON.stringify(v)); },
};
function placeOptions(selected, { includeAll = false, includeNew = false, exclude = null } = {}) {
  const pls = Store.places().filter(([id]) => !(exclude && exclude.has(id))).sort((a, b) => (a[0] === Store.UNSORTED ? -1 : b[0] === Store.UNSORTED ? 1 : a[1].name.localeCompare(b[1].name)));
  return (includeAll ? `<option value="">All places</option>` : "") +
    pls.map(([id, p]) => `<option value="${esc(id)}" ${id === selected ? "selected" : ""}>${esc(p.name)}</option>`).join("") +
    (includeNew ? `<option value="__new">+ New place…</option>` : "");
}
function askNewPlace(defaultName = "", defaultKind = "binder") {
  const name = prompt("Name for the new binder, deck or box:", defaultName);
  if (!name || !name.trim()) return null;
  return Store.addPlace(name.trim(), defaultKind);
}
// Wire a <select> of places so "+ New place…" creates one.
function bindPlaceSelect(sel, onPick) {
  sel.onchange = () => {
    if (sel.value === "__new") {
      const id = askNewPlace();
      sel.innerHTML = placeOptions(id || prefs.get("addPlace", Store.UNSORTED), { includeNew: true });
      if (id) onPick(id);
    } else onPick(sel.value);
  };
}

// ---- Views -----------------------------------------------------------------
const view = () => $("#view");
function setTitle(t, tab) {
  $("#title").textContent = t;
  document.title = t + " · MTG Collection";
  document.querySelectorAll("#tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
}

// Collection: one row per card with totals across printings.
function viewCollection() {
  setTitle("Collection", "collection");
  const st = prefs.get("coll", { q: "", sort: "name", colors: [], type: "", place: "", foil: false });
  view().innerHTML = `
    <div class="bar">
      <input id="cq" type="search" placeholder="Filter by name" value="${esc(st.q)}">
      <select id="csort">
        ${[["name", "Name"], ["qty", "Most copies"], ["color", "Color"], ["type", "Type"], ["cmc", "Mana value"], ["recent", "Recently changed"]]
          .map(([v, l]) => `<option value="${v}" ${st.sort === v ? "selected" : ""}>${l}</option>`).join("")}
      </select>
    </div>
    <div class="bar chips" id="ccolors">
      ${["W", "U", "B", "R", "G", "C", "M"].map((c) => `<button class="chip pipchip ${st.colors.includes(c) ? "on" : ""}" data-c="${c}"><i class="pip m-${c === "M" ? "h" : c}">${c}</i></button>`).join("")}
      <select id="ctype"><option value="">All types</option>${[...TYPES, "Other"].map((t) => `<option ${st.type === t ? "selected" : ""}>${t}</option>`).join("")}</select>
      <select id="cplace">${placeOptions(st.place, { includeAll: true })}</select>
      <label class="chk"><input type="checkbox" id="cfoil" ${st.foil ? "checked" : ""}> Foil</label>
    </div>
    <p id="cstats" class="muted pad-x"></p>
    <ul id="clist" class="rows"></ul>`;

  const render = () => {
    prefs.set("coll", st);
    const sums = [...summarize(st.place || null).values()];
    const q = fold(st.q.trim());
    let rows = sums.filter((s) => {
      const c = D.cards[s.card];
      if (q && !D.nameKey[s.card].includes(q)) return false;
      if (st.foil && !s.foil) return false;
      if (st.type && mainType(c.t) !== st.type) return false;
      if (st.colors.length) {
        const ok = st.colors.some((x) => (x === "C" ? c.c === "" : x === "M" ? c.c.length > 1 : c.c.includes(x)));
        if (!ok) return false;
      }
      return true;
    });
    const byName = (a, b) => D.cards[a.card].n.localeCompare(D.cards[b.card].n);
    const sorters = {
      name: byName,
      qty: (a, b) => b.total - a.total || byName(a, b),
      color: (a, b) => COLOR_RANK(D.cards[a.card].c) - COLOR_RANK(D.cards[b.card].c) || D.cards[a.card].c.localeCompare(D.cards[b.card].c) || byName(a, b),
      type: (a, b) => TYPES.indexOf(mainType(D.cards[a.card].t)) - TYPES.indexOf(mainType(D.cards[b.card].t)) || byName(a, b),
      cmc: (a, b) => D.cards[a.card].v - D.cards[b.card].v || byName(a, b),
      recent: (a, b) => b.t - a.t,
    };
    rows.sort(sorters[st.sort] || byName);
    const totalCopies = rows.reduce((n, s) => n + s.total, 0);
    $("#cstats").textContent = sums.length
      ? `${rows.length.toLocaleString()} cards, ${totalCopies.toLocaleString()} copies` + (rows.length !== sums.length ? ` (of ${sums.length.toLocaleString()} cards)` : "")
      : "";
    const list = $("#clist");
    if (!sums.length) {
      list.innerHTML = `<li class="empty">Nothing here yet. Add a precon from <a href="#/products">Products</a> or single cards from <a href="#/add">Add cards</a>.</li>`;
      return;
    }
    // Render in chunks so a huge collection stays quick.
    const LIMIT = 300;
    const shown = rows.slice(0, renderCount);
    list.innerHTML = shown.map((s) => {
      const c = D.cards[s.card];
      return `<li><a class="row" href="#/card/${s.card}">
        <span class="qty">${s.total}</span>
        <span class="main"><span class="name">${esc(c.n)}</span><span class="sub">${esc(c.t)}${s.printings.size > 1 ? ` · ${s.printings.size} printings` : ""}${s.foil ? ` · <span class="foil">${s.foil} foil</span>` : ""}</span></span>
        <span class="cost">${manaHtml(c.m)}</span></a></li>`;
    }).join("") + (rows.length > shown.length ? `<li class="more"><button id="cmore">Show ${Math.min(LIMIT, rows.length - shown.length)} more</button></li>` : "");
    const more = $("#cmore");
    if (more) more.onclick = () => { renderCount += LIMIT; render(); };
  };
  let renderCount = 300;
  $("#cq").oninput = (e) => { st.q = e.target.value; renderCount = 300; render(); };
  $("#csort").onchange = (e) => { st.sort = e.target.value; render(); };
  $("#ctype").onchange = (e) => { st.type = e.target.value; render(); };
  $("#cplace").onchange = (e) => { st.place = e.target.value; render(); };
  $("#cfoil").onchange = (e) => { st.foil = e.target.checked; render(); };
  $("#ccolors").querySelectorAll(".pipchip").forEach((b) => (b.onclick = () => {
    const c = b.dataset.c;
    st.colors = st.colors.includes(c) ? st.colors.filter((x) => x !== c) : [...st.colors, c];
    b.classList.toggle("on");
    render();
  }));
  render();
  return render;
}

// Add cards: search, then add from the card page or with the quick + button.
function viewAdd() {
  setTitle("Add cards", "add");
  const place = prefs.get("addPlace", Store.UNSORTED);
  view().innerHTML = `
    <div class="bar">
      <input id="aq" type="search" placeholder="Card name" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(prefs.get("addQ", ""))}">
    </div>
    <div class="bar">
      <label class="grow">Adding to <select id="aplace">${placeOptions(place, { includeNew: true })}</select></label>
      <label class="chk"><input type="checkbox" id="afoil" ${prefs.get("addFoil", false) ? "checked" : ""}> Foil</label>
    </div>
    <p class="muted pad-x small">Tap + to add the newest printing, or tap a card to pick the exact printing.</p>
    <ul id="alist" class="rows"></ul>`;
  bindPlaceSelect($("#aplace"), (id) => prefs.set("addPlace", id));
  $("#afoil").onchange = (e) => prefs.set("addFoil", e.target.checked);
  const render = () => {
    const q = $("#aq").value;
    prefs.set("addQ", q);
    const owned = summarize();
    const res = searchCards(q);
    $("#alist").innerHTML = q.trim().length < 2 ? "" : res.length ? res.map((ci) => {
      const c = D.cards[ci];
      const have = owned.get(ci);
      return `<li class="row">
        <a class="main" href="#/card/${ci}"><span class="name">${esc(c.n)}</span><span class="sub">${esc(c.t)}${have ? ` · <b>own ${have.total}</b>` : ""}</span></a>
        <span class="cost">${manaHtml(c.m)}</span>
        <button class="plus" data-ci="${ci}" aria-label="Add one">+</button></li>`;
    }).join("") : `<li class="empty">No cards match.</li>`;
    $("#alist").querySelectorAll(".plus").forEach((b) => (b.onclick = () => quickAdd(+b.dataset.ci, render)));
  };
  $("#aq").oninput = render;
  render();
  $("#aq").focus();
  return render;
}

// Pick the printing for a quick add: newest regular paper printing that has the
// wanted finish, preferring normal set releases over promos.
function defaultPrinting(ci, foil) {
  const list = D.printingsOfCard[ci];
  const want = foil ? "f" : "n";
  const ok = (pi) => D.printings[pi][P.FIN].includes(want) && D.printings[pi][P.LANG] === "en";
  return list.find((pi) => ok(pi) && !D.printings[pi][P.PROMO]) ?? list.find(ok) ?? list[0];
}
function quickAdd(ci, rerender) {
  const foil = prefs.get("addFoil", false);
  const pi = defaultPrinting(ci, foil);
  const pr = D.printings[pi];
  const f = foil ? (pr[P.FIN].includes("f") ? "f" : pr[P.FIN].includes("e") ? "e" : "n") : (pr[P.FIN].includes("n") ? "n" : pr[P.FIN][0]);
  const place = prefs.get("addPlace", Store.UNSORTED);
  const undo = Store.addMany([{ p: pr[P.ID], f, l: place, n: 1 }]);
  toast(`Added ${D.cards[ci].n} (${pr[P.SET].toUpperCase()}${f !== "n" ? ", " + FINISH_LABEL[f].toLowerCase() : ""})`, "Undo", () => { Store.addMany(undo); rerender && rerender(); });
  rerender && rerender();
}

// One card: what you own (by printing and place) and every printing to add.
function viewCard(ci) {
  const c = D.cards[ci];
  if (!c) { location.hash = "#/collection"; return; }
  setTitle(c.n, "");
  const render = () => {
    const place = prefs.get("addPlace", Store.UNSORTED);
    const mine = Store.entries().filter(([, e]) => { const pi = D.printingIndex.get(e.p); return pi !== undefined && D.printings[pi][P.CARD] === ci; });
    const total = mine.reduce((n, [, e]) => n + e.q, 0);
    const heroId = mine.length ? mine[0][1].p : D.printings[defaultPrinting(ci, false)][P.ID];
    const showAll = view().dataset.all === "1";
    const prList = D.printingsOfCard[ci].filter((pi) => showAll || D.printings[pi][P.LANG] === "en");
    mine.sort((a, b) => (D.printings[D.printingIndex.get(b[1].p)][P.DATE] || "").localeCompare(D.printings[D.printingIndex.get(a[1].p)][P.DATE] || "") || a[1].l.localeCompare(b[1].l));
    view().innerHTML = `
      <div class="card-head">
        <img class="card-img" src="${cardImage(heroId, "normal")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <div>
          <p class="cost big">${manaHtml(c.m)}</p>
          <p>${esc(c.t)}</p>
          <p class="owned">You own <b>${total}</b>${total ? ` across ${new Set(mine.map(([, e]) => e.p)).size} printing(s)` : ""}</p>
          ${(() => { const wl = wishOfCard(ci); return wl
            ? `<p><button class="link" id="cwish" data-id="${esc(wl[0])}">★ On your wish list${wl[1].max != null ? ` (target ${money(wl[1].max)})` : ""}</button></p>`
            : `<p><button class="link" id="cwish">☆ Add to wish list</button></p>`; })()}
        </div>
      </div>
      ${mine.length ? `<h2>Your copies</h2><ul class="rows">${mine.map(([key, e]) => {
        const pr = D.printings[D.printingIndex.get(e.p)];
        const pl = Store.state.places[e.l] || { name: "?" };
        return `<li class="row">
          <span class="main"><span class="name">${esc(setName(pr[P.SET]))} #${esc(pr[P.NUM])}</span>
          <span class="sub wrap">${FINISH_LABEL[e.f]}${e.f !== "n" ? " ✨" : ""} · ${esc(pl.name)}
            · <select class="cond" data-key="${esc(key)}" aria-label="Condition">${CONDITIONS.map((x) => `<option value="${x}" ${x === e.c ? "selected" : ""}>${x || "Condition"}</option>`).join("")}</select></span></span>
          <span class="stepper"><button data-key="${esc(key)}" data-d="-1">−</button><b>${e.q}</b><button data-key="${esc(key)}" data-d="1">+</button></span>
          <button class="link" data-move="${esc(key)}">Move</button></li>`;
      }).join("")}</ul>` : ""}
      <h2>Add a printing</h2>
      <div class="bar"><label class="grow">to <select id="cplace">${placeOptions(place, { includeNew: true })}</select></label></div>
      <ul class="rows">${prList.map((pi) => {
        const pr = D.printings[pi];
        return `<li class="row">
          <img class="thumb" src="${cardImage(pr[P.ID])}" alt="" loading="lazy">
          <span class="main"><span class="name">${esc(setName(pr[P.SET]))}</span>
          <span class="sub">${pr[P.SET].toUpperCase()} #${esc(pr[P.NUM])} · ${esc((pr[P.DATE] || "").slice(0, 4))}${pr[P.PROMO] ? " · promo" : ""}${pr[P.LANG] !== "en" ? " · " + esc(pr[P.LANG]) : ""}</span></span>
          <span class="fin">${[...pr[P.FIN]].map((f) => `<button class="add-fin ${f}" data-pi="${pi}" data-f="${f}">+ ${FINISH_LABEL[f]}</button>`).join("")}</span></li>`;
      }).join("")}</ul>
      ${showAll ? "" : `<p class="pad-x"><button class="link" id="allp">Show non-English printings</button></p>`}`;
    view().querySelectorAll(".stepper button").forEach((b) => (b.onclick = () => {
      const e = Store.state.entries[b.dataset.key];
      Store.setQty(b.dataset.key, e.q + +b.dataset.d);
      render();
    }));
    view().querySelectorAll("[data-move]").forEach((b) => (b.onclick = () => moveDialog([b.dataset.move], render)));
    view().querySelectorAll("select.cond").forEach((s) => (s.onchange = () => {
      const e = Store.state.entries[s.dataset.key];
      Store.move(s.dataset.key, e.q, e.l, s.value);
      render();
    }));
    view().querySelectorAll(".add-fin").forEach((b) => (b.onclick = () => {
      const pr = D.printings[+b.dataset.pi];
      Store.addMany([{ p: pr[P.ID], f: b.dataset.f, l: prefs.get("addPlace", Store.UNSORTED), n: 1 }]);
      toast(`Added ${pr[P.SET].toUpperCase()} ${FINISH_LABEL[b.dataset.f].toLowerCase()}`);
      render();
    }));
    bindPlaceSelect($("#cplace"), (id) => { prefs.set("addPlace", id); render(); });
    $("#cwish").onclick = (ev) => {
      const id = ev.target.dataset.id || addWish(ci);
      if (!ev.target.dataset.id) toast(`Added ${c.n} to your wish list`);
      wishDialog(id, render);
    };
    const allp = $("#allp");
    if (allp) allp.onclick = () => { view().dataset.all = "1"; render(); };
  };
  view().dataset.all = "0";
  render();
  return render;
}

// Products: precons, Secret Lair drops and other sealed decks.
const PRODUCT_GROUPS = [
  ["commander", "Commander", (t) => /commander/i.test(t)],
  ["sld", "Secret Lair", (t) => /secret lair/i.test(t)],
  ["other", "Other decks", (t) => !/commander|secret lair|mtgo|arena|shandalar|historic brawl/i.test(t)],
  ["all", "All", () => true],
];
function viewProducts() {
  setTitle("Products", "products");
  const st = prefs.get("prod", { q: "", group: "commander" });
  view().innerHTML = `
    <div class="bar"><input id="pq" type="search" placeholder="Product, set or card name" value="${esc(st.q)}"></div>
    <div class="bar chips">${PRODUCT_GROUPS.map(([k, l]) => `<button class="chip ${st.group === k ? "on" : ""}" data-g="${k}">${l}</button>`).join("")}</div>
    <div class="bar"><select id="pyear"></select><span id="pcount" class="muted small"></span></div>
    <ul id="plist" class="rows"></ul>`;
  const added = prefs.get("productsAdded", {});
  let limit = 150;
  const render = () => {
    prefs.set("prod", st);
    const test = PRODUCT_GROUPS.find((g) => g[0] === st.group)[2];
    const q = fold(st.q.trim());
    const res = D.products.filter((p) => {
      if (!test(p.type)) return false;
      if (!q) return true;
      if (fold(p.name).includes(q) || fold(setName(p.set)).includes(q) || p.set === q) return true;
      return q.length >= 4 && p.cards.some((l) => D.nameKey[D.printings[l[0]][P.CARD]].includes(q));
    });
    // Year picker, so older drops are one tap away.
    const years = [...new Set(res.map((p) => (p.date || "").slice(0, 4)))].filter(Boolean).sort().reverse();
    if (st.year && !years.includes(st.year)) st.year = "";
    $("#pyear").innerHTML = `<option value="">All years</option>` + years.map((y) => `<option ${y === st.year ? "selected" : ""}>${y}</option>`).join("");
    const shown = st.year ? res.filter((p) => (p.date || "").startsWith(st.year)) : res;
    $("#pcount").textContent = `${shown.length} product${shown.length === 1 ? "" : "s"}`;
    let lastYear = null;
    $("#plist").innerHTML = shown.slice(0, limit).map((p) => {
      const y = (p.date || "").slice(0, 4) || "Undated";
      const head = y !== lastYear ? `<li class="yearhead">${y}</li>` : "";
      lastYear = y;
      return head + `<li><a class="row" href="#/product/${encodeURIComponent(p.id)}">
      <span class="main"><span class="name">${esc(p.name)}</span>
      <span class="sub">${esc(p.type)} · ${esc(setName(p.set))} · ${esc(p.date || "")} · ${p.cards.reduce((n, l) => n + l[1], 0)} cards${added[p.id] ? ` · <b>added ×${added[p.id]}</b>` : ""}</span></span></a></li>`;
    }).join("") + (shown.length > limit ? `<li class="more"><button id="pmore">Show ${Math.min(150, shown.length - limit)} more (${shown.length - limit} left)</button></li>` : "") ||
      `<li class="empty">No products match.</li>`;
    const more = $("#pmore");
    if (more) more.onclick = () => { limit += 150; render(); };
  };
  $("#pyear").onchange = (e) => { st.year = e.target.value; limit = 150; render(); };
  $("#pq").oninput = (e) => { st.q = e.target.value; limit = 150; render(); };
  view().querySelectorAll(".chip").forEach((b) => (b.onclick = () => {
    st.group = b.dataset.g;
    limit = 150;
    view().querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === b));
    render();
  }));
  render();
}

function productLines(p, place) {
  return p.cards.filter((l) => l[3] !== "t").map(([pi, count, foil]) => {
    const pr = D.printings[pi];
    const fin = pr[P.FIN];
    const f = foil ? (fin.includes("f") ? "f" : fin.includes("e") ? "e" : "n") : (fin.includes("n") ? "n" : fin[0] || "n");
    return { p: pr[P.ID], f, l: place, n: count, pi };
  });
}

function viewProduct(id) {
  const p = D.productById.get(id);
  if (!p) { location.hash = "#/products"; return; }
  setTitle(p.name, "products");
  const isDeck = /commander|deck|kit/i.test(p.type) && !/secret lair/i.test(p.type);
  const existing = Store.places().find(([, pl]) => pl.name === p.name);
  const defaultPlace = existing ? existing[0] : isDeck ? "__newdeck" : prefs.get("addPlace", Store.UNSORTED);
  const lines = productLines(p, null);
  const boards = { c: "Commander", m: "Main deck", s: "Sideboard / extras", t: "Tokens" };
  const groups = {};
  p.cards.forEach((l, i) => (groups[l[3]] = groups[l[3]] || []).push([l, i]));
  const total = lines.reduce((n, l) => n + l.n, 0);
  view().innerHTML = `
    <p class="pad-x muted">${esc(p.type)} · ${esc(setName(p.set))} · ${esc(p.date || "")}</p>
    <div class="panel">
      <label>Put the ${total} cards in
        <select id="pplace">
          ${isDeck || !existing ? `<option value="__newdeck" ${defaultPlace === "__newdeck" ? "selected" : ""}>New deck: ${esc(p.name)}</option>` : ""}
          ${placeOptions(defaultPlace, { includeNew: true })}
        </select></label>
      <button id="padd" class="primary">Add to collection</button>
    </div>
    ${Object.entries(boards).filter(([k]) => groups[k]).map(([k, label]) => `
      <h2>${label}${k === "t" ? ` <span class="muted small">(not added)</span>` : ""}</h2>
      <ul class="rows tight">${groups[k].map(([l]) => {
        const pr = D.printings[l[0]];
        const c = D.cards[pr[P.CARD]];
        return `<li><a class="row" href="#/card/${pr[P.CARD]}"><span class="qty">${l[1]}</span>
          <span class="main"><span class="name">${esc(c.n)}${l[2] ? ' <span class="foil">✨</span>' : ""}</span><span class="sub">${pr[P.SET].toUpperCase()} #${esc(pr[P.NUM])}</span></span>
          <span class="cost">${manaHtml(c.m)}</span></a></li>`;
      }).join("")}</ul>`).join("")}`;
  const sel = $("#pplace");
  if (viewProduct.pick) { sel.value = viewProduct.pick; viewProduct.pick = null; }
  sel.onchange = () => {
    if (sel.value === "__new") {
      viewProduct.pick = askNewPlace(p.name, isDeck ? "deck" : "binder");
      viewProduct(id);
    }
  };
  $("#padd").onclick = () => {
    let place = sel.value;
    if (place === "__newdeck") {
      place = Store.addPlace(p.name, "deck");
      const cmd = p.cards.find((l) => l[3] === "c");
      if (cmd) Store.updatePlace(place, { cmd: D.cards[D.printings[cmd[0]][P.CARD]].n });
    }
    const undo = Store.addMany(productLines(p, place));
    const added = prefs.get("productsAdded", {});
    added[p.id] = (added[p.id] || 0) + 1;
    prefs.set("productsAdded", added);
    const plName = Store.state.places[place].name;
    toast(`Added ${total} cards to ${plName}`, "Undo", () => {
      Store.addMany(undo);
      const a = prefs.get("productsAdded", {});
      a[p.id] = Math.max(0, (a[p.id] || 1) - 1);
      prefs.set("productsAdded", a);
      toast("Undone");
    });
    viewProduct(id);
  };
}

// Places: binders, decks and boxes.
function viewPlaces() {
  setTitle("Places", "locations");
  const counts = {};
  for (const [, e] of Store.entries()) counts[e.l] = (counts[e.l] || 0) + e.q;
  const pls = Store.places().sort((a, b) => (a[0] === Store.UNSORTED ? -1 : b[0] === Store.UNSORTED ? 1 : a[1].kind.localeCompare(b[1].kind) || a[1].name.localeCompare(b[1].name)));
  const KIND = { deck: "Deck", binder: "Binder", box: "Box" };
  view().innerHTML = `
    <div class="bar"><button id="newdeck" class="primary">New deck</button><button id="newplace">New binder or box</button></div>
    <ul class="rows">${pls.map(([id, pl]) => `<li class="row">
      <a class="main" href="#/place/${encodeURIComponent(id)}"><span class="name">${esc(pl.name)}</span><span class="sub">${KIND[pl.kind] || pl.kind} · ${counts[id] || 0} cards</span></a>
      ${id === Store.UNSORTED ? "" : `<button class="link" data-rename="${esc(id)}">Rename</button>${counts[id] ? "" : `<button class="link danger" data-del="${esc(id)}">Delete</button>`}`}</li>`).join("")}</ul>
    <p class="pad-x muted small">Open a place to see its cards and move them somewhere else.</p>`;
  $("#newdeck").onclick = () => {
    const name = prompt("Deck name:");
    if (!name || !name.trim()) return;
    location.hash = "#/place/" + encodeURIComponent(Store.addPlace(name.trim(), "deck"));
  };
  $("#newplace").onclick = () => {
    const name = prompt("Name:");
    if (!name || !name.trim()) return;
    const kind = (prompt("Type: binder or box?", "binder") || "binder").trim().toLowerCase();
    Store.addPlace(name.trim(), KIND[kind] ? kind : "binder");
    viewPlaces();
  };
  view().querySelectorAll("[data-rename]").forEach((b) => (b.onclick = () => {
    const pl = Store.state.places[b.dataset.rename];
    const name = prompt("New name:", pl.name);
    if (name && name.trim()) { Store.updatePlace(b.dataset.rename, { name: name.trim() }); viewPlaces(); }
  }));
  view().querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => {
    if (confirm("Delete this empty place?")) { Store.updatePlace(b.dataset.del, { deleted: true }); viewPlaces(); }
  }));
}

// ---- Moving cards ----------------------------------------------------------
// keys: entry keys to move. With one key you choose how many; with several,
// every copy of each moves.
function moveDialog(keys, after) {
  const es = keys.map((k) => [k, Store.state.entries[k]]).filter(([, e]) => e && e.q > 0);
  if (!es.length) return;
  const from = new Set(es.map(([, e]) => e.l));
  const single = es.length === 1 ? es[0][1] : null;
  const total = es.reduce((n, [, e]) => n + e.q, 0);
  const dlg = document.createElement("dialog");
  dlg.className = "sheet";
  const lastTo = prefs.get("moveTo", Store.UNSORTED);
  const label = single ? esc(D.cards[D.printings[D.printingIndex.get(single.p)][P.CARD]].n) : `${es.length} cards (${total} copies)`;
  dlg.innerHTML = `<form method="dialog">
    <h2>Move ${label}</h2>
    ${single && single.q > 1 ? `<label>How many <span class="stepper"><button type="button" data-d="-1">−</button><b id="mvn">${single.q}</b><button type="button" data-d="1">+</button></span> of ${single.q}</label>` : ""}
    <label>To <select id="mvto">${placeOptions(lastTo, { includeNew: true, exclude: from.size === 1 ? from : null })}</select></label>
    <div class="bar end"><button value="cancel">Cancel</button><button value="ok" class="primary" id="mvok">Move</button></div>
  </form>`;
  document.body.appendChild(dlg);
  let n = single ? single.q : 0;
  dlg.querySelectorAll("[data-d]").forEach((b) => (b.onclick = () => {
    n = Math.max(1, Math.min(single.q, n + +b.dataset.d));
    dlg.querySelector("#mvn").textContent = n;
  }));
  const sel = dlg.querySelector("#mvto");
  sel.onchange = () => {
    if (sel.value !== "__new") return;
    const id = askNewPlace();
    sel.innerHTML = placeOptions(id || lastTo, { includeNew: true, exclude: from.size === 1 ? from : null });
  };
  dlg.addEventListener("close", () => {
    const to = sel.value;
    dlg.remove();
    if (dlg.returnValue !== "ok" || !to || to === "__new") return;
    prefs.set("moveTo", to);
    const undo = Store.moveMany(es.map(([k, e]) => [k, single ? n : e.q, to]));
    const moved = single ? n : total;
    toast(`Moved ${moved} to ${Store.state.places[to].name}`, "Undo", () => { Store.moveMany(undo); after && after(); });
    after && after();
  });
  dlg.showModal();
}

// One place: its cards, with select-and-move.
function viewPlace(id) {
  const pl = Store.state.places[id];
  if (!pl || pl.deleted) { location.hash = "#/locations"; return; }
  setTitle(pl.name, "locations");
  const selected = new Set();
  let q = "";
  view().innerHTML = `
    <div class="bar"><input id="plq" type="search" placeholder="Filter by name"></div>
    <div class="bar">
      <button id="plall">Select all</button>
      <button id="plmove" class="primary" disabled>Move selected</button>
      <a class="link-btn" href="#/collection" id="plcoll">Sort &amp; filter in Collection</a>
    </div>
    <p id="plstats" class="muted pad-x small"></p>
    <ul id="pllist" class="rows"></ul>`;
  const visible = () => Store.entries()
    .filter(([, e]) => e.l === id)
    .map(([k, e]) => ({ k, e, pr: D.printings[D.printingIndex.get(e.p)] }))
    .filter((x) => x.pr && (!q || D.nameKey[x.pr[P.CARD]].includes(q)))
    .sort((a, b) => D.cards[a.pr[P.CARD]].n.localeCompare(D.cards[b.pr[P.CARD]].n));
  const render = () => {
    const rows = visible();
    for (const k of [...selected]) if (!Store.state.entries[k] || Store.state.entries[k].q === 0 || Store.state.entries[k].l !== id) selected.delete(k);
    $("#plstats").textContent = `${rows.reduce((n, x) => n + x.e.q, 0)} copies` + (selected.size ? ` · ${selected.size} selected` : "");
    $("#plmove").disabled = !selected.size;
    $("#plmove").textContent = selected.size ? `Move ${selected.size} selected` : "Move selected";
    $("#pllist").innerHTML = rows.map(({ k, e, pr }) => {
      const c = D.cards[pr[P.CARD]];
      return `<li class="row">
        <input type="checkbox" class="sel" data-key="${esc(k)}" ${selected.has(k) ? "checked" : ""} aria-label="Select">
        <span class="qty">${e.q}</span>
        <a class="main" href="#/card/${pr[P.CARD]}"><span class="name">${esc(c.n)}${e.f !== "n" ? ' <span class="foil">✨</span>' : ""}</span>
          <span class="sub">${pr[P.SET].toUpperCase()} #${esc(pr[P.NUM])}${e.c ? " · " + esc(e.c) : ""}</span></a>
        <button class="link" data-move="${esc(k)}">Move</button></li>`;
    }).join("") || `<li class="empty">Nothing here.</li>`;
    view().querySelectorAll(".sel").forEach((cb) => (cb.onchange = () => {
      cb.checked ? selected.add(cb.dataset.key) : selected.delete(cb.dataset.key);
      render();
    }));
    view().querySelectorAll("[data-move]").forEach((b) => (b.onclick = () => moveDialog([b.dataset.move], render)));
  };
  $("#plq").oninput = (e) => { q = fold(e.target.value.trim()); render(); };
  $("#plall").onclick = () => {
    const rows = visible();
    const all = rows.every((x) => selected.has(x.k));
    rows.forEach((x) => (all ? selected.delete(x.k) : selected.add(x.k)));
    $("#plall").textContent = all ? "Select all" : "Select none";
    render();
  };
  $("#plmove").onclick = () => moveDialog([...selected], () => { selected.clear(); render(); });
  $("#plcoll").onclick = () => prefs.set("coll", { ...prefs.get("coll", {}), place: id });
  render();
  return render;
}

// ---- Set checklists --------------------------------------------------------
const SET_GROUPS = [
  ["main", "Main sets", (t) => ["expansion", "core", "draft_innovation"].includes(t)],
  ["commander", "Commander", (t) => t === "commander"],
  ["masters", "Masters & remasters", (t) => ["masters", "eternal", "masterpiece", "from_the_vault", "spellbook", "premium_deck", "arsenal"].includes(t)],
  ["sld", "Secret Lair & promos", (t) => ["box", "promo"].includes(t)],
  ["all", "All", () => true],
];
// copies owned per printing (all places), split by finish
function ownedByPrinting() {
  const m = new Map();
  for (const [, e] of Store.entries()) {
    let o = m.get(e.p);
    if (!o) m.set(e.p, (o = { n: 0, f: 0, e: 0 }));
    o[e.f] += e.q;
  }
  return m;
}

function viewSets() {
  setTitle("Set checklists", "sets");
  const st = prefs.get("sets", { q: "", group: "main" });
  view().innerHTML = `
    <div class="bar"><input id="sq" type="search" placeholder="Set name or code" value="${esc(st.q)}"></div>
    <div class="bar chips">${SET_GROUPS.map(([k, l]) => `<button class="chip ${st.group === k ? "on" : ""}" data-g="${k}">${l}</button>`).join("")}</div>
    <ul id="slist" class="rows"></ul>`;
  const owned = ownedByPrinting();
  const render = () => {
    prefs.set("sets", st);
    const test = SET_GROUPS.find((g) => g[0] === st.group)[2];
    const q = fold(st.q.trim());
    const res = D.sets.filter((s) => (q ? fold(s.name).includes(q) || s.code === q : test(s.type)));
    $("#slist").innerHTML = res.slice(0, 300).map((s) => {
      const list = D.printingsOfSet.get(s.code) || [];
      const have = list.filter((pi) => owned.has(D.printings[pi][P.ID])).length;
      const pct = list.length ? Math.round((100 * have) / list.length) : 0;
      return `<li><a class="row" href="#/set/${encodeURIComponent(s.code)}">
        ${s.icon ? `<img class="seticon" src="${esc(s.icon)}" alt="" loading="lazy">` : `<span class="seticon"></span>`}
        <span class="main"><span class="name">${esc(s.name)}</span>
        <span class="sub">${s.code.toUpperCase()} · ${esc((s.date || "").slice(0, 4))}${have ? ` · <b>${have}/${list.length}</b>` : ` · ${list.length} cards`}</span>
        ${have ? `<span class="progress"><i style="width:${pct}%"></i></span>` : ""}</span></a></li>`;
    }).join("") || `<li class="empty">No sets match.</li>`;
  };
  $("#sq").oninput = (e) => { st.q = e.target.value; render(); };
  view().querySelectorAll(".chip").forEach((b) => (b.onclick = () => {
    st.group = b.dataset.g;
    view().querySelectorAll(".chip").forEach((x) => x.classList.toggle("on", x === b));
    render();
  }));
  render();
}

function viewSet(code) {
  const set = D.setByCode.get(code);
  if (!set) { location.hash = "#/sets"; return; }
  setTitle(set.name, "sets");
  const st = prefs.get("setView", { show: "all", rarity: "" });
  view().innerHTML = `
    <div class="bar">
      <label class="grow">Count into <select id="splace">${placeOptions(prefs.get("addPlace", Store.UNSORTED), { includeNew: true })}</select></label>
    </div>
    <div class="bar chips">
      ${[["all", "All"], ["missing", "Missing"], ["owned", "Owned"]].map(([k, l]) => `<button class="chip show ${st.show === k ? "on" : ""}" data-s="${k}">${l}</button>`).join("")}
      <select id="srar"><option value="">Any rarity</option>${[["c", "Common"], ["u", "Uncommon"], ["r", "Rare"], ["m", "Mythic"]].map(([k, l]) => `<option value="${k}" ${st.rarity === k ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div>
    <div class="pad-x"><p id="sstats" class="small"></p><span class="progress big"><i id="sbar"></i></span></div>
    <ul id="setlist" class="rows checklist"></ul>`;
  bindPlaceSelect($("#splace"), (id) => prefs.set("addPlace", id));
  const all = D.printingsOfSet.get(code) || [];
  const render = () => {
    prefs.set("setView", st);
    const owned = ownedByPrinting();
    const have = all.filter((pi) => owned.has(D.printings[pi][P.ID])).length;
    $("#sstats").innerHTML = `<b>${have}</b> of ${all.length} cards (${all.length ? Math.round((100 * have) / all.length) : 0}%) · ${all.reduce((n, pi) => { const o = owned.get(D.printings[pi][P.ID]); return n + (o ? o.n + o.f + o.e : 0); }, 0)} copies`;
    $("#sbar").style.width = (all.length ? (100 * have) / all.length : 0) + "%";
    const rows = all.filter((pi) => {
      const pr = D.printings[pi];
      const o = owned.get(pr[P.ID]);
      if (st.show === "missing" && o) return false;
      if (st.show === "owned" && !o) return false;
      if (st.rarity && pr[P.RARITY] !== st.rarity) return false;
      return true;
    });
    $("#setlist").innerHTML = rows.map((pi) => {
      const pr = D.printings[pi];
      const c = D.cards[pr[P.CARD]];
      const o = owned.get(pr[P.ID]) || { n: 0, f: 0, e: 0 };
      const steppers = [...pr[P.FIN]].map((f) => `<span class="mini ${f}" title="${FINISH_LABEL[f]}">
        <button data-pi="${pi}" data-f="${f}" data-d="-1" ${o[f] ? "" : "disabled"}>−</button><b class="${o[f] ? "" : "zero"}">${o[f]}</b><button data-pi="${pi}" data-f="${f}" data-d="1">+</button>
        <small>${f === "n" ? "" : f === "f" ? "foil" : "etched"}</small></span>`).join("");
      return `<li class="row ${o.n + o.f + o.e ? "have" : ""}">
        <span class="num">${esc(pr[P.NUM])}</span>
        <a class="main" href="#/card/${pr[P.CARD]}"><span class="name">${esc(c.n)}</span><span class="sub"><i class="rar r-${pr[P.RARITY]}"></i>${esc(c.t)}</span></a>
        <span class="steppers">${steppers}</span></li>`;
    }).join("") || `<li class="empty">Nothing to show.</li>`;
    $("#setlist").querySelectorAll("button[data-pi]").forEach((b) => (b.onclick = () => {
      const pr = D.printings[+b.dataset.pi];
      const place = prefs.get("addPlace", Store.UNSORTED);
      if (+b.dataset.d > 0) Store.addMany([{ p: pr[P.ID], f: b.dataset.f, l: place, n: 1 }]);
      else Store.removeCopies(pr[P.ID], b.dataset.f, 1, place);
      render();
    }));
  };
  view().querySelectorAll(".chip.show").forEach((b) => (b.onclick = () => {
    st.show = b.dataset.s;
    view().querySelectorAll(".chip.show").forEach((x) => x.classList.toggle("on", x === b));
    render();
  }));
  $("#srar").onchange = (e) => { st.rarity = e.target.value; render(); };
  render();
  return render;
}

function viewSettings() {
  setTitle("Settings", "settings");
  const cfg = Store.Sync.cfg();
  const s = Store.Sync.status();
  const last = localStorage.getItem("sync.last");
  view().innerHTML = `
    <div class="panel">
      <h2>Sync</h2>
      <p class="small">Your collection syncs to <b>collection.json</b> in a private GitHub repo, so your phone and computer share it and Claude can read it. Changes made offline sync when you reconnect.</p>
      <label>Repo <input id="srepo" value="${esc(cfg.repo)}" autocapitalize="off" spellcheck="false"></label>
      <label>Access token <input id="stoken" type="password" value="${esc(cfg.token)}" placeholder="github_pat_…" autocapitalize="off" spellcheck="false"></label>
      <p class="small muted">Make one at <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub → Fine-grained tokens</a>: choose <b>Only select repositories → mtg-collection-data</b>, then under Repository permissions set <b>Contents</b> to <b>Read and write</b>. Set the expiration as long as you like. The token stays on this device.</p>
      <div class="bar"><button id="ssave" class="primary">Save and sync now</button></div>
      <p class="small">Status: <b>${esc(s.message)}</b>${last ? ` · last synced ${new Date(last).toLocaleString()}` : ""}</p>
    </div>
    <div class="panel">
      <h2>Card data</h2>
      <p class="small">${D.meta.counts.cards.toLocaleString()} cards, ${D.meta.counts.printings.toLocaleString()} printings, ${D.meta.counts.products.toLocaleString()} products. Updated ${new Date(D.meta.built).toLocaleDateString()}; refreshes weekly.</p>
    </div>
    <div class="panel">
      <h2>Export</h2>
      <div class="bar"><button id="scsv">Download CSV</button></div>
    </div>`;
  $("#ssave").onclick = () => {
    localStorage.setItem("sync.repo", $("#srepo").value.trim());
    localStorage.setItem("sync.token", $("#stoken").value.trim());
    Store.Sync.run().then(viewSettings);
    viewSettings();
  };
  $("#scsv").onclick = exportCsv;
}

function exportCsv() {
  const rows = [["Name", "Set", "Set name", "Number", "Finish", "Condition", "Place", "Quantity", "Scryfall ID"]];
  for (const [, e] of Store.entries()) {
    const pi = D.printingIndex.get(e.p);
    const pr = pi === undefined ? null : D.printings[pi];
    rows.push([pr ? D.cards[pr[P.CARD]].n : "?", pr ? pr[P.SET] : "", pr ? setName(pr[P.SET]) : "", pr ? pr[P.NUM] : "", FINISH_LABEL[e.f], e.c, (Store.state.places[e.l] || {}).name || "", e.q, e.p]);
  }
  const csv = rows.map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "mtg-collection.csv";
  a.click();
}

// ---- Router ----------------------------------------------------------------
let rerender = null;
function route() {
  const [, name, arg, sub] = location.hash.split("/");
  window.scrollTo(0, 0);
  rerender = null;
  switch (name) {
    case "add": rerender = viewAdd(); break;
    case "products": viewProducts(); break;
    case "product": viewProduct(decodeURIComponent(arg || "")); break;
    case "card": rerender = viewCard(+arg); break;
    case "locations": viewPlaces(); break;
    case "place": {
      const pid = decodeURIComponent(arg || "");
      const pl = Store.state.places[pid];
      rerender = pl && pl.kind === "deck" && sub !== "list" ? viewDeck(pid) : viewPlace(pid);
      break;
    }
    case "sets": viewSets(); break;
    case "set": rerender = viewSet(decodeURIComponent(arg || "")); break;
    case "settings": viewSettings(); break;
    case "wish": rerender = viewWish(); break;
    default: rerender = viewCollection();
  }
}

function renderSyncBadge() {
  const s = Store.Sync.status();
  const b = $("#sync-badge");
  const label = { off: "Not syncing", offline: "Offline", busy: "Syncing", ok: "Synced", error: "Sync problem" }[s.state] || "";
  b.textContent = (Store.dirty && s.state !== "busy" && s.state !== "off" ? "● " : "") + label;
  b.className = "badge " + s.state;
  b.title = s.message;
  b.onclick = () => (location.hash = "#/settings");
}

async function main() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  try {
    await Promise.all([Store.load(), loadData()]);
  } catch (err) {
    view().innerHTML = `<p class="pad">Couldn't load card data. If this is your first visit, connect to the internet once so it can download.</p><p class="pad muted small">${esc(err.message || err)}</p>`;
    return;
  }
  Store.onChange(renderSyncBadge);
  // Show changes that arrived from another device.
  window.addEventListener("collection-synced", () => rerender && rerender());
  window.addEventListener("hashchange", route);
  route();
  renderSyncBadge();
  Store.Sync.run();
  // Pull changes from other devices when the app comes back to the front.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") Store.Sync.schedule(300);
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
}
main();
