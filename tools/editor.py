"""The editor in the site: a page file as pieces for the browser, and the save.
api/edit.py (on Vercel) and tools/serve.py (on your own computer) both call handle().
A save goes through the same checks as the build (tools/pages.py), so a quote block that is not word for word is refused before it reaches the repo."""
import base64, hashlib, hmac, json, os, re, subprocess, sys, urllib.error, urllib.request

from pages import GAP, GROUPS, NO_TOP, REPO, read_article, read_home, root, to_html, top, with_passages
from posts import by_id, md_quote, squash

PATH = re.compile(r"(home\.md|articles/([a-z0-9][a-z0-9-]{0,60})\.md)\Z")
SOURCE_LINE = re.compile(r"\n> — \[[^\]\n]*\]\(https://(?:x|twitter)\.com/Pear_with_legs/status/\d+\)\s*\Z")
LIST = re.compile(r"(\d+\.|[-*+])\s")
# The first line of a code block, as the Markdown library reads it: three or more backticks, then at most one word.
# A block ends at a line with the same backticks and nothing more. A line of ~~~ is plain text for the library.
FENCE = re.compile(r"([ \t]*`{3,})[ \t]*[\w+-]*[ \t]*")
MAX_BYTES = 60_000  # one page file. The largest article of the first 20 is about 8,000.
CHANGED = "The page changed after you opened it. Copy your new text, open the page again, and put the text in."


def blob(text):
    """The id that git gives to a file with this text. GitHub uses the same id, so the same text has the same id."""
    data = text.encode()
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


class Fault(Exception):
    def __init__(self, status, message, faults=None):
        self.status, self.message, self.faults = status, message, faults or []


def split(text):
    """The file as pieces that join back to exactly the same text: the top block, then each block.
    Each piece has "src" (its own lines) and "sep" (the line ends and blank lines after it)."""
    m = re.match(r"(\s*---\n.*?\n---)(\n*)", text, re.S)
    if not m:
        return None
    pieces = [{"kind": "top", "src": m[1], "sep": m[2]}]
    lines = re.findall(r"[^\n]*\n|[^\n]+\Z", text[m.end():])
    blank = lambda k: not lines[k].strip()
    i, n = 0, len(lines)
    while i < n:
        if blank(i):
            pieces[-1]["sep"] += lines[i]
            i += 1
            continue
        first, j = lines[i], i + 1
        fence = FENCE.fullmatch(first.rstrip("\n"))
        end = fence and next((k for k in range(j, n) if lines[k].rstrip(" \t\n") == fence[1]), None)
        if end is not None:
            j = end + 1
        elif first.startswith(">"):
            while j < n and lines[j].startswith(">"):
                j += 1
        elif LIST.match(first):
            while j < n:
                if not blank(j):
                    j += 1
                    continue
                k = j
                while k < n and blank(k):
                    k += 1
                if k < n and (lines[k][0] in " \t" or LIST.match(lines[k])):
                    j = k
                else:
                    break
        elif not first.startswith("#"):
            while j < n and not blank(j):
                j += 1
        k = j
        while k < n and blank(k):
            k += 1
        src, sep = "".join(lines[i:j]), "".join(lines[j:k])
        if src.endswith("\n"):
            src, sep = src[:-1], "\n" + sep
        pieces.append({"src": src, "sep": sep})
        i = k
    return pieces


def render(piece, name):
    """Adds the kind of a block and its HTML. The browser decides if it can edit the block in place."""
    src = piece["src"]
    lines = src.split("\n")
    html = to_html(src)
    if all(line.startswith(">") for line in lines):
        kind = "raw"
        if SOURCE_LINE.search(src):
            faults = []
            html = with_passages(html, name, [], faults)
            if faults:
                piece["fault"] = faults[0].split(": ", 1)[1]
            else:
                kind = "passage"
    elif len(lines) == 1 and re.match(r"#{2,3} \S", src):
        kind = "heading"
    elif src.strip() == f"*{GAP}*":
        kind = "gap"
    elif LIST.match(src):
        kind = "list"
    elif re.match(r"[#|`\s]|<(?!(em|strong)>)|(-{3,}|\*{3,}|_{3,})\s*\Z", src):
        kind = "raw"
    else:
        kind = "text"
    piece["kind"], piece["html"] = kind, html


def check(path, text):
    """The faults that stop a save. The same functions check the file in the build."""
    faults = []
    if split(text) is None:
        return [f"{path}: {NO_TOP}"]
    if path == "home.md":
        if not (top(text)[0] or {}).get("title"):
            faults.append("home.md: needs a title")
        read_home(text, faults)
    else:
        read_article(PATH.match(path)[2], text, faults)
    return faults


def run_of(whole, text):
    """The run of the post that holds the selected words. White space in the selection does not count."""
    at = [i for i, c in enumerate(whole) if not c.isspace()]
    want = squash(text)
    k = "".join(whole[i] for i in at).find(want)
    return whole[at[k]: at[k + len(want) - 1] + 1] if want and k >= 0 else None


class GitHub:
    """The repo on GitHub. Reads need no token in a public repo. A save needs GITHUB_TOKEN: a token with "Contents: read and write" for this one repo."""

    def __init__(self):
        self.repo = os.environ.get("EDIT_REPO") or REPO.split("github.com/")[-1]
        self.branch = os.environ.get("EDIT_BRANCH") or "main"
        self.token = os.environ.get("GITHUB_TOKEN", "").strip()
        self.owner = None

    def call(self, method, url, body=None):
        headers = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "site-editor"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        req = urllib.request.Request("https://api.github.com" + url, method=method, headers=headers,
                                     data=None if body is None else json.dumps(body).encode())
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e:
            return e.code, {}
        except OSError:
            return 0, {}

    def read(self, path):
        status, d = self.call("GET", f"/repos/{self.repo}/contents/{path}?ref={self.branch}")
        if status == 404:
            return None, None
        if status != 200:
            raise Fault(502, f"GitHub did not give the page (answer {status}). Try again in a minute.")
        return base64.b64decode(d["content"]).decode(), d["sha"]

    def write(self, path, text, sha, message):
        if not self.token:
            raise Fault(503, "The site cannot save yet: it has no GitHub token. Set GITHUB_TOKEN in the settings of the Vercel project.")
        if self.owner is None:
            status, d = self.call("GET", f"/repos/{self.repo}")
            if status != 200:
                raise Fault(503, f"GitHub refused the token of the site (answer {status}). Make a new token and set GITHUB_TOKEN.")
            # The commit carries the no-reply address of the repo owner, so no private address goes into a public repo.
            self.owner = {"name": d["owner"]["login"], "email": f'{d["owner"]["id"]}+{d["owner"]["login"]}@users.noreply.github.com'}
        body = {"message": message, "content": base64.b64encode(text.encode()).decode(), "branch": self.branch,
                "committer": self.owner, "author": self.owner}
        if sha:
            body["sha"] = sha
        status, d = self.call("PUT", f"/repos/{self.repo}/contents/{path}", body)
        if status in (409, 422):
            raise Fault(409, CHANGED)
        if status in (401, 403, 404):
            raise Fault(503, f"GitHub refused the save (answer {status}). The token of the site needs \"Contents: read and write\" for this repo.")
        if status not in (200, 201):
            raise Fault(502, f"GitHub did not save the page (answer {status}). Try again in a minute.")
        return d["commit"]["sha"], d["content"]["sha"]


class Local:
    """The files of this folder, for tools/serve.py. A save writes the file and builds the site again."""
    saves = 0

    def read(self, path):
        f = root / path
        if not f.exists():
            return None, None
        text = f.read_text()
        return text, blob(text)

    def write(self, path, text, sha, message):
        if self.read(path)[1] != sha:
            raise Fault(409, CHANGED)
        (root / path).write_text(text)
        Local.saves += 1
        commit = f"local-{Local.saves}"
        subprocess.run([sys.executable, str(root / "tools/build.py")], env={**os.environ, "SITE_COMMIT": commit}, capture_output=True)
        return commit, blob(text)


def open_page(store, path):
    if not PATH.match(path):
        raise Fault(400, "Only home.md and the files in articles/ can be edited here.")
    text, sha = store.read(path)
    if text is None:
        raise Fault(404, "There is no such page.")
    pieces = split(text)
    if pieces is None:
        raise Fault(422, f"{path}: {NO_TOP}. Correct the file on GitHub.")
    for piece in pieces[1:]:
        render(piece, path)
    return {"path": path, "sha": sha, "meta": top(text)[0], "pieces": pieces, "groups": list(GROUPS)}


def new_page():
    """The start of a new article: the four standard headings, each with the line that marks a gap."""
    pieces = [{"kind": "top", "src": "", "sep": "\n\n"}]
    for title in ("What it is", "How to do it", "What changed", "Watch out"):
        pieces += [{"src": f"## {title}", "sep": "\n\n"}, {"src": f"*{GAP}*", "sep": "\n\n"}]
    pieces[-1]["sep"] = "\n"
    for piece in pieces[1:]:
        render(piece, "the new article")
    return {"path": None, "sha": None, "meta": {}, "pieces": pieces, "groups": list(GROUPS)}


def save(store, body):
    path, text, sha = body.get("path"), body.get("content"), body.get("sha") or None
    if not isinstance(path, str) or not PATH.match(path):
        raise Fault(400, "Only home.md and the files in articles/ can be saved here.")
    try:
        size = len(text.encode()) if isinstance(text, str) else 0
    except UnicodeError:
        size = 0
    if not size or not text.strip() or size > MAX_BYTES or "\x00" in text:
        raise Fault(400, "The page is empty, too large, or holds a character that cannot be saved.")
    if sha is not None and not isinstance(sha, str):
        raise Fault(400, "The request is not complete.")
    text = text.replace("\r\n", "\n").replace("\r", "\n").rstrip("\n") + "\n"
    if sha and blob(text) == sha:
        return {"commit": None, "sha": sha}
    faults = check(path, text)
    if faults:
        raise Fault(422, "Not saved.", faults)
    if sha is None and store.read(path)[0] is not None:
        raise Fault(409, "A page with this name exists already. Give the new article a different title.")
    commit, new = store.write(path, text, sha, f"Edit {path} in the site editor" if sha else f"New page {path} from the site editor")
    return {"commit": commit, "sha": new}


def quote(body):
    """The quote block for a post, or for the selected words of a post."""
    post = by_id.get(str(body.get("id")))
    if not post:
        raise Fault(422, "This post is not in the list of his posts.")
    whole = "\n\n".join(post["parts"])
    text = body.get("text") if isinstance(body.get("text"), str) and body.get("text").strip() else whole
    run = run_of(whole, text)
    if run is None:
        raise Fault(422, "Select words from one post only, in one run.")
    piece = {"src": md_quote(run, post["id"]).rstrip("\n"), "sep": "\n\n"}
    render(piece, "the new passage")
    if piece["kind"] != "passage":
        raise Fault(422, "These words cannot be a passage: " + piece.get("fault", "the quote block is not exact."))
    return {"piece": piece}


def handle(store, method, query, key, body):
    """One request of the editor. Gives (status, answer). body is the parsed JSON, or a function that reads it: the key is checked first."""
    try:
        return answer(store, method, query, key, body)
    except Fault as f:
        return f.status, {"error": f.message, "faults": f.faults}
    except Exception:
        return 500, {"error": "The save service failed. Try again in a minute.", "faults": []}


def answer(store, method, query, key, body):
    keys = [k.strip() for k in os.environ.get("EDIT_KEY", "").split(",") if len(k.strip()) >= 20]
    if not keys:
        raise Fault(503, "Editing is not set up on this site: it has no EDIT_KEY.")
    if not isinstance(key, str) or not any([hmac.compare_digest(key.encode(), k.encode()) for k in keys]):
        raise Fault(401, "This browser has no valid edit key.")
    if method == "GET":
        if query.get("check"):
            return 200, {"ok": True}
        return 200, new_page() if query.get("new") else open_page(store, query.get("path", ""))
    if callable(body):
        body = body()
    if not isinstance(body, dict):
        raise Fault(400, "The request is not complete.")
    if body.get("action") == "save":
        return 200, save(store, body)
    if body.get("action") == "quote":
        return 200, quote(body)
    raise Fault(400, "The request is not complete.")
