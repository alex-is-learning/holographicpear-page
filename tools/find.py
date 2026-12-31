"""Search his posts. Prints each hit as a quote block that is ready for an article.

  python3 tools/find.py breath                 posts with the word, most liked first
  python3 tools/find.py "body scan" tension    posts with each of the terms
  python3 tools/find.py breath --replies       also his replies to other people
  python3 tools/find.py breath --limit 40      more hits (default 15)
  python3 tools/find.py --id 2128104141843259424   one whole post or thread
  python3 tools/find.py --id 2128104141843259424 --from "The core insight" --to "inflexible and weak."
                                               the quote block for one run of that post
"""
import re, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from posts import by_id, day, items, md_quote

args = sys.argv[1:]
limit, replies, terms, ids, start, end = 15, False, [], [], "", ""
while args:
    a = args.pop(0)
    if a == "--limit":
        limit = int(args.pop(0))
    elif a == "--id":
        ids.append(args.pop(0))
    elif a == "--from":
        start = args.pop(0)
    elif a == "--to":
        end = args.pop(0)
    elif a == "--replies":
        replies = True
    else:
        terms.append(a.lower())
if not terms and not ids:
    sys.exit(__doc__)
if ids and (start or end):
    if ids[0] not in by_id:
        sys.exit(f"No post with the id {ids[0]}.")
    text = "\n\n".join(by_id[ids[0]]["parts"])
    i = text.find(start)
    j = text.find(end, i) if i >= 0 else -1
    if i < 0 or j < 0:
        sys.exit("The words of --from or --to are not in the post in that order. Copy them from the post text, without a backslash.")
    print(md_quote(text[i: j + len(end)] if end else text[i:], ids[0]))
    sys.exit()
if ids:
    hits = [by_id[i] for i in ids if i in by_id]
else:
    hits = [it for it in items if (replies or not it["reply"]) and all(t in "\n".join(it["parts"]).lower() for t in terms)]
    hits.sort(key=lambda it: -it["likes"])
print(f"{len(hits)} posts. Shown: {min(limit, len(hits))}. A quote block can hold a shorter run of the post, with the same source line.\n")
for it in hits[:limit]:
    kind = "reply to another person" if it["reply"] else ("thread of %d" % len(it["parts"]) if len(it["parts"]) > 1 else "post")
    print(f"<!-- {kind} · {it['likes']} likes · {day(it['date'])} · id {it['id']} -->")
    print(md_quote("\n\n".join(it["parts"]), it["id"]))
