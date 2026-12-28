"""One read-only T3 MCP operation per Chrome native messaging port."""
import base64
import hashlib
import json
import secrets
import struct
import sys
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

NAME = "com.callmemorgan.t3code_pr_links_mcp"
EXTENSION = "chrome-extension://bdjdijcodngjbkggknipjfccihmadpln/"
VERSION = "2025-06-18"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def post(url, data, headers=None):
    body = json.dumps(data).encode() if isinstance(data, dict) else data
    request = Request(url, body, {"Content-Type": "application/json", **(headers or {})})
    with build_opener(NoRedirect).open(request, timeout=15) as response:
        raw = response.read(8_388_609)
        if len(raw) > 8_388_608:
            raise ValueError()
        if response.headers.get_content_type() == "text/event-stream":
            for event in raw.replace(b"\r\n", b"\n").split(b"\n\n"):
                payload = b"\n".join(line[5:].lstrip() for line in event.splitlines() if line.startswith(b"data:"))
                if payload:
                    message = json.loads(payload)
                    if message.get("id") == data.get("id"):
                        return message, response.headers
            raise ValueError()
        return json.loads(raw) if raw else {}, response.headers


def authorize(endpoint):
    origin = endpoint[:-4]
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")

    class Callback(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            url = urlsplit(self.path)
            params = parse_qs(url.query)
            if url.path != "/callback" or params.get("state") != [state]:
                self.send_error(400)
                return
            self.server.code = params.get("code", [""])[0]
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(b"Return to T3Code PR Links settings to check the connection.")

    with HTTPServer(("127.0.0.1", 0), Callback) as server:
        redirect = f"http://127.0.0.1:{server.server_port}/callback"
        registration, _ = post(origin + "/oauth/mcp/register", {
            "client_name": "T3Code PR Links", "redirect_uris": [redirect],
            "token_endpoint_auth_method": "none", "grant_types": ["authorization_code"],
        })
        common = dict(client_id=registration["client_id"], redirect_uri=redirect, resource=endpoint)
        query = urlencode(dict(common, response_type="code", state=state, scope="orchestration:read",
                               code_challenge=challenge, code_challenge_method="S256"))
        if not webbrowser.open(origin + "/oauth/mcp/authorize?" + query):
            raise ValueError()
        server.timeout = 1
        server.code = None
        deadline = time.monotonic() + 180
        while server.code is None and time.monotonic() < deadline:
            server.handle_request()
        if not server.code:
            raise ValueError()
    grant, _ = post(origin + "/oauth/mcp/token", urlencode(dict(
        common, grant_type="authorization_code", code=server.code, code_verifier=verifier
    )).encode(), {"Content-Type": "application/x-www-form-urlencoded"})
    if grant.get("scope") != "orchestration:read" or grant.get("token_type") != "Bearer":
        raise ValueError()
    return grant["access_token"], grant["expires_in"]


class Session:
    def __init__(self, endpoint, token):
        self.endpoint = endpoint
        self.headers = {"Authorization": "Bearer " + token, "Accept": "application/json, text/event-stream"}
        self.sequence = 0
        result, headers = self.request("initialize", {
            "protocolVersion": VERSION, "capabilities": {},
            "clientInfo": {"name": "T3Code PR Links", "version": "1"},
        })
        self.headers["MCP-Protocol-Version"] = result["protocolVersion"]
        if headers.get("mcp-session-id"):
            self.headers["MCP-Session-Id"] = headers["mcp-session-id"]
        post(endpoint, {"jsonrpc": "2.0", "method": "notifications/initialized"}, self.headers)

    def request(self, method, params):
        self.sequence += 1
        message, headers = post(self.endpoint, {
            "jsonrpc": "2.0", "id": self.sequence, "method": method, "params": params,
        }, self.headers)
        if message.get("id") != self.sequence or "error" in message:
            raise ValueError()
        return message["result"], headers

    def call(self, name, **args):
        result, _ = self.request("tools/call", {"name": name, "arguments": args})
        if result.get("isError"):
            raise ValueError()
        if "structuredContent" in result:
            return result["structuredContent"]
        return json.loads("".join(part.get("text", "") for part in result["content"]))

    def pages(self, name, key, **args):
        seen = set()
        for _ in range(100):
            page = self.call(name, **args)
            yield from page[key]
            cursor = page["nextCursor"]
            if cursor is None:
                return
            if cursor in seen:
                break
            seen.add(cursor)
            args["cursor"] = cursor
        raise ValueError()


def send(message):
    body = json.dumps(message).encode()
    if len(body) > 1_000_000:
        raise ValueError()
    sys.stdout.buffer.write(struct.pack("=I", len(body)) + body)
    sys.stdout.buffer.flush()


def threads(session, environment, target, label=None):
    complete = True
    for row in session.pages("t3_thread_list", "threads", allProjects=True, includeSubagents=True,
                             limit=100, **target):
        links = row.get("pullRequests")
        if links is None:
            links = [row["linkedPullRequest"]] if row.get("linkedPullRequest") else []
        # The list preview omits closed PRs and truncates large stacks.
        if (row.get("pullRequestCount") or 0) > len(links):
            try:
                links = list(session.pages("list_thread_pull_requests", "pullRequests",
                                           threadId=row["threadId"], **target))
            except Exception:
                # Keep the preview if the thread disappears or a later PR page fails.
                complete = False
        if links:
            send({"thread": {"id": row["threadId"], "environmentId": environment, "label": label,
                             "subagent": row.get("relationshipToParent") == "subagent",
                             "title": row["title"][:300], "updatedAt": row["updatedAt"],
                             "pullRequests": [{k: pr.get(k) for k in ("host", "repository", "number", "url", "source")}
                                              for pr in links]}})
    return complete


def run(message):
    endpoint = message["endpoint"]
    url = urlsplit(endpoint)
    if (url.path != "/mcp" or not url.hostname or url.username is not None or url.query or url.fragment
            or (url.scheme != "https" and not (url.scheme == "http" and url.hostname in ("127.0.0.1", "::1", "localhost")))):
        raise ValueError()
    action = message["action"]
    response = {"done": True}
    if action == "connect":
        token, expires = authorize(endpoint)
        response.update(token=token, expiresIn=expires)
    else:
        token = message["token"]
    session = Session(endpoint, token)
    identity = session.call("t3_environment_read")
    local = identity["environmentId"]
    if action != "connect" and local != message["environmentId"]:
        raise ValueError()
    response.update(environmentId=local, label=identity["label"])
    if action == "lookup":
        try:
            if not threads(session, local, {}):
                response["partial"] = True
        except Exception:
            response["partial"] = True
        if message.get("linked"):
            try:
                for peer in session.call("t3_environment_links")["links"]:
                    try:
                        remote = peer["environmentId"]
                        if not threads(session, remote, {"environmentId": remote}, peer["label"]):
                            response["partial"] = True
                    except Exception:
                        response["partial"] = True
            except Exception:
                response["partial"] = True
    send(response)


if __name__ == "__main__":
    try:
        if sys.argv[1] != EXTENSION:
            sys.exit(1)
        size, = struct.unpack("=I", sys.stdin.buffer.read(4))
        if size > 65536:
            raise ValueError()
        run(json.loads(sys.stdin.buffer.read(size)))
    except Exception:
        # Never include OAuth URLs, server response bodies or tokens in errors.
        send({"error": True})
