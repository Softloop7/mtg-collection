# Notes for Claude

- Owner: Stephen. Personal MTG collection tracker; Claude maintains it end to end.
- App is plain HTML/CSS/JS in `app/` with no build step. `store.js` holds the collection model and GitHub sync; `app.js` holds views and the router; `deck.js` holds deck editing (a deck is a place with kind "deck"; `w` = missing cards by name, `cmd` = commander name); `sw.js` handles offline caching.
- The collection syncs to `collection.json` in the private repo `Softloop7/mtg-collection-data` (one entry per line). Entry key is `scryfallId|finish|place|condition`; merge is newest-`t`-wins per entry and per place.
- Card data comes from `scripts/build_data.py`, which runs only in GitHub Actions (the Claude sandbox cannot reach Scryfall or MTGJSON).
- Local test: `python3 tests/mkfixture.py /tmp/fx && cp -r app /tmp/serve && python3 scripts/build_data.py /tmp/serve/data --scryfall /tmp/fx/cards.json --sets /tmp/fx/sets.json --decks /tmp/fx/decks.tar.gz && python3 tests/e2e.py` (needs `pip install playwright` and Chrome at /usr/bin/google-chrome).
