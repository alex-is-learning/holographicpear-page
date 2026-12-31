"""His posts, and the one way to write a quotation of a post in Markdown and to prove that it is exact."""
import html, json, re
from datetime import datetime
from pathlib import Path

root = Path(__file__).resolve().parent.parent
items = json.loads((root / "data/items.json").read_text())
by_id = {i["id"]: i for i in items}
POST_LINK = re.compile(r"https://(?:x|twitter)\.com/Pear_with_legs/status/(\d+)")


def squash(s):
    return re.sub(r"\s+", "", s)


def xurl(post_id):
    return f"https://x.com/Pear_with_legs/status/{post_id}"


def day(d, year=True):
    return datetime.fromisoformat(d).strftime("%-d %b %Y" if year else "%-d %b")


def found(text, post_id):
    """True if `text` is one continuous run of the post or thread. White space does not count."""
    it = by_id.get(post_id)
    return bool(it) and bool(squash(text)) and squash(text) in squash("".join(it["parts"]))


def md_text(t):
    """Post text as Markdown that shows the same characters."""
    t = "\n".join(line.strip() for line in t.strip().split("\n"))
    t = re.sub(r"\n{3,}", "\n\n", t).replace("\\", "\\\\")
    t = t.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    t = re.sub(r"([*_`\[\]])", r"\\\1", t)
    t = re.sub(r"(?m)^([#+\-=])", r"\\\1", t)
    return re.sub(r"(?m)^(\d+)\.", r"\1\\.", t)


def md_quote(text, post_id):
    """A quote block with its source line. The build refuses the block if the text is not in the post."""
    body = "\n".join(("> " + line).rstrip() for line in md_text(text).split("\n"))
    return f"{body}\n>\n> — [{day(by_id[post_id]['date'])}]({xurl(post_id)})\n"
