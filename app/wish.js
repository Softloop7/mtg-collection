// Wish list: cards you want, with target prices. Prices come from prices.json,
// which a daily GitHub Action in the data repo writes (TCGplayer market prices
// via Scryfall); the same Action opens a GitHub issue when something is a deal.
// Cards missing from decks (deck `w`) are listed here too and priced the same way.
"use strict";

const PRIORITY = { 1: "Must have", 2: "Want", 3: "Someday" };
const money = (v) => (v == null ? "" : "$" + v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const priceOf = (key) => (Store.prices && Store.prices.items && Store.prices.items[key]) || null;

// Copies owned of a card (any printing, finish and place).
function ownedOfName(name) {
  const ci = cardByName(name);
  if (ci === undefined) return 0;
  const s = summarize().get(ci);
  return s ? s.total : 0;
}

function wishLabel(w) {
  const parts = [];
  if (w.p) {
    const pi = D.printingIndex.get(w.p);
    if (pi !== undefined) parts.push(`${D.printings[pi][P.SET].toUpperCase()} #${D.printings[pi][P.NUM]}`);
  } else parts.push("Any printing");
  if (w.f && w.f !== "any") parts.push(FINISH_LABEL[w.f].toLowerCase());
  return parts.join(", ");
}

// Cards missing from decks that aren't already on the wish list: name -> {n, decks}.
function deckNeeds() {
  const wished = new Set(Store.wishes().map(([, w]) => w.n.toLowerCase()));
  const out = new Map();
  for (const [id, pl] of Store.places()) {
    if (pl.kind !== "deck") continue;
    for (const [name, n] of Object.entries(pl.w || {})) {
      if (n <= 0 || wished.has(name.toLowerCase())) continue;
      const x = out.get(name) || { n: 0, decks: [] };
      x.n += n;
      x.decks.push([id, pl.name]);
      out.set(name, x);
    }
  }
  return out;
}

function addWish(ci, fields = {}) {
  const name = D.cards[ci].n;
  return Store.setWish(null, { n: name, f: "any", q: 1, pr: 2, max: null, ...fields });
}
const wishOfCard = (ci) => Store.wishes().find(([, w]) => w.n === D.cards[ci].n);

function priceHtml(pr, w) {
  const target = w && w.max != null ? `<small>target ${money(w.max)}</small>` : "";
  if (!pr || pr.usd == null) return `<span class="price muted">${Store.prices && pr ? "no price" : ""}${target}</span>`;
  const deal = pr.deal ? " deal" : "";
  return `<span class="price${deal}">${pr.deal ? "🔥 " : ""}${money(pr.usd)}${target}</span>`;
}

function viewWish() {
  setTitle("Wish list", "wish");
  const st = prefs.get("wish", { sort: "priority" });
  view().innerHTML = `
    <div class="bar"><input id="wq" type="search" placeholder="Add a card to your wish list" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
    <ul id="wsearch" class="rows"></ul>
    <div class="bar">
      <label class="grow">Sort <select id="wsort">
        ${[["priority", "Priority"], ["group", "Group"], ["deal", "Deals first"], ["price", "Price, high to low"], ["name", "Name"]].map(([v, l]) => `<option value="${v}" ${st.sort === v ? "selected" : ""}>${l}</option>`).join("")}
      </select></label>
      <button id="wcopy">Copy list</button>
    </div>
    <p id="wstats" class="muted pad-x small"></p>
    <div id="wbody"></div>`;

  const renderSearch = () => {
    const q = $("#wq").value;
    const res = searchCards(q, 20);
    $("#wsearch").innerHTML = q.trim().length < 2 ? "" : res.length ? res.map((ci) => {
      const c = D.cards[ci];
      const on = wishOfCard(ci);
      return `<li class="row">
        <a class="main" href="#/card/${ci}"><span class="name">${esc(c.n)}</span><span class="sub">${esc(c.t)}</span></a>
        <span class="cost">${manaHtml(c.m)}</span>
        ${on ? `<span class="muted small">on list</span>` : `<button class="plus" data-ci="${ci}" aria-label="Add to wish list">+</button>`}</li>`;
    }).join("") : `<li class="empty">No cards match.</li>`;
    $("#wsearch").querySelectorAll(".plus").forEach((b) => (b.onclick = () => {
      const id = addWish(+b.dataset.ci);
      $("#wq").value = "";
      renderSearch(); render();
      toast(`Added ${D.cards[+b.dataset.ci].n} to your wish list`, "Edit", () => wishDialog(id, render));
    }));
  };

  const render = () => {
    const sort = $("#wsort").value;
    prefs.set("wish", { sort });
    const rows = Store.wishes().map(([id, w]) => ({ id, w, pr: priceOf(id), own: ownedOfName(w.n) }));
    const cmp = {
      priority: (a, b) => (a.w.pr || 2) - (b.w.pr || 2) || a.w.n.localeCompare(b.w.n),
      group: (a, b) => !a.w.g - !b.w.g || (a.w.g || "").localeCompare(b.w.g || "") || (a.w.pr || 2) - (b.w.pr || 2) || a.w.n.localeCompare(b.w.n),
      deal: (a, b) => !!(b.pr && b.pr.deal) - !!(a.pr && a.pr.deal) || (a.w.pr || 2) - (b.w.pr || 2) || a.w.n.localeCompare(b.w.n),
      price: (a, b) => ((b.pr && b.pr.usd) || 0) - ((a.pr && a.pr.usd) || 0) || a.w.n.localeCompare(b.w.n),
      name: (a, b) => a.w.n.localeCompare(b.w.n),
    }[sort];
    rows.sort(cmp);
    const headOf = sort === "priority" ? (r) => PRIORITY[r.w.pr || 2] : sort === "group" ? (r) => r.w.g || "No group" : null;

    const total = rows.reduce((n, r) => n + (r.pr && r.pr.usd != null ? r.pr.usd * Math.max(0, (r.w.q || 1) - r.own) : 0), 0);
    const deals = rows.filter((r) => r.pr && r.pr.deal).length;
    const upd = Store.prices && Store.prices.updated;
    $("#wstats").innerHTML = rows.length
      ? `${rows.length} card${rows.length === 1 ? "" : "s"}${total ? ` · about ${money(total)} for what you still need` : ""}${deals ? ` · <b>${deals} deal${deals === 1 ? "" : "s"}</b>` : ""}` +
        (upd ? ` · prices from ${new Date(upd + "T12:00").toLocaleDateString()}` : " · prices appear after the daily price check runs")
      : "";

    let html = "", head = null;
    for (const r of rows) {
      const h = headOf && headOf(r);
      if (h !== head) { html += `${head !== null ? "</ul>" : ""}<h2>${esc(h)}</h2><ul class="rows">`; head = h; }
      else if (head === null) { html += `<ul class="rows">`; head = ""; }
      const got = r.own >= (r.w.q || 1);
      const sub = [wishLabel(r.w), r.w.q > 1 ? `want ${r.w.q}` : "", r.own ? `own ${r.own}` : "", sort !== "group" && r.w.g ? r.w.g : "", r.w.note || ""].filter(Boolean);
      html += `<li class="row wish${got ? " got" : ""}" data-id="${esc(r.id)}">
        <span class="main"><span class="name">${esc(r.w.n)}${got ? ` <span class="ok">✓ got it</span>` : ""}</span>
          <span class="sub">${esc(sub.join(" · "))}</span>
          ${r.pr && r.pr.deal ? `<span class="sub deal">${esc(r.pr.deal)}</span>` : ""}</span>
        ${priceHtml(r.pr, r.w)}</li>`;
    }
    if (head !== null) html += "</ul>";
    if (!rows.length) html = `<p class="pad muted">Your wish list is empty. Search above, or use “Add to wish list” on any card page.</p>`;

    const needs = deckNeeds();
    if (needs.size) {
      html += `<h2>Missing from your decks</h2><ul class="rows">` + [...needs].sort((a, b) => a[0].localeCompare(b[0])).map(([name, x]) => {
        const pr = priceOf("deck:" + name);
        const ci = cardByName(name);
        return `<li class="row">
          <a class="main" ${ci !== undefined ? `href="#/card/${ci}"` : ""}><span class="name">${esc(name)}</span>
            <span class="sub">${x.n > 1 ? `need ${x.n} · ` : ""}for ${x.decks.map(([, n]) => esc(n)).join(", ")}</span>
            ${pr && pr.deal ? `<span class="sub deal">${esc(pr.deal)}</span>` : ""}</a>
          ${priceHtml(pr)}</li>`;
      }).join("") + `</ul>`;
    }
    $("#wbody").innerHTML = html;
    $("#wbody").querySelectorAll(".row.wish").forEach((li) => (li.onclick = () => wishDialog(li.dataset.id, render)));
  };

  $("#wq").oninput = renderSearch;
  $("#wsort").onchange = render;
  $("#wcopy").onclick = async () => {
    // "1 Card Name" lines, as TCGplayer Mass Entry and most deck sites accept.
    const lines = Store.wishes().map(([, w]) => [Math.max(0, (w.q || 1) - ownedOfName(w.n)), w.n]).filter(([n]) => n > 0)
      .concat([...deckNeeds()].map(([name, x]) => [x.n, name]))
      .sort((a, b) => a[1].localeCompare(b[1])).map(([n, name]) => `${n} ${name}`);
    try { await navigator.clipboard.writeText(lines.join("\n")); toast(`Copied ${lines.length} cards. Paste into TCGplayer Mass Entry.`); }
    catch { prompt("Copy this list:", lines.join("\n")); }
  };
  renderSearch();
  render();
  return () => { renderSearch(); render(); };
}

// Edit one wish list item.
function wishDialog(id, after) {
  const w = Store.state.wish[id];
  if (!w || w.del) return;
  const ci = cardByName(w.n);
  const pr = priceOf(id);
  const printings = ci === undefined ? [] : D.printingsOfCard[ci].filter((pi) => D.printings[pi][P.LANG] === "en" || D.printings[pi][P.ID] === w.p);
  const groups = [...new Set(Store.wishes().map(([, x]) => x.g).filter(Boolean).concat(Store.places().filter(([, p]) => p.kind === "deck").map(([, p]) => p.name)))].sort();
  const dlg = document.createElement("dialog");
  dlg.className = "sheet wishdlg";
  dlg.innerHTML = `<form method="dialog">
    <h2>${esc(w.n)}</h2>
    ${pr && pr.usd != null ? `<p class="small">Now <b>${money(pr.usd)}</b> (${esc((pr.set || "").toUpperCase())} #${esc(pr.num)}${pr.f !== "n" ? ", " + FINISH_LABEL[pr.f].toLowerCase() : ""})
      ${pr.typ != null ? ` · usual ${money(pr.typ)}` : ""}${pr.low != null ? ` · lowest seen ${money(pr.low)}` : ""}
      ${pr.buy ? ` · <a href="${esc(pr.buy)}" target="_blank" rel="noopener">TCGplayer</a>` : ""}</p>
      ${pr.deal ? `<p class="small deal">🔥 ${esc(pr.deal)}</p>` : ""}` : `<p class="small muted">No price yet. Prices update once a day.</p>`}
    <label>Printing <select id="wp"><option value="">Any printing (cheapest)</option>${printings.map((pi) => {
      const x = D.printings[pi];
      return `<option value="${x[P.ID]}" ${x[P.ID] === w.p ? "selected" : ""}>${esc(setName(x[P.SET]))} #${esc(x[P.NUM])} (${esc((x[P.DATE] || "").slice(0, 4))})</option>`;
    }).join("")}</select></label>
    <label>Finish <select id="wf">${[["any", "Any"], ["n", "Regular"], ["f", "Foil"], ["e", "Etched"]].map(([v, l]) => `<option value="${v}" ${(w.f || "any") === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    <label>How many <input id="wqn" type="number" min="1" inputmode="numeric" value="${w.q || 1}"></label>
    <label>Target price $ <input id="wmax" type="number" min="0" step="0.01" inputmode="decimal" placeholder="optional" value="${w.max ?? ""}"></label>
    <label>Priority <select id="wpr">${[1, 2, 3].map((v) => `<option value="${v}" ${(w.pr || 2) === v ? "selected" : ""}>${PRIORITY[v]}</option>`).join("")}</select></label>
    <label>Group <input id="wg" list="wglist" placeholder="e.g. a deck name, Bling" value="${esc(w.g || "")}"></label>
    <datalist id="wglist">${groups.map((g) => `<option value="${esc(g)}">`).join("")}</datalist>
    <label>Note <input id="wnote" value="${esc(w.note || "")}"></label>
    <div class="bar end">
      <button value="remove" class="link danger">Remove</button>
      ${ci !== undefined ? `<button value="card" class="link">Card page</button>` : ""}
      <button value="cancel">Cancel</button>
      <button value="ok" class="primary" id="wok">Save</button>
    </div>
  </form>`;
  document.body.appendChild(dlg);
  const v = (sel) => dlg.querySelector(sel).value.trim();
  dlg.addEventListener("close", () => {
    const res = dlg.returnValue;
    const fields = {
      p: v("#wp") || null, f: v("#wf"), q: Math.max(1, parseInt(v("#wqn"), 10) || 1),
      max: v("#wmax") === "" ? null : Math.round(parseFloat(v("#wmax")) * 100) / 100,
      pr: +v("#wpr"), g: v("#wg"), note: v("#wnote"),
    };
    dlg.remove();
    if (res === "ok") {
      if (!fields.p) fields.p = undefined;  // any printing
      if (Number.isNaN(fields.max)) fields.max = null;
      Store.setWish(id, fields);
    } else if (res === "remove") {
      const before = Store.removeWish(id);
      toast(`Removed ${before.n}`, "Undo", () => { Store.setWish(id, before); after && after(); });
    } else if (res === "card") {
      location.hash = "#/card/" + ci;
      return;
    }
    after && after();
  });
  dlg.showModal();
}
