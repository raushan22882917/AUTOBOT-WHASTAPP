"""Small, dependency-free client for the Agentbase REST API (hand-written; keep in sync with /openapi.json)."""
from __future__ import annotations

import hashlib
import hmac
import json
import time
import urllib.error
import urllib.request
from typing import Any, Dict, Iterator, Optional


class AgentbaseError(Exception):
    def __init__(self, status: int, code: str, message: str, request_id: Optional[str] = None):
        super().__init__(f"{status} {code}: {message}")
        self.status, self.code, self.message, self.request_id = status, code, message, request_id


class Agentbase:
    def __init__(self, api_key: str, workspace_id: str, base_url: str = "https://api.agentbase.dev", timeout: float = 60.0):
        self._key, self._ws, self._base, self._timeout = api_key, workspace_id, base_url.rstrip("/"), timeout

    # -- transport -------------------------------------------------------------------------
    def _request(self, method: str, path: str, body: Any = None, idempotency_key: Optional[str] = None):
        headers = {"authorization": f"Bearer {self._key}"}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            headers["content-type"] = "application/json"
        if idempotency_key:
            headers["idempotency-key"] = idempotency_key
        req = urllib.request.Request(f"{self._base}/v1/workspaces/{self._ws}{path}", data=data, method=method, headers=headers)
        try:
            return urllib.request.urlopen(req, timeout=self._timeout)
        except urllib.error.HTTPError as e:
            try:
                err = json.loads(e.read().decode()).get("error", {})
            except Exception:
                err = {}
            raise AgentbaseError(e.code, err.get("code", "unknown"), err.get("message", e.reason), err.get("request_id")) from None

    def _json(self, method: str, path: str, body: Any = None, idempotency_key: Optional[str] = None) -> Any:
        with self._request(method, path, body, idempotency_key) as r:
            raw = r.read()
            return json.loads(raw) if raw else None

    # -- agents ----------------------------------------------------------------------------
    def list_agents(self, limit: int = 20, cursor: Optional[str] = None) -> Dict[str, Any]:
        q = f"?limit={limit}" + (f"&cursor={cursor}" if cursor else "")
        return self._json("GET", f"/agents{q}")

    def create_agent(self, name: str, instructions: str = "", idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        return self._json("POST", "/agents", {"name": name, "instructions": instructions}, idempotency_key)["agent"]

    def get_agent(self, agent_id: str) -> Dict[str, Any]:
        return self._json("GET", f"/agents/{agent_id}")["agent"]

    # -- knowledge -------------------------------------------------------------------------
    def add_text_source(self, agent_id: str, title: str, text: str) -> Dict[str, Any]:
        return self._json("POST", f"/agents/{agent_id}/sources", {"type": "text", "title": title, "text": text})["source"]

    def add_url_source(self, agent_id: str, url: str, crawl: bool = False, max_pages: int = 25) -> Dict[str, Any]:
        body = {"type": "crawl", "url": url, "maxPages": max_pages} if crawl else {"type": "url", "url": url}
        return self._json("POST", f"/agents/{agent_id}/sources", body)["source"]

    def get_source(self, agent_id: str, source_id: str) -> Dict[str, Any]:
        return self._json("GET", f"/agents/{agent_id}/sources/{source_id}")["source"]

    def wait_until_ready(self, agent_id: str, source_id: str, timeout: float = 120.0, interval: float = 1.0) -> Dict[str, Any]:
        deadline = time.time() + timeout
        while True:
            s = self.get_source(agent_id, source_id)
            if s["status"] == "ready":
                return s
            if s["status"] == "failed":
                raise AgentbaseError(422, "ingestion_failed", s.get("error") or "Ingestion failed")
            if time.time() > deadline:
                raise AgentbaseError(408, "timeout", "Timed out waiting for source")
            time.sleep(interval)

    # -- chat ------------------------------------------------------------------------------
    def chat(self, agent_id: str, message: str, conversation_id: Optional[str] = None) -> Dict[str, Any]:
        body: Dict[str, Any] = {"message": message}
        if conversation_id:
            body["conversation_id"] = conversation_id
        return self._json("POST", f"/agents/{agent_id}/chat", body)

    def chat_stream(self, agent_id: str, message: str, conversation_id: Optional[str] = None) -> Iterator[Dict[str, Any]]:
        body: Dict[str, Any] = {"message": message, "stream": True}
        if conversation_id:
            body["conversation_id"] = conversation_id
        with self._request("POST", f"/agents/{agent_id}/chat", body) as r:
            event, data = None, None
            for raw in r:
                line = raw.decode().rstrip("\n")
                if line.startswith("event:"):
                    event = line[6:].strip()
                elif line.startswith("data:"):
                    data = line[5:].strip()
                elif line == "" and event and data is not None:
                    yield {"type": event, **json.loads(data)}
                    event, data = None, None

    # -- conversations / misc --------------------------------------------------------------
    def conversation_messages(self, conversation_id: str) -> list:
        return self._json("GET", f"/conversations/{conversation_id}/messages")["data"]

    def feedback(self, message_id: str, rating: int, comment: Optional[str] = None) -> None:
        self._json("POST", f"/messages/{message_id}/feedback", {"rating": rating, **({"comment": comment} if comment else {})})

    def usage(self) -> Dict[str, Any]:
        return self._json("GET", "/usage")


def verify_webhook(secret: str, raw_body: str, header: str, tolerance_s: int = 300, now: Optional[float] = None) -> bool:
    """Verify `X-Agentbase-Signature: t=<ts>,v1=<hmac sha256 of "<ts>.<body>">`."""
    parts = dict(p.split("=", 1) for p in header.split(",") if "=" in p)
    try:
        ts = int(parts["t"])
    except (KeyError, ValueError):
        return False
    if abs((now if now is not None else time.time()) - ts) > tolerance_s or "v1" not in parts:
        return False
    want = hmac.new(secret.encode(), f"{ts}.{raw_body}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, parts["v1"])
