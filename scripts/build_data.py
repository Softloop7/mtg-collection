#!/usr/bin/env python3
"""Build the app's offline card and product data.

Downloads Scryfall's "default cards" bulk file (every paper printing) and
MTGJSON's AllDeckFiles (precon decks, Secret Lair drops and other products),
then writes compact JSON files the app loads and caches for offline use:

  cards.json      one entry per card (oracle), shared by all its printings
  printings.json  one entry per printing, pointing at its card
  sets.json       set list for checklists
  products.json   products (precons, Secret Lairs...) as lists of printings
  meta.json       build time, counts and a version string for cache busting

Usage:
  build_data.py OUT_DIR [--scryfall FILE] [--decks FILE]

--scryfall / --decks use local files instead of downloading (for tests).
Standard library only, so it runs anywhere Python 3.10+ is installed.
"""
from __future__ import annotations

import argparse
import collections
import datetime as dt
import gzip
import io
import json
import os
import sys
import tarfile
import urllib.request

UA = "mtg-collection-builder/0.1 (personal collection tracker)"
SCRYFALL_SETS = "https://api.scryfall.com/sets"
MTGJSON_DECKS = "https://mtgjson.com/api/v5/AllDeckFiles.tar.gz"

# Card fields that define a card regardless of printing. For double-faced
# cards Scryfall puts some of these on the faces only.
COLOR_ORDER = "WUBRG"


def fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json;q=0.9,*/*;q=0.8"})
    with urllib.request.urlopen(req, timeout=600) as r:
        return r.read()


def fetch_json(url: str):
    return json.loads(fetch(url))


def parse_cards(body: bytes) -> list:
    """Scryfall bulk files come as a JSON array or as JSON lines, maybe gzipped."""
    if body[:2] == b"\x1f\x8b":
        body = gzip.decompress(body)
    text = body.lstrip()
    if text[:1] == b"[":
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def colors_str(cs) -> str:
    return "".join(c for c in COLOR_ORDER if c in (cs or []))


def card_colors(c: dict) -> list:
    if "colors" in c:
        return c["colors"]
    seen = []
    for f in c.get("card_faces", []):
        for col in f.get("colors", []):
            if col not in seen:
                seen.append(col)
    return seen


def card_mana_cost(c: dict) -> str:
    if c.get("mana_cost") is not None and "card_faces" not in c:
        return c["mana_cost"]
    faces = c.get("card_faces") or []
    costs = [f.get("mana_cost", "") for f in faces]
    if any(costs):
        return " // ".join(costs)
    return c.get("mana_cost", "")


def build_cards(raw_cards: list) -> tuple[list, list, dict]:
    """Return (cards, printings, scryfall_id -> printing index)."""
    oracle_index: dict[str, int] = {}
    cards: list[dict] = []
    printings: list[list] = []
    by_id: dict[str, int] = {}

    # Sort for stable output: by card name, then release date, set, number.
    def sort_key(c):
        return (c.get("name", ""), c.get("released_at", ""), c.get("set", ""), c.get("collector_number", ""))

    for c in sorted(raw_cards, key=sort_key):
        if c.get("digital"):
            continue
        if "paper" not in (c.get("games") or ["paper"]):
            continue
        # Reversible cards have the oracle id on the faces only.
        oid = c.get("oracle_id") or next((f.get("oracle_id") for f in c.get("card_faces", []) if f.get("oracle_id")), None)
        if not oid:
            continue
        if oid not in oracle_index:
            oracle_index[oid] = len(cards)
            type_line = c.get("type_line") or " // ".join(f.get("type_line", "") for f in c.get("card_faces", []))
            cards.append({
                "n": c["name"],
                "t": type_line,
                "m": card_mana_cost(c),
                "v": c.get("cmc", 0),
                "c": colors_str(card_colors(c)),
                "ci": colors_str(c.get("color_identity")),
                "l": c.get("layout", ""),
            })
        finishes = c.get("finishes") or []
        flags = ("n" if "nonfoil" in finishes else "") + ("f" if "foil" in finishes else "") + ("e" if "etched" in finishes else "")
        by_id[c["id"]] = len(printings)
        printings.append([
            c["id"],                      # 0 scryfall id (also image path)
            oracle_index[oid],            # 1 card index
            c.get("set", ""),             # 2 set code
            c.get("collector_number", ""),  # 3
            (c.get("rarity") or "")[:1],  # 4 c/u/r/m/s/b
            flags,                        # 5 finishes
            c.get("released_at", ""),     # 6
            1 if c.get("promo") else 0,   # 7
            c.get("lang", "en"),          # 8
        ])
    return cards, printings, by_id


def build_sets(raw_sets: list, printings: list) -> list:
    counts = collections.Counter(p[2] for p in printings)
    out = []
    for s in raw_sets:
        if s.get("digital") or not counts.get(s["code"]):
            continue
        out.append({
            "code": s["code"],
            "name": s["name"],
            "type": s.get("set_type", ""),
            "date": s.get("released_at", ""),
            "parent": s.get("parent_set_code", ""),
            "count": counts[s["code"]],
            "icon": s.get("icon_svg_uri", ""),
        })
    out.sort(key=lambda s: (s["date"], s["code"]), reverse=True)
    return out


def iter_deck_files(tar_bytes: bytes):
    with tarfile.open(fileobj=io.BytesIO(tar_bytes), mode="r:*") as tf:
        for m in tf:
            if not m.isfile() or not m.name.endswith(".json"):
                continue
            f = tf.extractfile(m)
            if f is None:
                continue
            try:
                doc = json.load(f)
            except ValueError:
                continue
            deck = doc.get("data", doc)
            if isinstance(deck, dict) and "mainBoard" in deck:
                yield os.path.splitext(os.path.basename(m.name))[0], deck


def build_products(decks, by_id: dict) -> tuple[list, dict]:
    """Products as {id, name, set, type, date, cards: [[printing, count, foil, board]]}."""
    products = []
    stats = {"decks": 0, "cards_total": 0, "cards_unmatched": 0, "by_type": collections.Counter()}
    for file_id, d in decks:
        stats["decks"] += 1
        stats["by_type"][d.get("type", "")] += 1
        lines = []
        for board_key, board in (("commander", "c"), ("mainBoard", "m"), ("sideBoard", "s"), ("tokens", "t")):
            for card in d.get(board_key) or []:
                sid = (card.get("identifiers") or {}).get("scryfallId")
                stats["cards_total"] += 1
                if sid not in by_id:
                    stats["cards_unmatched"] += 1
                    continue
                lines.append([by_id[sid], card.get("count", 1), 1 if (card.get("isFoil") or card.get("isEtched")) else 0, board])
        if not lines:
            continue
        products.append({
            "id": file_id,
            "name": d.get("name", file_id),
            "set": (d.get("code") or "").lower(),
            "type": d.get("type", ""),
            "date": d.get("releaseDate") or "",
            "cards": lines,
        })
    products.sort(key=lambda p: (p["date"], p["name"]), reverse=True)
    stats["by_type"] = dict(stats["by_type"].most_common())
    return products, stats


def write_json(path: str, obj) -> int:
    data = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode()
    with open(path, "wb") as f:
        f.write(data)
    return len(data)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--scryfall", help="local Scryfall default-cards JSON")
    ap.add_argument("--sets", help="local Scryfall sets JSON")
    ap.add_argument("--decks", help="local MTGJSON AllDeckFiles tar(.gz)")
    a = ap.parse_args(argv)
    os.makedirs(a.out, exist_ok=True)

    if a.scryfall:
        raw_cards = parse_cards(open(a.scryfall, "rb").read())
    else:
        listing = fetch_json("https://api.scryfall.com/bulk-data")
        info = next((b for b in listing.get("data", []) if b.get("type") == "default_cards"), None)
        uri = (info or {}).get("jsonl_download_uri") or (info or {}).get("download_uri")
        if not uri:
            print("Unexpected Scryfall bulk-data response:", json.dumps(listing)[:2000], file=sys.stderr)
            return 1
        print("Scryfall bulk:", uri, info.get("updated_at"), file=sys.stderr)
        raw_cards = parse_cards(fetch(uri))
    raw_sets = json.load(open(a.sets, "rb"))["data"] if a.sets else fetch_json(SCRYFALL_SETS)["data"]
    decks_tar = open(a.decks, "rb").read() if a.decks else fetch(MTGJSON_DECKS)

    cards, printings, by_id = build_cards(raw_cards)
    del raw_cards
    sets = build_sets(raw_sets, printings)
    products, pstats = build_products(iter_deck_files(decks_tar), by_id)

    # Coverage check: how many Secret Lair printings belong to some product.
    in_product = {line[0] for p in products for line in p["cards"]}
    sld = [i for i, p in enumerate(printings) if p[2] in ("sld", "slc", "slu", "slp", "sle")]
    pstats["secret_lair_printings"] = len(sld)
    pstats["secret_lair_drops_by_year"] = dict(sorted(collections.Counter((p["date"] or "????")[:4] for p in products if "secret lair" in p["type"].lower()).items()))
    pstats["secret_lair_printings_in_products"] = sum(1 for i in sld if i in in_product)

    sizes = {
        "cards.json": write_json(os.path.join(a.out, "cards.json"), cards),
        "printings.json": write_json(os.path.join(a.out, "printings.json"), printings),
        "sets.json": write_json(os.path.join(a.out, "sets.json"), sets),
        "products.json": write_json(os.path.join(a.out, "products.json"), products),
    }
    now = dt.datetime.now(dt.timezone.utc)
    meta = {
        "version": now.strftime("%Y%m%d%H%M"),
        "built": now.isoformat(timespec="seconds"),
        "counts": {"cards": len(cards), "printings": len(printings), "sets": len(sets), "products": len(products)},
        "products": pstats,
        "bytes": sizes,
        "printing_fields": ["id", "card", "set", "number", "rarity", "finishes", "released", "promo", "lang"],
        "product_line_fields": ["printing", "count", "foil", "board"],
    }
    write_json(os.path.join(a.out, "meta.json"), meta)
    print(json.dumps(meta, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
