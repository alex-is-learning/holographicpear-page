"""Brings his newest posts from the public Community Archive (community-archive.org) into this repo.

  python3 -m pip install duckdb      one time
  python3 tools/pull_posts.py        about one minute
  python3 tools/prep.py && python3 tools/build.py

A post that is already in the file stays, even if the archive no longer holds it.
"""
import json, sys, urllib.request
from pathlib import Path

try:
    import duckdb
except ImportError:
    sys.exit("This tool needs DuckDB. Run: python3 -m pip install duckdb")

ACCOUNT = "1529959081980706817"
BASE = "https://fabxmporizzqflnftavs.supabase.co/storage/v1/object/public/community-archive-public-export"
path = Path(__file__).resolve().parent.parent / "source/community-archive/pear_tweets.json"
export = json.load(urllib.request.urlopen(f"{BASE}/latest.json"))["export_id"]
con = duckdb.connect()
con.execute("INSTALL httpfs; LOAD httpfs;")
cur = con.execute(f"SELECT * FROM read_parquet('{BASE}/v1/{export}/tweets.parquet') WHERE account_id = '{ACCOUNT}'")
cols = [c[0] for c in cur.description]
new = [json.loads(json.dumps(dict(zip(cols, r)), default=str)) for r in cur.fetchall()]
if not new:
    sys.exit("The archive gave no posts for this account. The file is not changed.")
rows = {r["tweet_id"]: r for r in json.loads(path.read_text())}
before = len(rows)
rows.update({r["tweet_id"]: r for r in new})
path.write_text(json.dumps(sorted(rows.values(), key=lambda r: r["created_at"]), ensure_ascii=False))
print(f"export {export}: {len(new)} posts in the archive, {len(rows) - before} new, {len(rows)} in the file")
