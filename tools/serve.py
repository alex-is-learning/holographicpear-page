"""The site on your own computer, with the editor.
  python3 tools/serve.py          then open the address that it prints
  python3 tools/serve.py 8123     the same, on another port
A save writes the file in this folder and builds the site again. Nothing goes to GitHub: commit and push when the pages are right."""
import os, secrets, subprocess, sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

root = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(root / "tools"), str(root / "api")]
os.environ.setdefault("EDIT_KEY", secrets.token_urlsafe(24))  # a new key for each run
if subprocess.run([sys.executable, str(root / "tools/build.py")]).returncode:
    sys.exit(1)
import editor
from edit import answer

store = editor.Local()
port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(root / "site"), **k)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/edit":
            return self.api("GET")
        if path != "/" and "." not in path.rsplit("/", 1)[-1] and (root / "site" / (path.strip("/") + ".html")).is_file():
            self.path = path + ".html"
        super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path == "/api/edit":
            return self.api("POST")
        self.send_error(404)

    def api(self, method):
        # Only a page of this server can use the save service: a page of another site that points a name at 127.0.0.1 is refused.
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            return self.send_error(403)
        answer(self, method, store)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass


print(f"\nOpen http://127.0.0.1:{port}/#key={os.environ['EDIT_KEY']}\nStop with Control-C.", flush=True)
ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
