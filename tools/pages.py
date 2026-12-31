"""One page file (home.md, or a file in articles/): its top block, its checks and its HTML.
The build, the save service of the editor and the local server all use this file, so that the three apply the same rules."""
import html, re, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(root / "tools"), str(root / "tools/vendor")]
import markdown2
from posts import POST_LINK, by_id, day, found, xurl

GROUPS = {"foundations": "base", "sensitivity": "sense", "building": "build", "clearing": "clear", "metta and jhana": "flow"}
NAMES = {"base": "Foundations", "sense": "Sensitivity", "build": "Building", "clear": "Clearing", "flow": "Metta and jhana"}
RESERVED = {"index", "library"}
GAP = "Nothing in the posts yet."
REPO = "https://github.com/alex-is-learning/holographicpear-page"  # the repo on GitHub; "" removes the links to it: the pencil on each page, the list of changes, the roadmap
MD = {"break-on-newline": None, "tables": None, "fenced-code-blocks": None, "cuddled-lists": None}
# Code, the address of a link and an HTML tag: to_html leaves the underscores in these as they are.
KEEP = re.compile(r"(^(?:```|~~~)[\s\S]*?^(?:```|~~~)[^\n]*$|`[^`\n]*`|\]\([^)\n]*\)|<[^>\n]*>)", re.M)
NO_TOP = "the file must start with a block between two --- lines"


def norm(s):
    return re.sub(r"\s+", " ", s).strip()


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def text_of(h):
    return html.unescape(re.sub(r"<[^>]+>", "", h.replace("<br />", "\n")))


def to_html(md):
    """Markdown to HTML. An underscore inside a word (snake_case, @Pear_with_legs) stays a plain character and does not start italics.
    The "middle-word-em" option of the library did the same, but with it two bold parts in one paragraph came out wrong."""
    parts = KEEP.split(md)
    parts[0::2] = [re.sub(r"(?<=[^\W_])_+(?=[^\W_])", lambda m: "\\_" * len(m[0]), p) for p in parts[0::2]]
    return markdown2.markdown("".join(parts), extras=MD)


def top(text):
    """The top block of a page file as a dict, and the Markdown after it. (None, "") if there is no top block."""
    m = re.match(r"\s*---\n(.*?)\n---\n?(.*)", text, re.S)
    if not m:
        return None, ""
    return {k.strip(): v.strip() for k, v in (line.split(":", 1) for line in m[1].split("\n") if ":" in line)}, m[2]


def passage(quote_html, pid):
    link = f' <a class="src" href="{xurl(pid)}">{day(by_id[pid]["date"])}</a>'
    quote_html = quote_html[:-4] + link + "</p>" if quote_html.endswith("</p>") else quote_html + f"<p>{link}</p>"
    return f'<figure class="passage" data-post="{pid}"><blockquote>{quote_html}</blockquote></figure>'


def with_passages(body, name, got, faults):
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


def read_home(text, faults):
    """The first page: its title and its HTML."""
    meta, md = top(text)
    if meta is None:
        faults.append(f"home.md: {NO_TOP}")
        return "The path", ""
    return meta.get("title") or "The path", with_passages(to_html(md), "home.md", [], faults)


def read_article(stem, text, faults):
    name = f"articles/{stem}.md"
    meta, md = top(text)
    if meta is None:
        faults.append(f"{name}: {NO_TOP}")
        return None
    if not meta.get("title") or meta.get("group") not in GROUPS:
        faults.append(f"{name}: needs a title, and a group from this list: {', '.join(GROUPS)}")
        return None
    if stem in RESERVED:
        faults.append(f"{name}: this file name is the name of a site page. Use a different name.")
        return None
    cuts = re.split(r"<h2[^>]*>(.*?)</h2>", to_html(md), flags=re.S)
    sections, passages = [], []
    for title, content in zip([None] + cuts[1::2], cuts[0::2]):
        got = []
        content = with_passages(content, name, got, faults).strip()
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
    return {"slug": stem, "title": meta["title"], "st": GROUPS[meta["group"]], "order": order,
            "sections": sections, "passages": passages}
