// Collection storage, merging and GitHub sync.
//
// The collection is a set of entries, one per (printing, finish, place,
// condition), each with a quantity and a last-changed time. Places (binders,
// decks, boxes) are kept the same way. Two copies of the collection (phone
// and computer) merge by keeping the newest version of each entry, so edits
// made offline on either device survive a sync. An entry set to 0 stays as a
// marker so the removal also syncs.
//
// The wish list is kept the same way (state.wish, one item per id, removals
// kept as {del: 1}) but syncs to its own file, wishlist.json, so app versions
// from before the wish list existed leave it alone. prices.json is written
// daily by a GitHub Action in the data repo and only read here.
"use strict";

const Store = (() => {
  const DB_NAME = "mtg-collection";
  const SYNC_FILE = "collection.json";
  const WISH_FILE = "wishlist.json";
  const PRICE_FILE = "prices.json";
  let db = null;

  function openDb() {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function kvGet(key) {
    db = db || await openDb();
    return new Promise((resolve, reject) => {
      const r = db.transaction("kv").objectStore("kv").get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  async function kvSet(key, value) {
    db = db || await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction("kv", "readwrite");
      t.objectStore("kv").put(value, key);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  const UNSORTED = "unsorted";
  function emptyState() {
    return {
      format: 1,
      entries: {},
      places: { [UNSORTED]: { name: "Unsorted", kind: "box", t: 0 } },
      wish: {},
    };
  }

  let state = emptyState();
  let prices = null;           // contents of prices.json, if synced
  let dirty = false;           // changed since last successful sync
  let rev = 0;                 // bumps on every local change
  const listeners = new Set();
  const now = () => Date.now();

  const entryKey = (p, f, place, cond) => `${p}|${f}|${place}|${cond || ""}`;

  async function load() {
    const saved = await kvGet("state");
    if (saved && saved.entries) state = saved;
    if (!state.places[UNSORTED]) state.places[UNSORTED] = { name: "Unsorted", kind: "box", t: 0 };
    if (!state.wish) state.wish = {};
    prices = (await kvGet("prices")) || null;
    dirty = !!(await kvGet("dirty"));
  }

  let saveTimer = null;
  function changed() {
    dirty = true;
    rev++;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { kvSet("state", state); kvSet("dirty", true); }, 150);
    listeners.forEach((fn) => fn());
    Sync.schedule();
  }

  // Add (or with a negative n, remove) copies. Returns the entry key.
  function add(p, f, place, n, cond = "") {
    const k = entryKey(p, f, place, cond);
    const e = state.entries[k] || { p, f, l: place, c: cond, q: 0, t: 0 };
    e.q = Math.max(0, e.q + n);
    e.t = now();
    state.entries[k] = e;
    return k;
  }

  // Apply many changes at once: [{p, f, l, c, n}]. Returns an undo list.
  function addMany(lines) {
    const undo = [];
    for (const x of lines) {
      add(x.p, x.f, x.l, x.n, x.c || "");
      undo.push({ ...x, n: -x.n });
    }
    changed();
    return undo;
  }

  function setQty(key, q) {
    const e = state.entries[key];
    if (!e) return;
    e.q = Math.max(0, q);
    e.t = now();
    changed();
  }

  // Move n copies of one entry to another place and/or condition.
  function move(key, n, toPlace, toCond) {
    const e = state.entries[key];
    if (!e || n <= 0) return;
    n = Math.min(n, e.q);
    add(e.p, e.f, e.l, -n, e.c);
    add(e.p, e.f, toPlace ?? e.l, n, toCond ?? e.c);
    changed();
  }

  // Move many entries at once: [[key, n, toPlace]]. Returns an undo list for moveMany.
  function moveMany(moves) {
    const undo = [];
    for (const [key, n0, toPlace] of moves) {
      const e = state.entries[key];
      if (!e || n0 <= 0 || toPlace === e.l) continue;
      const n = Math.min(n0, e.q);
      add(e.p, e.f, e.l, -n, e.c);
      const back = add(e.p, e.f, toPlace, n, e.c);
      undo.push([back, n, e.l]);
    }
    changed();
    return undo;
  }

  // Remove n copies of a printing+finish, from `prefer` place first, then
  // from whichever places hold the most.
  function removeCopies(p, f, n, prefer) {
    const holders = Object.entries(state.entries)
      .filter(([, e]) => e.p === p && e.f === f && e.q > 0)
      .sort((a, b) => (b[1].l === prefer) - (a[1].l === prefer) || b[1].q - a[1].q);
    for (const [, e] of holders) {
      if (n <= 0) break;
      const k = Math.min(n, e.q);
      add(e.p, e.f, e.l, -k, e.c);
      n -= k;
    }
    changed();
  }

  function addPlace(name, kind) {
    const id = "pl_" + now().toString(36) + Math.random().toString(36).slice(2, 6);
    state.places[id] = { name, kind, t: now() };
    changed();
    return id;
  }
  function updatePlace(id, fields) {
    const pl = state.places[id];
    if (!pl) return;
    Object.assign(pl, fields, { t: now() });
    changed();
  }

  // ---- Wish list ----
  // Item: {n: card name, p: scryfall id or absent for any printing, f: "any"|"n"|"f"|"e",
  //        q: copies wanted, max: target price in USD or null, pr: 1 must/2 want/3 someday,
  //        g: group label, note, t}
  function setWish(id, fields) {
    id = id || "w_" + now().toString(36) + Math.random().toString(36).slice(2, 6);
    const old = state.wish[id] && !state.wish[id].del ? state.wish[id] : { f: "any", q: 1, pr: 2 };
    const w = { ...old, ...fields, t: now() };
    delete w.del;
    for (const k of Object.keys(w)) if (w[k] === undefined || w[k] === "") delete w[k];
    state.wish[id] = w;
    changed();
    return id;
  }
  function removeWish(id) {
    const w = state.wish[id];
    if (!w) return null;
    const before = { ...w };
    state.wish[id] = { n: w.n, del: 1, t: now() };
    changed();
    return before;
  }
  const wishes = () => Object.entries(state.wish || {}).filter(([, w]) => !w.del);

  const entries = () => Object.entries(state.entries).filter(([, e]) => e.q > 0);
  const places = () => Object.entries(state.places).filter(([, p]) => !p.deleted);

  // Newest-wins merge of two collection states.
  function merge(a, b) {
    const out = emptyState();
    for (const src of [a, b]) {
      for (const [k, e] of Object.entries(src.entries || {})) {
        if (!out.entries[k] || e.t > out.entries[k].t) out.entries[k] = { ...e };
      }
      for (const [k, p] of Object.entries(src.places || {})) {
        if (!out.places[k] || p.t > out.places[k].t) out.places[k] = { ...p };
      }
      for (const [k, w] of Object.entries(src.wish || {})) {
        if (!out.wish[k] || w.t > out.wish[k].t) out.wish[k] = { ...w };
      }
    }
    return out;
  }

  // ---- GitHub sync -------------------------------------------------------
  const Sync = (() => {
    let timer = null;
    let running = false;
    let status = { state: "off", message: "Sync not set up" };

    const cfg = () => ({
      repo: localStorage.getItem("sync.repo") || "Softloop7/mtg-collection-data",
      token: localStorage.getItem("sync.token") || "",
    });
    const setStatus = (s, message) => { status = { state: s, message, at: new Date() }; listeners.forEach((fn) => fn()); };

    function b64encode(str) {
      const bytes = new TextEncoder().encode(str);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    }
    function b64decode(b64) {
      const bin = atob(b64.replace(/\s/g, ""));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }

    async function gh(path, opts = {}) {
      const { token } = cfg();
      const res = await fetch("https://api.github.com" + path, {
        ...opts,
        cache: "no-store",
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", ...(opts.headers || {}) },
      });
      return res;
    }

    // Turn a failed GitHub response into a message a person can act on.
    async function explain(res, doing) {
      let msg = "";
      try { msg = (await res.json()).message || ""; } catch {}
      const { repo } = cfg();
      if (res.status === 401) return new Error("GitHub rejected the token. It may be mistyped or expired; make a new one in Settings.");
      if (res.status === 403 && /rate limit/i.test(msg)) return new Error("GitHub rate limit reached; will retry shortly.");
      if (res.status === 403 || (res.status === 404 && !/empty/i.test(msg)))
        return new Error(`The token can't ${doing} ${repo}. Check it has access to that repo with Contents: Read and write.`);
      return new Error(`GitHub said ${res.status} ${msg} while trying to ${doing} ${repo}.`);
    }

    async function readRemote(file = SYNC_FILE) {
      const { repo } = cfg();
      const res = await gh(`/repos/${repo}/contents/${file}`);
      if (res.status === 404) {
        const body = await res.clone().json().catch(() => ({}));
        // A missing file (or an empty repo) just means nothing has synced yet.
        if (/not found|empty/i.test(body.message || "")) {
          const check = await gh(`/repos/${repo}`);
          if (check.ok) return { sha: null, state: null };
          throw await explain(check, "read");
        }
      }
      if (!res.ok) throw await explain(res, "read");
      const meta = await res.json();
      let text;
      if (meta.content) {
        text = b64decode(meta.content);
      } else {
        // Files over 1 MB come without content; fetch the blob instead.
        const blob = await gh(`/repos/${repo}/git/blobs/${meta.sha}`);
        if (!blob.ok) throw await explain(blob, "read");
        text = b64decode((await blob.json()).content);
      }
      return { sha: meta.sha, state: JSON.parse(text) };
    }

    // Writes one entry per line so changes show as small, readable diffs.
    function serialize(s) {
      const lines = ["{", `"format":${s.format},`, '"places":{'];
      const pl = Object.entries(s.places).sort();
      pl.forEach(([k, v], i) => lines.push(`${JSON.stringify(k)}:${JSON.stringify(v)}${i < pl.length - 1 ? "," : ""}`));
      lines.push("},", '"entries":{');
      const en = Object.entries(s.entries).sort();
      en.forEach(([k, v], i) => lines.push(`${JSON.stringify(k)}:${JSON.stringify(v)}${i < en.length - 1 ? "," : ""}`));
      lines.push("}", "}");
      return lines.join("\n") + "\n";
    }

    function serializeWish(s) {
      const lines = ["{", '"format":1,', '"items":{'];
      const items = Object.entries(s.wish || {}).sort();
      items.forEach(([k, v], i) => lines.push(`${JSON.stringify(k)}:${JSON.stringify(v)}${i < items.length - 1 ? "," : ""}`));
      lines.push("}", "}");
      return lines.join("\n") + "\n";
    }

    // Read, merge and (if anything differs) write one synced file. `pick`
    // turns the file's contents into a partial state for merge().
    async function syncFile(file, pick, serializeFn, message) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const remote = await readRemote(file);
        const startRev = rev;
        const remoteState = remote.state ? merge(emptyState(), pick(remote.state)) : null;
        const merged = merge(remoteState || emptyState(), state);
        const body = serializeFn(merged);
        if (body !== (remoteState ? serializeFn(remoteState) : null)) {
          const { repo } = cfg();
          const res = await gh(`/repos/${repo}/contents/${file}`, {
            method: "PUT",
            body: JSON.stringify({
              message: message + deviceName(),
              content: b64encode(body),
              ...(remote.sha ? { sha: remote.sha } : {}),
            }),
          });
          if (res.status === 409 || res.status === 422) {
            const err = await explain(res, "write to");
            if (/sha|match/i.test(err.message)) continue; // changed meanwhile; retry
            throw err;
          }
          if (!res.ok) throw await explain(res, "write to");
        }
        // Keep anything changed on this device while the sync ran.
        state = merge(merged, state);
        return { startRev, pulled: !!remote.state };
      }
      throw new Error("The collection kept changing during sync; will retry");
    }

    // Prices are optional: a missing file or a failure just keeps the old ones.
    async function readPrices() {
      try {
        const { repo } = cfg();
        const res = await gh(`/repos/${repo}/contents/${PRICE_FILE}`, { headers: { Accept: "application/vnd.github.raw+json" } });
        if (!res.ok) return;
        const doc = await res.json();
        if (!doc || !doc.items) return;
        prices = doc;
        await kvSet("prices", prices);
      } catch {}
    }

    async function run() {
      const { token } = cfg();
      if (!token) { setStatus("off", "Sync not set up"); return; }
      if (!/^[\w.-]+\/[\w.-]+$/.test(cfg().repo)) { setStatus("error", "Repo should look like Owner/name"); return; }
      if (!navigator.onLine) { setStatus("offline", "Offline: changes are saved on this device"); return; }
      if (running) { schedule(); return; }
      running = true;
      setStatus("busy", "Syncing…");
      try {
        const a = await syncFile(SYNC_FILE, (doc) => ({ places: doc.places, entries: doc.entries }), serialize, "Update collection from ");
        const b = await syncFile(WISH_FILE, (doc) => ({ wish: doc.items }), serializeWish, "Update wish list from ");
        await readPrices();
        await kvSet("state", state);
        if (Math.min(a.startRev, b.startRev) === rev) { dirty = false; await kvSet("dirty", false); }
        localStorage.setItem("sync.last", new Date().toISOString());
        setStatus("ok", "Synced");
        window.dispatchEvent(new Event("collection-synced"));
      } catch (err) {
        setStatus("error", err.message || String(err));
      } finally {
        running = false;
      }
    }

    function schedule(delay = 4000) {
      clearTimeout(timer);
      timer = setTimeout(run, delay);
    }

    function deviceName() {
      const ua = navigator.userAgent;
      if (/iPhone|iPad/.test(ua)) return "iPhone/iPad";
      if (/Android/.test(ua)) return "Android";
      if (/Mac/.test(ua)) return "Mac";
      if (/Windows/.test(ua)) return "Windows";
      return "a device";
    }

    window.addEventListener("online", () => schedule(500));
    return { run, schedule, cfg, status: () => status, setStatus };
  })();

  return {
    load, addMany, setWish, removeWish, wishes, get prices() { return prices; }, setQty, move, moveMany, removeCopies, addPlace, updatePlace, entries, places, merge,
    get state() { return state; }, get dirty() { return dirty; },
    onChange: (fn) => listeners.add(fn), changed, UNSORTED, Sync, kvGet, kvSet, entryKey,
  };
})();
