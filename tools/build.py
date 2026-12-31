"""Builds site/ from home.md, articles/*.md and src/. Refuses a quote block that is not word for word in the post it names."""
import html, json, os, re, shutil, subprocess, sys
from collections import Counter
from datetime import date, datetime
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(root / "tools"), str(root / "tools/vendor")]
import markdown2
from posts import POST_LINK, by_id, day, found, items, xurl

src, out = root / "src", root / "site"
out.mkdir(exist_ok=True)
for old in out.glob("*.html"):
    old.unlink()
esc = html.escape
faults = []

GROUPS = {"foundations": "base", "sensitivity": "sense", "building": "build", "clearing": "clear", "metta and jhana": "flow"}
NAMES = {"base": "Foundations", "sense": "Sensitivity", "build": "Building", "clear": "Clearing", "flow": "Metta and jhana"}
RESERVED = {"index", "library"}
GAP = "Nothing in the posts yet."
SITE = "https://holographicpear-seed.vercel.app"
REPO = "https://github.com/alex-is-learning/holographicpear-page"  # the repo on GitHub; "" removes the links to it: the pencil on each page, the list of changes, the roadmap
FOOT = "From the posts of Holographic Pear (@Pear_with_legs) on X and from his DMs. A draft, not listed in search engines."
MD = {"break-on-newline": None, "tables": None, "fenced-code-blocks": None, "cuddled-lists": None, "middle-word-em": False}


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def text_of(h):
    return html.unescape(re.sub(r"<[^>]+>", "", h.replace("<br />", "\n")))


def excerpt(t, n=150):
    t = norm(re.sub(r"https?://\S+", "", t))
    return t if len(t) <= n else t[:n].rsplit(" ", 1)[0] + "…"


def plural(n, word):
    return f"{n} {word}{'' if n == 1 else 's'}"


def changed():
    r = subprocess.run(["git", "log", "-1", "--format=%cs"], cwd=root, capture_output=True, text=True)
    return day(r.stdout.strip() or date.today().isoformat())


def front(path, name):
    """The top block of a Markdown file as a dict, and the rest as HTML."""
    m = re.match(r"\s*---\n(.*?)\n---\n?(.*)", path.read_text(), re.S)
    if not m:
        faults.append(f"{name}: the file must start with a block between two --- lines")
        return None, ""
    meta = {k.strip(): v.strip() for k, v in (line.split(":", 1) for line in m[1].split("\n") if ":" in line)}
    return meta, markdown2.markdown(m[2], extras=MD)


def passage(quote_html, pid):
    link = f' <a class="src" href="{xurl(pid)}">{day(by_id[pid]["date"])}</a>'
    quote_html = quote_html[:-4] + link + "</p>" if quote_html.endswith("</p>") else quote_html + f"<p>{link}</p>"
    return f'<figure class="passage" data-post="{pid}"><blockquote>{quote_html}</blockquote></figure>'


def with_passages(body, name, got):
    """Each quote block that ends with a source line becomes a passage, if its words are in the post."""
    def one(m):
        inner = m[1].strip()
        paras = re.findall(r"<p>.*?</p>", inner, re.S)
        if not paras or not text_of(paras[-1]).lstrip().startswith("—"):
            return m[0]
        link = POST_LINK.search(paras[-1])
        quote_html = inner[: inner.rindex(paras[-1])].strip()
        text = text_of(quote_html)
        if not link:
            faults.append(f"{name}: a source line has no link to one of his posts, after: {norm(text)[:70]!r}")
        elif link[1] not in by_id:
            faults.append(f"{name}: post {link[1]} is not in data/items.json. Use the link that tools/find.py prints.")
        elif not found(text, link[1]):
            faults.append(f"{name}: these words are not one run of post {link[1]}: {norm(text)[:80]!r}")
        else:
            got.append({"id": link[1], "text": text})
            return passage(quote_html, link[1])
        return m[0]
    return re.sub(r"<blockquote>(.*?)</blockquote>", one, body, flags=re.S)


def read_article(path):
    name = f"articles/{path.name}"
    meta, body = front(path, name)
    if meta is None:
        return None
    if not meta.get("title") or meta.get("group") not in GROUPS:
        faults.append(f"{name}: needs a title, and a group from this list: {', '.join(GROUPS)}")
        return None
    if path.stem in RESERVED:
        faults.append(f"{name}: this file name is the name of a site page. Use a different name.")
        return None
    cuts = re.split(r"<h2[^>]*>(.*?)</h2>", body, flags=re.S)
    sections, passages = [], []
    for title, content in zip([None] + cuts[1::2], cuts[0::2]):
        got = []
        content = with_passages(content, name, got).strip()
        if title is None and not content:
            continue
        title = title and norm(text_of(title))
        sections.append({"title": title, "id": slug(title or "top"), "html": content, "n": len(got),
                         "gap": not got and norm(text_of(content)) in ("", GAP)})
        passages += got
    try:
        order = float(meta.get("order", 99))
    except ValueError:
        order = 99
    return {"slug": path.stem, "title": meta["title"], "st": GROUPS[meta["group"]], "order": order,
            "sections": sections, "passages": passages}


articles = [a for a in (read_article(p) for p in sorted((root / "articles").glob("*.md")) if not p.name.startswith("_")) if a]
articles.sort(key=lambda a: (list(NAMES).index(a["st"]), a["order"], a["title"]))
home_meta, home_html = front(root / "home.md", "home.md")
home_title = (home_meta or {}).get("title") or "The path"
pages = {a["slug"] for a in articles} | RESERVED
when = changed()


def local(h):
    """A link to an article by its file name, [Metta](metta), gets the address of its page."""
    return re.sub(r'href="/?([a-z0-9-]+)(#[^"]*)?"', lambda m: f'href="{m[1]}.html{m[2] or ""}"' if m[1] in pages else m[0], h)


def side(on):
    def item(name, text):
        return f'<a class="item{" on" if name == on else ""}" href="{name}.html">{esc(text)}</a>'
    groups = "".join(
        f'<div class="grp {st}"><h2><i class="dot"></i>{NAMES[st]}</h2>{"".join(item(a["slug"], a["title"]) for a in articles if a["st"] == st)}</div>'
        for st in NAMES if any(a["st"] == st for a in articles))
    more = f' <a href="{REPO}/commits/main">See what changed</a>' if REPO else ""
    return (f'<aside class="side"><a class="me" href="index.html"><img class="pear" src="pear.jpg" alt="" width="38" height="38"><span>Holographic Pear</span></a>'
            f'<p class="wip">Work in progress. Last changed {when}.{more}</p><details id="nav"><summary>Articles</summary><input id="find" type="search" placeholder="Find an article" autocomplete="off">'
            f'{item("index", home_title)}{groups}<div class="grp other">{item("library", "All posts")}</div></details>'
            f'<script src="side.js"></script></aside>')

GC = os.environ.get("GOATCOUNTER")  # the site code of the visitor counter (GoatCounter), a setting on the host; a build without it has no counter
COUNTER = f'<script data-goatcounter="https://{GC}.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>\n' if GC else ""


PENCIL = ('<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M11.3 1.8l2.9 2.9L5 13.9l-3.4.5.5-3.4z" '
          'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>')


def edit(path):
    return f'<a class="edit" href="{REPO}/edit/main/{path}">{PENCIL} Edit this page</a>' if REPO else ""


def page(name, title, body, og_text, tail="", cls=""):
    (out / f"{name}.html").write_text(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>{esc(title)}</title>
<meta property="og:title" content="{esc(title)}">
<meta property="og:description" content="{esc(og_text)}">
<meta property="og:image" content="{SITE}/pear.jpg">
<meta name="twitter:card" content="summary">
<link rel="icon" href="pear.jpg">
<link rel="stylesheet" href="style.css">
{COUNTER}</head>
<body class="{cls}">
<div class="wiki">
{side(name)}
<main>
{local(body)}
<footer>{FOOT}{f' <a href="{REPO}/blob/main/ROADMAP.md">See the roadmap</a>' if REPO else ""}</footer>
</main>
</div>
{tail}
</body>
</html>
""")


# ---------- the first page
page("index", "Holographic Pear", f'<h1>{esc(home_title)}</h1><p class="meta">{edit("home.md")}</p>{home_html}', excerpt(text_of(home_html), 190), cls="home")

# ---------- articles
for k, a in enumerate(articles):
    parts = []
    for s in a["sections"]:
        h = f'<h2>{esc(s["title"])}</h2>' if s["title"] else ""
        parts.append(f'<section id="{s["id"]}">{h}{f"<p class=gap>{GAP}</p>" if s["gap"] else s["html"]}</section>')
    jump = "".join(f'<a href="#{s["id"]}">{esc(s["title"])}</a>' for s in a["sections"] if s["title"])
    dates = sorted(by_id[p["id"]]["date"] for p in a["passages"])
    span = "" if not dates else f"<span>{day(dates[0])}</span>" if dates[0] == dates[-1] else f"<span>{day(dates[0])} to {day(dates[-1])}</span>"
    count = f'<span>{plural(len(a["passages"]), "passage")} from {plural(len({p["id"] for p in a["passages"]}), "post")}</span>'
    turn = "".join(f'<a href="{articles[j]["slug"]}.html">{word}: {esc(articles[j]["title"])}</a>' if 0 <= j < len(articles) else "<span></span>"
                   for j, word in ((k - 1, "Before"), (k + 1, "Next")))
    body = (f'<h1>{esc(a["title"])}</h1><p class="meta"><span class="{a["st"]}"><i class="dot"></i> {NAMES[a["st"]]}</span>{count}{span}{edit("articles/" + a["slug"] + ".md")}</p>'
            + (f'<p class="jump">{jump}</p>' if jump else "") + "".join(parts) + f'<p class="turn">{turn}</p>')
    first = a["passages"][0]["text"] if a["passages"] else ""
    page(a["slug"], f'{a["title"]} · Holographic Pear', body, excerpt(first, 190), cls="article")

# ---------- library: all his posts, with a search
TAGS = [("Feldenkrais", "sense", r"feldenkrais"), ("body scanning", "sense", r"body ?scan"),
        ("interoception", "sense", r"interocepti|somatic awareness"), ("somatics", "sense", r"somatic"),
        ("yoga", "build", r"\byoga|iyengar"), ("zhan zhuang & tai chi", "build", r"zhan zhuang|tai chi"), ("dance", "build", r"\bdanc"),
        ("reactivity inquiry", "clear", r"reactivity"), ("core transformation", "clear", r"core transformation"),
        ("IFS & focusing", "clear", r"\bIFS\b|internal family|\bfocusing\b"), ("ideal parent figure", "clear", r"ideal parent|\bIPF\b"),
        ("felt safety", "clear", r"felt safety|\bunsafe\b|feel(ing)? safe"), ("metta", "flow", r"\bmetta"), ("jhana", "flow", r"jhana"),
        ("energy body", "flow", r"energy body"), ("meditation", "flow", r"meditat")]
posts = []
for it in items:
    text = "\n".join(it["parts"])
    tags = [i for i, (_, _, pat) in enumerate(TAGS) if re.search(pat, text, re.I)]
    stages = Counter(TAGS[i][1] for i in tags)
    cat = max(stages, key=lambda s: (stages[s], -["sense", "build", "clear", "flow"].index(s))) if stages else "other"
    posts.append({"i": it["id"], "d": it["date"], "l": it["likes"], "r": int(it["reply"]), "p": it["parts"], "t": tags, "c": cat})
(out / "posts.js").write_text("window.TAGS=" + json.dumps([[n, s] for n, s, _ in TAGS]) + ";\nwindow.POSTS=" + json.dumps(posts, ensure_ascii=False) + ";\n")
n_top, n_rep = sum(1 for i in items if not i["reply"]), sum(1 for i in items if i["reply"])
months = [datetime.fromisoformat(d).strftime("%B %Y") for d in (min(i["date"] for i in items), max(i["date"] for i in items))]
page("library", "All posts · Holographic Pear",
     f'<h1>All posts</h1><p class="meta"><span>{n_top:,} posts and threads, and {n_rep} replies to other people, {months[0]} to {months[1]}</span></p>'
     '<div class="lctl"><div class="lrow"><input type="search" id="q" placeholder="Search the posts" autocomplete="off">'
     '<select id="sort"><option value="likes">most liked first</option><option value="new">newest first</option><option value="old">oldest first</option></select>'
     '<label><input type="checkbox" id="replies"> replies to other people</label></div><div class="lrow" id="tags"></div><div id="count"></div></div>'
     '<div id="list"></div><button id="more">show more</button>',
     f"{n_top:,} posts and threads of Holographic Pear, with a search.", '<script src="posts.js"></script><script src="library.js"></script>', "library")

for f in ("style.css", "library.js", "side.js", "pear.jpg"):
    shutil.copy(src / f, out / f)
all_passages = [p for a in articles for p in a["passages"]]
print(f"site/ written: the first page, {len(articles)} articles with {len(all_passages)} passages, {len(posts)} library items")
if faults:
    print(f"\n{len(faults)} FAULTS. The site is not ready to publish.")
    for f in faults:
        print("  " + f)
    sys.exit(1)
