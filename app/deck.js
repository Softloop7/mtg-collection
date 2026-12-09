// Deck editing. A deck is a place (kind "deck"). Its physical cards are the
// collection entries in that place. Cards you want in the deck but don't have
// free are kept on the place as `w` ({card name: count}), shown as missing.
// `cmd` is the commander's card name.
"use strict";

let nameToCard = null;
function cardByName(name) {
  if (!nameToCard) {
    nameToCard = new Map();
    D.cards.forEach((c, i) => {
      const full = fold(c.n);
      if (!nameToCard.has(full)) nameToCard.set(full, i);
      const front = fold(c.n.split(" // ")[0]);
      if (!nameToCard.has(front)) nameToCard.set(front, i);
    });
  }
  return nameToCard.get(fold(name.trim()));
}

const cardOfEntry = (e) => {
  const pi = D.printingIndex.get(e.p);
  return pi === undefined ? -1 : D.printings[pi][P.CARD];
};

// Copies of a card outside this deck: loose ones (binders, boxes) first.
function freeCopies(ci, deckId) {
  return Store.entries()
    .filter(([, e]) => e.l !== deckId && cardOfEntry(e) === ci)
    .map(([k, e]) => ({ k, e, place: Store.state.places[e.l] || {} }))
    .sort((a, b) => ((a.place.kind === "deck") - (b.place.kind === "deck")) || (a.e.f === "n" ? -1 : 1) - (b.e.f === "n" ? -1 : 1) || b.e.q - a.e.q);
}

function deckWants(deck) { return { ...(deck.w || {}) }; }
function setWants(deckId, w) {
  for (const k of Object.keys(w)) if (w[k] <= 0) delete w[k];
  Store.updatePlace(deckId, { w });
}

// Put n copies of a card in the deck: pull loose copies first, optionally from
// other decks, and record the rest as missing. Returns {pulled, missing}.
function addToDeck(deckId, ci, n = 1, { fromDecks = false } = {}) {
  let pulled = 0;
  const moves = [];
  for (const x of freeCopies(ci, deckId)) {
    if (pulled >= n) break;
    if (x.place.kind === "deck" && !fromDecks) break;
    const k = Math.min(n - pulled, x.e.q);
    moves.push([x.k, k, deckId]);
    pulled += k;
  }
  if (moves.length) Store.moveMany(moves);
  const name = D.cards[ci].n;
  const w = deckWants(Store.state.places[deckId]);
  const missing = n - pulled;
  // A pulled copy fills a missing slot first.
  const filled = Math.min(w[name] || 0, pulled);
  w[name] = (w[name] || 0) - filled + missing;
  if (filled || missing) setWants(deckId, w);
  return { pulled, missing };
}

// Take one copy of a card out: a missing slot goes first, else a physical copy
// moves to `returnTo`.
function removeFromDeck(deckId, ci, returnTo) {
  const name = D.cards[ci].n;
  const w = deckWants(Store.state.places[deckId]);
  if (w[name] > 0) { w[name]--; setWants(deckId, w); return "missing"; }
  const mine = Store.entries().filter(([, e]) => e.l === deckId && cardOfEntry(e) === ci).sort((a, b) => a[1].q - b[1].q);
  if (!mine.length) return null;
  Store.moveMany([[mine[0][0], 1, returnTo]]);
  return "moved";
}

// Deck contents: one row per card with physical and missing counts.
function deckRows(deckId) {
  const deck = Store.state.places[deckId];
  const rows = new Map();
  const row = (ci) => rows.get(ci) || rows.set(ci, { ci, have: 0, missing: 0, foil: 0 }).get(ci);
  for (const [, e] of Store.entries()) {
    if (e.l !== deckId) continue;
    const ci = cardOfEntry(e);
    if (ci < 0) continue;
    const r = row(ci);
    r.have += e.q;
    if (e.f !== "n") r.foil += e.q;
  }
  for (const [name, n] of Object.entries(deck.w || {})) {
    const ci = cardByName(name);
    if (ci !== undefined && n > 0) row(ci).missing += n;
  }
  return [...rows.values()];
}

const DECK_GROUPS = ["Commander", "Creature", "Planeswalker", "Battle", "Instant", "Sorcery", "Artifact", "Enchantment", "Land", "Other"];
function deckGroup(ci, deck) {
  if (deck.cmd && D.cards[ci].n === deck.cmd) return "Commander";
  const t = D.cards[ci].t.split("—")[0];
  // Lands last-checked so artifact lands count as lands, creatures first so
  // artifact creatures count as creatures.
  if (t.includes("Creature")) return "Creature";
  if (t.includes("Land")) return "Land";
  return DECK_GROUPS.find((g) => t.includes(g)) || "Other";
}
const isCommanderable = (c) => /Legendary/.test(c.t) && /Creature|Planeswalker/.test(c.t) || /can be your commander/i.test(c.t);

// Parse pasted decklists: "1 Sol Ring", "1x Sol Ring (C21) 263 *F*", "Sol Ring".
function parseDecklist(text) {
  const out = [];
  let section = "";
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/\/\/.*$/, "").trim();
    if (!line) continue;
    const head = line.replace(/:$/, "").toLowerCase();
    if (["commander", "commanders", "deck", "main", "mainboard", "sideboard", "maybeboard", "companion", "about", "tokens"].includes(head)) { section = head; continue; }
    if (section === "maybeboard" || section === "tokens" || section === "about") continue;
    const m = line.match(/^(\d+)\s*x?\s+(.+)$/i);
    let n = 1, name = line;
    if (m) { n = +m[1]; name = m[2]; }
    name = name.replace(/\s*\*[A-Z]+\*\s*/g, " ").replace(/\s+\([A-Za-z0-9]{2,6}\)\s*[\w★-]*\s*$/, "").replace(/\s+\[[^\]]*\]\s*$/, "").replace(/\s+#\S+$/, "").trim();
    out.push({ n, name, commander: section.startsWith("commander") });
  }
  return out;
}

function viewDeck(id) {
  const deck0 = Store.state.places[id];
  if (!deck0 || deck0.deleted) { location.hash = "#/locations"; return; }
  setTitle(deck0.name, "locations");
  let q = "";
  view().innerHTML = `
    <div id="dhead"></div>
    <div class="bar">
      <input id="dq" type="search" placeholder="Add a card to this deck" autocomplete="off" autocapitalize="off" spellcheck="false">
    </div>
    <ul id="dsearch" class="rows"></ul>
    <div class="bar small">
      <label class="grow">Removed cards go to <select id="dret">${placeOptions(prefs.get("returnTo", Store.UNSORTED), { includeNew: true, exclude: new Set([id]) })}</select></label>
    </div>
    <div id="dbody"></div>
    <div class="bar">
      <button id="dimport">Paste a decklist</button>
      <button id="dexport">Copy decklist</button>
      <a class="link-btn" href="#/place/${encodeURIComponent(id)}/list">Select &amp; move copies</a>
    </div>`;
  bindPlaceSelect($("#dret"), (pid) => prefs.set("returnTo", pid));

  const render = () => {
    const deck = Store.state.places[id];
    if (!deck || deck.deleted) return;
    const rows = deckRows(id);
    const total = rows.reduce((n, r) => n + r.have + r.missing, 0);
    const missing = rows.reduce((n, r) => n + r.missing, 0);
    const legends = rows.filter((r) => isCommanderable(D.cards[r.ci]) || D.cards[r.ci].n === deck.cmd);
    // Header: commander, counts, colors and curve.
    const nonland = rows.filter((r) => !D.cards[r.ci].t.split("—")[0].includes("Land"));
    const curve = [0, 0, 0, 0, 0, 0, 0, 0];
    nonland.forEach((r) => (curve[Math.min(7, Math.floor(D.cards[r.ci].v))] += r.have + r.missing));
    const maxC = Math.max(1, ...curve);
    const pips = { W: 0, U: 0, B: 0, R: 0, G: 0 };
    rows.forEach((r) => { for (const m of (D.cards[r.ci].m || "").matchAll(/\{([^}]+)\}/g)) for (const ch of m[1]) if (ch in pips) pips[ch] += r.have + r.missing; });
    const ci = new Set();
    rows.forEach((r) => [...D.cards[r.ci].ci].forEach((c) => ci.add(c)));
    const cmdCard = deck.cmd ? cardByName(deck.cmd) : undefined;
    const avg = nonland.length ? (nonland.reduce((n, r) => n + D.cards[r.ci].v * (r.have + r.missing), 0) / nonland.reduce((n, r) => n + r.have + r.missing, 0)).toFixed(2) : "–";
    $("#dhead").innerHTML = `
      <div class="deck-head">
        ${cmdCard !== undefined ? `<img class="cmd-img" src="${cardImage(D.printings[defaultPrinting(cmdCard, false)][P.ID], "art_crop")}" alt="" onerror="this.remove()">` : ""}
        <div class="deck-stats">
          <p><b class="big-n">${total}</b> cards${missing ? ` · <span class="miss">${missing} missing</span>` : ""}</p>
          <p class="small">Commander:
            <select id="dcmd"><option value="">None</option>${legends.map((r) => `<option ${D.cards[r.ci].n === deck.cmd ? "selected" : ""}>${esc(D.cards[r.ci].n)}</option>`).join("")}</select></p>
          <p class="small">Colors ${[...ci].sort((a, b) => "WUBRG".indexOf(a) - "WUBRG".indexOf(b)).map((c) => `<i class="pip m-${c}">${c}</i>`).join("") || "colorless"}
            · pips ${Object.entries(pips).filter(([, n]) => n).map(([c, n]) => `<i class="pip m-${c}">${c}</i>${n}`).join(" ")}</p>
        </div>
      </div>
      <div class="curve" title="Mana curve (nonland cards)">${curve.map((n, i) => `<div><span style="height:${(100 * n) / maxC}%"></span><b>${n || ""}</b><small>${i === 7 ? "7+" : i}</small></div>`).join("")}</div>
      <p class="small muted pad-x">Average mana value ${avg} · ${DECK_GROUPS.map((g) => [g, rows.filter((r) => deckGroup(r.ci, deck) === g).reduce((n, r) => n + r.have + r.missing, 0)]).filter(([, n]) => n).map(([g, n]) => `${g} ${n}`).join(" · ")}</p>`;
    $("#dcmd").onchange = (e) => { Store.updatePlace(id, { cmd: e.target.value }); render(); };

    // Body: grouped card list.
    const byName = (a, b) => D.cards[a.ci].n.localeCompare(D.cards[b.ci].n);
    $("#dbody").innerHTML = DECK_GROUPS.map((g) => {
      const list = rows.filter((r) => deckGroup(r.ci, deck) === g).sort(byName);
      if (!list.length) return "";
      return `<h2>${g} <span class="muted">${list.reduce((n, r) => n + r.have + r.missing, 0)}</span></h2><ul class="rows tight">${list.map((r) => {
        const c = D.cards[r.ci];
        let note = "";
        if (r.missing) {
          const free = freeCopies(r.ci, id);
          const loose = free.filter((x) => x.place.kind !== "deck").reduce((n, x) => n + x.e.q, 0);
          const inDecks = [...new Set(free.filter((x) => x.place.kind === "deck").map((x) => x.place.name))];
          note = `<span class="miss">${r.missing} missing</span>` +
            (loose ? ` · <button class="link" data-pull="${r.ci}">pull ${Math.min(loose, r.missing)} from binders</button>` : "") +
            (inDecks.length ? ` · in ${esc(inDecks.slice(0, 2).join(", "))}${inDecks.length > 2 ? "…" : ""} <button class="link" data-steal="${r.ci}">take it</button>` : "");
        }
        return `<li class="row">
          <span class="qty">${r.have + r.missing}</span>
          <a class="main" href="#/card/${r.ci}"><span class="name ${r.have ? "" : "missing-name"}">${esc(c.n)}${r.foil ? ' <span class="foil">✨</span>' : ""}</span>
            ${note ? `<span class="sub wrap">${note}</span>` : `<span class="sub">${esc(c.t)}</span>`}</a>
          <span class="cost">${manaHtml(c.m)}</span>
          <span class="stepper sm"><button data-rm="${r.ci}" aria-label="Remove one">−</button><button data-add="${r.ci}" aria-label="Add one">+</button></span></li>`;
      }).join("")}</ul>`;
    }).join("") || `<p class="pad muted">This deck is empty. Search above to add cards, or paste a decklist.</p>`;

    const act = (sel, fn) => $("#dbody").querySelectorAll(sel).forEach((b) => (b.onclick = (ev) => { ev.preventDefault(); fn(+Object.values(b.dataset)[0]); render(); }));
    act("[data-add]", (c) => report(addToDeck(id, c, 1), c));
    act("[data-rm]", (c) => {
      const r = removeFromDeck(id, c, prefs.get("returnTo", Store.UNSORTED));
      if (r === "moved") toast(`Moved ${D.cards[c].n} to ${Store.state.places[prefs.get("returnTo", Store.UNSORTED)].name}`);
    });
    act("[data-pull]", (c) => { const r = deckRows(id).find((x) => x.ci === c); addToDeck(id, c, r.missing); });
    act("[data-steal]", (c) => { addToDeck(id, c, 1, { fromDecks: true }); });
  };

  function report(res, c) {
    const name = D.cards[c].n;
    if (res.pulled && !res.missing) toast(`Pulled ${name} from your collection`);
    else if (res.missing) toast(`${name} added as missing`);
  }

  // Search to add.
  const renderSearch = () => {
    const res = q.trim().length < 2 ? [] : searchCards(q, 12);
    const owned = res.length ? summarize() : null;
    $("#dsearch").innerHTML = res.map((c) => {
      const free = freeCopies(c, id);
      const loose = free.filter((x) => x.place.kind !== "deck").reduce((n, x) => n + x.e.q, 0);
      const total = owned.get(c) ? owned.get(c).total : 0;
      return `<li class="row">
        <span class="main"><span class="name">${esc(D.cards[c].n)}</span>
        <span class="sub">${total ? `own ${total}${loose ? `, ${loose} free` : ", all in decks"}` : "not owned"}</span></span>
        <span class="cost">${manaHtml(D.cards[c].m)}</span>
        <button class="plus" data-dadd="${c}" aria-label="Add">+</button></li>`;
    }).join("");
    $("#dsearch").querySelectorAll("[data-dadd]").forEach((b) => (b.onclick = () => {
      const c = +b.dataset.dadd;
      report(addToDeck(id, c, 1), c);
      render();
      renderSearch();
    }));
  };
  $("#dq").oninput = (e) => { q = e.target.value; renderSearch(); };

  $("#dimport").onclick = () => importDialog(id, () => { render(); renderSearch(); });
  $("#dexport").onclick = async () => {
    const deck = Store.state.places[id];
    const rows = deckRows(id).sort((a, b) => D.cards[a.ci].n.localeCompare(D.cards[b.ci].n));
    const cmd = rows.filter((r) => deckGroup(r.ci, deck) === "Commander");
    const rest = rows.filter((r) => deckGroup(r.ci, deck) !== "Commander");
    const line = (r) => `${r.have + r.missing} ${D.cards[r.ci].n}`;
    const text = (cmd.length ? "Commander\n" + cmd.map(line).join("\n") + "\n\nDeck\n" : "") + rest.map(line).join("\n") + "\n";
    try { await navigator.clipboard.writeText(text); toast("Decklist copied"); }
    catch { prompt("Copy the decklist:", text); }
  };
  render();
  return () => { render(); renderSearch(); };
}

function importDialog(deckId, after) {
  const dlg = document.createElement("dialog");
  dlg.className = "sheet";
  dlg.innerHTML = `<form method="dialog">
    <h2>Paste a decklist</h2>
    <p class="small muted">One card per line, like "1 Sol Ring". Exports from Moxfield, Archidekt, EDHREC and MTG Arena work. Cards you own loose get pulled in; the rest are marked missing.</p>
    <textarea id="imtext" rows="10" placeholder="1 Sol Ring&#10;1 Arcane Signet&#10;..."></textarea>
    <label class="chk"><input type="checkbox" id="immatch" ${deckRows(deckId).length ? "checked" : ""}> Make the deck match this list (extra cards go to your "removed cards" place)</label>
    <label class="chk"><input type="checkbox" id="imdecks"> Also take cards from other decks</label>
    <p id="imprev" class="small"></p>
    <div class="bar end"><button value="cancel">Cancel</button><button value="ok" class="primary">Add to deck</button></div>
  </form>`;
  document.body.appendChild(dlg);
  const ta = dlg.querySelector("#imtext");
  ta.oninput = () => {
    const lines = parseDecklist(ta.value);
    const unknown = lines.filter((l) => cardByName(l.name) === undefined);
    dlg.querySelector("#imprev").innerHTML = lines.length
      ? `${lines.reduce((n, l) => n + l.n, 0)} cards found` + (unknown.length ? ` · <span class="miss">not recognized: ${esc(unknown.slice(0, 5).map((l) => l.name).join(", "))}${unknown.length > 5 ? "…" : ""}</span>` : "")
      : "";
  };
  dlg.addEventListener("close", () => {
    const text = ta.value;
    const fromDecks = dlg.querySelector("#imdecks").checked;
    const match = dlg.querySelector("#immatch").checked;
    dlg.remove();
    if (dlg.returnValue !== "ok") return;
    let pulled = 0, missing = 0, unknown = 0, removed = 0, cmd = null;
    const want = new Map();
    for (const l of parseDecklist(text)) {
      const ci = cardByName(l.name);
      if (ci === undefined) { unknown += l.n; continue; }
      want.set(ci, (want.get(ci) || 0) + l.n);
      if (l.commander && !cmd) cmd = D.cards[ci].n;
    }
    const current = new Map(deckRows(deckId).map((r) => [r.ci, r.have + r.missing]));
    const returnTo = prefs.get("returnTo", Store.UNSORTED);
    if (match) {
      for (const [ci, have] of current) {
        for (let i = (want.get(ci) || 0); i < have; i++) { removeFromDeck(deckId, ci, returnTo); removed++; }
      }
    }
    for (const [ci, n] of want) {
      const add = match ? n - (current.get(ci) || 0) : n;
      if (add <= 0) continue;
      const r = addToDeck(deckId, ci, add, { fromDecks });
      pulled += r.pulled; missing += r.missing;
    }
    if (cmd) Store.updatePlace(deckId, { cmd });
    toast(`Pulled ${pulled} from your collection, ${missing} missing` + (removed ? `, took out ${removed}` : "") + (unknown ? `, ${unknown} not recognized` : ""));
    after && after();
  });
  dlg.showModal();
  ta.focus();
}
