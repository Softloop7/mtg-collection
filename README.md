# MTG Collection

A personal, offline-first Magic: The Gathering collection tracker that runs on phone and computer.

## How it fits together

- `app/` is the web app, hosted on GitHub Pages and installable to a home screen.
- `scripts/build_data.py` builds the offline card data from [Scryfall](https://scryfall.com/docs/api/bulk-data) (every paper printing) and product lists (precons, Secret Lair drops) from [MTGJSON](https://mtgjson.com/).
- `.github/workflows/build.yml` runs that build on every push and every Monday, then deploys the app with fresh data to Pages.
- The collection itself lives in a separate private repo, `mtg-collection-data`.

## Data files (served at `data/`)

| File | Contents |
| --- | --- |
| `cards.json` | One entry per card (name, type, mana cost, colors). All printings of a card share it, which is how totals across printings work. |
| `printings.json` | One row per printing: Scryfall id, card index, set, number, rarity, finishes, release date, promo, language. |
| `sets.json` | Sets for checklists. |
| `products.json` | Precons, Secret Lairs and other products as lists of `[printing, count, foil, board]`. |
| `meta.json` | Build time, counts and coverage stats. |

Run locally: `python3 scripts/build_data.py out/` (downloads about 500 MB from Scryfall).

Card data and images are provided by Scryfall and MTGJSON. Magic: The Gathering is a trademark of Wizards of the Coast; this project is unofficial.
