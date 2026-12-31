"""Exit 0 only if each quotation on the built pages is word for word in a post of his, and each article has its page."""
import html, json, re, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / "tools"))
from posts import found

site = root / "site"
bad, n = [], 0


def text_of(h):
    return html.unescape(re.sub(r"<[^>]+>", "", h))


sources = sorted(p for p in (root / "articles").glob("*.md") if not p.name.startswith("_"))
for md in sources:
    page = site / f"{md.stem}.html"
    if not page.exists():
        bad.append(f"articles/{md.name} has no page. Run tools/build.py and read its faults.")
        continue
    doc = page.read_text()
    blocks = len(re.findall(r"(?m)^> — ", md.read_text()))
    shown = re.findall(r'<figure class="passage" data-post="(\d+)"><blockquote>(.*?)</blockquote>', doc, re.S)
    if blocks != len(shown):
        bad.append(f"articles/{md.name}: {blocks} source lines in the file, {len(shown)} passages on the page")
    for post_id, quote in shown:
        n += 1
        quote = re.sub(r'<a class="src".*?</a>', "", quote)
        if not found(text_of(quote), post_id):
            bad.append(f"{page.name}: not in post {post_id}: {text_of(quote)[:70]!r}")
print(f"{len(sources)} articles, {n} quotations on the pages checked, {len(bad)} faults")
for b in bad:
    print(" ", b)
sys.exit(1 if bad else 0)
