// Collection storage, merging and GitHub sync.
//
// The collection is a set of entries, one per (printing, finish, place,
// condition), each with a quantity and a last-changed time. Places (binders,
// decks, boxes) are kept the same way. Two copies of the collection (phone
// and computer) merge by keeping the newest version of each entry, so edits
// made offline on either device survive a sync. An entry set to 0 stays as a
// marker so the removal also syncs.
"use strict";

const Store = (() => {
  const DB_NAME = "mtg-collection";
  const SYNC_FILE = "collection.json";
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
    };
  }

  let state = emptyState();
  let dirty = false;           // changed since last successful sync
  let rev = 0;                 // bumps on every local change
  const listeners = new Set();
  const now = () => Date.now();

  const entryKey = (p, f, place, cond) => `${p}|${f}|${place}|${cond || ""}`;

  async function load() {
    const saved = await kvGet("state");
    if (saved && saved.entries) state = saved;
    if (!state.places[UNSORTED]) state.places[UNSORTED] = { name: "Unsorted", kind: "box", t: 0 };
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

    async function readRemote() {
      const { repo } = cfg();
      const res = await gh(`/repos/${repo}/contents/${SYNC_FILE}`);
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

    async function run() {
      const { token } = cfg();
      if (!token) { setStatus("off", "Sync not set up"); return; }
      if (!/^[\w.-]+\/[\w.-]+$/.test(cfg().repo)) { setStatus("error", "Repo should look like Owner/name"); return; }
      if (!navigator.onLine) { setStatus("offline", "Offline: changes are saved on this device"); return; }
      if (running) { schedule(); return; }
      running = true;
      setStatus("busy", "Syncing…");
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          const remote = await readRemote();
          const startRev = rev;
          const merged = remote.state ? merge(remote.state, state) : merge(emptyState(), state);
          const body = serialize(merged);
          const remoteBody = remote.state ? serialize(merge(emptyState(), remote.state)) : null;
          if (body !== remoteBody) {
            const { repo } = cfg();
            const res = await gh(`/repos/${repo}/contents/${SYNC_FILE}`, {
              method: "PUT",
              body: JSON.stringify({
                message: "Update collection from " + deviceName(),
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
          await kvSet("state", state);
          if (startRev === rev) { dirty = false; await kvSet("dirty", false); }
          localStorage.setItem("sync.last", new Date().toISOString());
          setStatus("ok", "Synced");
          if (remote.state) window.dispatchEvent(new Event("collection-synced"));
          return;
        }
        throw new Error("The collection kept changing during sync; will retry");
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
    load, addMany, setQty, move, moveMany, removeCopies, addPlace, updatePlace, entries, places, merge,
    get state() { return state; }, get dirty() { return dirty; },
    onChange: (fn) => listeners.add(fn), changed, UNSORTED, Sync, kvGet, kvSet, entryKey,
  };
})();
