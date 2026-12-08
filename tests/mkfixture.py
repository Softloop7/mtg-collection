import json, random, tarfile, uuid, os, sys
random.seed(1)
out = sys.argv[1]
names = ["Path to Exile","Sol Ring","Arcane Signet","Command Tower","Swords to Plowshares","Counterspell","Llanowar Elves","Lightning Bolt","Dark Ritual","Cultivate"]
names += [f"Test Creature {i}" for i in range(190)]
cols = ["W","U","B","R","G"]
cards=[]; sets=[]
setcodes=[("c21","Commander 2021","commander","2021-04-23"),("sld","Secret Lair Drop","box","2019-12-02"),("m10","Magic 2010","core","2009-07-17"),("cmm","Commander Masters","masters","2023-08-04")]
for c,n,t,d in setcodes: sets.append({"code":c,"name":n,"set_type":t,"released_at":d})
for i,n in enumerate(names):
    oid=str(uuid.UUID(int=i+1)); col=[random.choice(cols)] if i%7 else []
    for s,_,_,d in random.sample(setcodes, k=random.randint(1,3)):
        cards.append({"id":str(uuid.uuid4()),"oracle_id":oid,"name":n,"type_line":"Creature — Elf" if "Creature" in n or "Elves" in n else ("Artifact" if "Ring" in n or "Signet" in n else "Instant"),
          "mana_cost":"{1}"+"".join("{%s}"%c for c in col),"cmc":1+len(col),"colors":col,"color_identity":col,"layout":"normal","set":s,"collector_number":str(i),"rarity":"rare","finishes":["nonfoil","foil"],"released_at":d,"games":["paper"],"lang":"en"})
json.dump(cards,open(f"{out}/cards.json","w")); json.dump({"data":sets},open(f"{out}/sets.json","w"))
c21=[c for c in cards if c["set"]=="c21"]
deck={"name":"Lorehold Legacies","code":"C21","type":"Commander Deck","releaseDate":"2021-04-23","commander":[{"count":1,"isFoil":True,"identifiers":{"scryfallId":c21[0]["id"]}}],
  "mainBoard":[{"count":1,"identifiers":{"scryfallId":c["id"]}} for c in c21[1:60]],"sideBoard":[]}
sld=[c for c in cards if c["set"]=="sld"][:5]
drop={"name":"Bitterblossom Dreams","code":"SLD","type":"Secret Lair Drop","releaseDate":"2021-02-01","mainBoard":[{"count":1,"isFoil":True,"identifiers":{"scryfallId":c["id"]}} for c in sld],"sideBoard":[]}
os.makedirs(f"{out}/decks",exist_ok=True)
json.dump({"data":deck},open(f"{out}/decks/Lorehold_C21.json","w")); json.dump({"data":drop},open(f"{out}/decks/Bitter_SLD.json","w"))
with tarfile.open(f"{out}/decks.tar.gz","w:gz") as t: t.add(f"{out}/decks",arcname="AllDeckFiles")
