"""The save service of the editor in the site, on Vercel: /api/edit. The work is in tools/editor.py."""
import json, sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import editor

store = editor.GitHub()


def answer(request, method, store):
    def body():
        try:
            size = int(request.headers.get("Content-Length") or 0)
            return json.loads(request.rfile.read(size)) if 0 < size <= 2 * editor.MAX_BYTES else None
        except (ValueError, RecursionError):
            return None

    query = {k: v[0] for k, v in parse_qs(urlparse(request.path).query).items()}
    status, out = editor.handle(store, method, query, request.headers.get("X-Edit-Key") or "", body if method == "POST" else None)
    data = json.dumps(out).encode()
    request.send_response(status)
    request.send_header("Content-Type", "application/json; charset=utf-8")
    request.send_header("Cache-Control", "no-store")
    request.send_header("Content-Length", str(len(data)))
    request.end_headers()
    request.wfile.write(data)


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        answer(self, "GET", store)

    def do_POST(self):
        answer(self, "POST", store)
