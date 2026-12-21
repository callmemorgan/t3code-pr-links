import base64
import hashlib
import json
import struct
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit
from urllib.request import urlopen

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import mcp_host as host
import install_mcp


class MCPTests(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.scope = "orchestration:read"
        test = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                raw = self.rfile.read(int(self.headers["Content-Length"]))
                if self.path == "/oauth/mcp/register":
                    test.redirect = json.loads(raw)["redirect_uris"][0]
                    return self.reply({"client_id": "test-client"})
                if self.path == "/oauth/mcp/token":
                    test.form = parse_qs(raw.decode())
                    return self.reply({"access_token": "test-token", "expires_in": 60,
                                       "scope": test.scope, "token_type": "Bearer"})
                test.assertEqual(self.path, "/mcp")
                test.assertEqual(self.headers["Authorization"], "Bearer test-token")
                request = json.loads(raw)
                if request["method"] == "initialize":
                    return self.reply({"id": request["id"], "result": {"protocolVersion": host.VERSION}})
                test.assertEqual(self.headers["mcp-session-id"], "fake-session")
                if request["method"] == "notifications/initialized":
                    self.send_response(202)
                    self.end_headers()
                    return
                params = request["params"]
                name, args = params["name"], params["arguments"]
                test.calls.append((name, args))
                if name == "t3_environment_read":
                    value = {"environmentId": "home", "label": "Home"}
                elif name == "t3_environment_links":
                    value = {"links": [{"environmentId": "work", "label": "Work"}]}
                elif name == "t3_thread_list":
                    test.assertTrue(args["includeSubagents"])
                    test.assertTrue(args["allProjects"])
                    value = {"threads": [], "nextCursor": None}
                    if "cursor" not in args:
                        value = {"threads": [{"threadId": "one", "relationshipToParent": "subagent", "title": "PR", "updatedAt": "today",
                                              "pullRequests": [], "pullRequestCount": 2}], "nextCursor": 1}
                elif name == "list_thread_pull_requests":
                    second = "cursor" in args
                    value = {"pullRequests": [{"host": "github.com", "repository": "org/repo",
                                                "number": 2 if second else 1, "state": "closed"}],
                             "nextCursor": None if second else "next"}
                else:
                    test.fail(name)
                self.reply({"id": request["id"], "result": {"structuredContent": value}}, True)

            def reply(self, body, event=False):
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream" if event else "application/json")
                self.send_header("mcp-session-id", "fake-session")
                self.end_headers()
                data = json.dumps(body).encode()
                if event:
                    self.wfile.write(b'data: {"method":"notifications/progress"}\r\n\r\n')
                    data = b"data: " + data.replace(b', "result"', b',\ndata: "result"', 1) + b"\n\n"
                self.wfile.write(data)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.endpoint = f"http://127.0.0.1:{self.server.server_port}/mcp"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def test_authorize(self):
        def open_browser(url):
            self.auth = parse_qs(urlsplit(url).query)
            def callback():
                with urlopen(self.redirect + "?code=example&state=" + self.auth["state"][0], timeout=5):
                    pass
            threading.Thread(target=callback, daemon=True).start()
            return True
        with patch.object(host.webbrowser, "open", open_browser):
            self.assertEqual(host.authorize(self.endpoint), ("test-token", 60))
            digest = hashlib.sha256(self.form["code_verifier"][0].encode()).digest()
            self.assertEqual(self.auth["code_challenge"][0], base64.urlsafe_b64encode(digest).decode().rstrip("="))
            self.assertEqual(self.form["resource"], [self.endpoint])
            self.scope += " orchestration:operate"
            with self.assertRaises(ValueError):
                host.authorize(self.endpoint)

    def test_native_port_with_paged_local_and_linked_results(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(Path, "home", return_value=Path(temp)), \
                patch.object(sys, "argv", ["install_mcp.py"]), patch("builtins.print"):
            install_mcp.main()
            path = next(Path(temp).rglob(host.NAME + ".json"))
            registration = json.loads(path.read_text())
            self.assertEqual(registration["allowed_origins"], [host.EXTENSION])
            request = json.dumps(dict(endpoint=self.endpoint, action="lookup", token="test-token",
                                      environmentId="home", linked=True)).encode()
            data = subprocess.check_output([registration["path"], host.EXTENSION],
                                           input=struct.pack("=I", len(request)) + request, timeout=10)
            self.assertNotIn(b"test-token", data)
            messages = []
            while data:
                size, = struct.unpack("=I", data[:4])
                messages.append(json.loads(data[4:size+4]))
                data = data[4+size:]
            self.assertEqual(messages.pop(), {"done": True, "label": "Home", "environmentId": "home"})
            self.assertEqual([m["thread"]["environmentId"] for m in messages], ["home", "work"])
            self.assertTrue(messages[0]["thread"]["subagent"])
            self.assertEqual([p["number"] for p in messages[0]["thread"]["pullRequests"]], [1, 2])
            sys.argv.append("--uninstall")
            install_mcp.main()
            self.assertFalse(path.exists())

    def test_failed_pr_expansion_keeps_preview_and_continues_across_pages(self):
        def call(name, **args):
            if name == "t3_environment_read":
                return {"environmentId": "home", "label": "Home"}
            if name == "list_thread_pull_requests":
                raise ValueError("thread disappeared")
            row = {"title": "Task", "updatedAt": "today", "pullRequests": [{"number": 42}]}
            if "cursor" in args:
                return {"threads": [dict(row, threadId="next-page")], "nextCursor": None}
            return {"threads": [dict(row, threadId="failed", pullRequestCount=2),
                                dict(row, threadId="next-row")], "nextCursor": 2}

        with patch.object(host.Session, "call", side_effect=call), \
                patch.object(host, "send") as send:
            host.run(dict(endpoint=self.endpoint, action="lookup", token="test-token", environmentId="home"))
        messages = [c.args[0] for c in send.call_args_list]
        self.assertTrue(messages.pop()["partial"])
        self.assertEqual([m["thread"]["id"] for m in messages], ["failed", "next-row", "next-page"])
        self.assertEqual(messages[0]["thread"]["pullRequests"][0]["number"], 42)
