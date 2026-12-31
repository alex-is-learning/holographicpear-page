"""Reads the archive export and writes data/items.json: his own posts, with each thread joined into one item."""
import html, json, re
from pathlib import Path

root = Path(__file__).resolve().parent.parent
rows = json.loads((root / "source/community-archive/pear_tweets.json").read_text())
me = rows[0]["account_id"]
by_id = {r["tweet_id"]: r for r in rows}

def clean(t):
    # Some long posts in the export have no line breaks left: a sentence end runs straight into the next capital letter.
    t = html.unescape(t).replace("\r", "").strip()
    return re.sub(r"(?<=[a-z\)\*’'\"”][.!?])(?=[A-Z“])", "\n\n", t)

def is_rt(r):
    return bool(r.get("retweeted_tweet_id")) or r["full_text"].startswith("RT @")

kids = {}
for r in rows:
    if r.get("reply_to_tweet_id") and r.get("reply_to_account_id") == me and r["reply_to_tweet_id"] in by_id:
        kids.setdefault(r["reply_to_tweet_id"], []).append(r)

def chain(r):
    out = [r]
    while kids.get(out[-1]["tweet_id"]):
        out.append(min(kids[out[-1]["tweet_id"]], key=lambda c: c["created_at"]))
    return out

in_chain = set()
items = []
for r in sorted(rows, key=lambda r: r["created_at"]):
    if is_rt(r) or r["tweet_id"] in in_chain:
        continue
    parent = r.get("reply_to_tweet_id")
    if parent and r.get("reply_to_account_id") == me and parent in by_id:
        continue
    parts = chain(r)
    for p in parts[1:]:
        in_chain.add(p["tweet_id"])
    items.append({
        "id": r["tweet_id"], "date": r["created_at"][:10],
        "likes": int(r["favorite_count"] or 0), "rts": int(r["retweet_count"] or 0),
        "reply": bool(parent), "parts": [clean(p["full_text"]) for p in parts],
    })
(root / "data/items.json").write_text(json.dumps(items, ensure_ascii=False))

print("items:", len(items), "of which replies to other people:", sum(1 for i in items if i["reply"]))
