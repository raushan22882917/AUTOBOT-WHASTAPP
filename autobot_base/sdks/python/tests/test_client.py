import hashlib, hmac, json, threading, time, unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

from agentbase import Agentbase, AgentbaseError, verify_webhook

CALLS = []


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):  # quiet
        pass

    def _send(self, code, body, ctype="application/json"):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code); self.send_header("content-type", ctype); self.end_headers(); self.wfile.write(raw)

    def _handle(self):
        n = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(n)) if n else None
        CALLS.append((self.command, self.path, self.headers.get("authorization"), self.headers.get("idempotency-key"), body))
        if self.headers.get("authorization") != "Bearer good":
            return self._send(401, {"error": {"code": "unauthenticated", "message": "Invalid API key", "request_id": "r1"}})
        if self.path.endswith("/agents") and self.command == "POST":
            return self._send(201, {"agent": {"id": "a1", "name": body["name"]}})
        if self.path.endswith("/chat") and body.get("stream"):
            sse = b'event: conversation\ndata: {"conversationId":"c1"}\n\nevent: text-delta\ndata: {"text":"Hi"}\n\nevent: finish\ndata: {"reason":"stop"}\n\n'
            return self._send(200, sse, "text/event-stream")
        if self.path.endswith("/chat"):
            return self._send(200, {"conversation_id": "c1", "message": {"content": "Hello"}})
        if "/sources/s1" in self.path:
            return self._send(200, {"source": {"id": "s1", "status": "ready"}})
        return self._send(404, {"error": {"code": "not_found", "message": "nope", "request_id": "r2"}})

    do_GET = do_POST = do_DELETE = _handle


class ClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.srv.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_create_agent_sends_auth_and_idempotency_key(self):
        c = Agentbase("good", "w1", self.base)
        self.assertEqual(c.create_agent("Bot", idempotency_key="k1")["id"], "a1")
        self.assertEqual(CALLS[-1][1], "/v1/workspaces/w1/agents"); self.assertEqual(CALLS[-1][2], "Bearer good"); self.assertEqual(CALLS[-1][3], "k1")

    def test_typed_errors(self):
        with self.assertRaises(AgentbaseError) as cm:
            Agentbase("bad", "w1", self.base).list_agents()
        self.assertEqual((cm.exception.status, cm.exception.code, cm.exception.request_id), (401, "unauthenticated", "r1"))

    def test_chat_and_stream(self):
        c = Agentbase("good", "w1", self.base)
        self.assertEqual(c.chat("a1", "hi")["message"]["content"], "Hello")
        self.assertEqual([e["type"] for e in c.chat_stream("a1", "hi")], ["conversation", "text-delta", "finish"])

    def test_wait_until_ready(self):
        self.assertEqual(Agentbase("good", "w1", self.base).wait_until_ready("a1", "s1", interval=0.01)["status"], "ready")

    def test_verify_webhook(self):
        body, secret, ts = '{"a":1}', "whsec_x", int(time.time())
        sig = hmac.new(secret.encode(), f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()
        self.assertTrue(verify_webhook(secret, body, f"t={ts},v1={sig}"))
        self.assertFalse(verify_webhook(secret, body + " ", f"t={ts},v1={sig}"))
        self.assertFalse(verify_webhook(secret, body, f"t={ts - 9999},v1={sig}"))
        self.assertFalse(verify_webhook(secret, body, "garbage"))


if __name__ == "__main__":
    unittest.main()
