import { sseData } from "./sse.js";
import type { ChatMessage, LlmEvent, LlmProvider, LlmRequest, ToolCall } from "./types.js";

export class ProviderError extends Error {
  constructor(message: string, readonly status?: number, readonly retryable = false) { super(message); }
}

/** Retries only failures that occur BEFORE any output is streamed (so users never see duplicated text). */
export function withRetry(inner: LlmProvider, { attempts = 3, baseMs = 400 }: { attempts?: number; baseMs?: number } = {}): LlmProvider {
  return {
    name: inner.name,
    async *stream(req) {
      for (let i = 1; ; i++) {
        let started = false;
        try {
          for await (const ev of inner.stream(req)) { started = true; yield ev; }
          return;
        } catch (e) {
          const retryable = e instanceof ProviderError ? e.retryable : false;
          if (started || !retryable || i >= attempts || req.signal?.aborted) throw e;
          await new Promise((r) => setTimeout(r, baseMs * 2 ** (i - 1) + Math.random() * 100));
        }
      }
    },
  };
}

const retryableStatus = (s: number) => s === 429 || s >= 500;

async function post(url: string, headers: Record<string, string>, body: unknown, req: LlmRequest, timeoutMs: number): Promise<Response> {
  const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(req.signal ? [req.signal] : [])]);
  let res: Response;
  try { res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal }); }
  catch (e) { throw new ProviderError(`Network error: ${(e as Error).message}`, undefined, true); }
  if (!res.ok) {
    // Surface the provider's own explanation (never includes our credentials) so misconfiguration is diagnosable.
    const detail = await res.text().then((t) => { try { return (JSON.parse(t) as { error?: { message?: string } }).error?.message ?? ""; } catch { return ""; } }).catch(() => "");
    throw new ProviderError(`Provider returned ${res.status}${detail ? `: ${detail.slice(0, 240)}` : ""}`, res.status, retryableStatus(res.status));
  }
  return res;
}

/** Anthropic Messages API (streaming + tool use). Not exercised against the live API in this repo's tests. */
export function anthropicProvider(o: { apiKey: string; baseUrl?: string; timeoutMs?: number; /** Required when the key is user-scoped rather than workspace-scoped. */ workspaceId?: string }): LlmProvider {
  const toWire = (m: ChatMessage) => {
    if (m.role === "tool") return { role: "user", content: [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content }] };
    if (m.role === "assistant" && m.toolCalls?.length)
      return { role: "assistant", content: [...(m.content ? [{ type: "text", text: m.content }] : []), ...m.toolCalls.map((c) => ({ type: "tool_use", id: c.id, name: c.name, input: c.args }))] };
    return { role: m.role, content: m.content };
  };
  return {
    name: "anthropic",
    async *stream(req) {
      const res = await post(`${o.baseUrl ?? "https://api.anthropic.com"}/v1/messages`, { "x-api-key": o.apiKey, "anthropic-version": "2023-06-01", ...(o.workspaceId ? { "anthropic-workspace-id": o.workspaceId } : {}) }, {
        model: req.model, system: req.system, max_tokens: req.maxTokens, temperature: req.temperature, stream: true,
        messages: req.messages.map(toWire),
        ...(req.tools?.length ? { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
      }, req, o.timeoutMs ?? 60_000);
      let tool: { id: string; name: string; json: string } | null = null; let inTok = 0;
      for await (const d of sseData(res)) {
        let j: Record<string, any>; try { j = JSON.parse(d); } catch { continue; } // eslint-disable-line @typescript-eslint/no-explicit-any
        if (j.type === "message_start") inTok = j.message?.usage?.input_tokens ?? 0;
        else if (j.type === "content_block_start" && j.content_block?.type === "tool_use") tool = { id: j.content_block.id, name: j.content_block.name, json: "" };
        else if (j.type === "content_block_delta") {
          if (j.delta?.type === "text_delta") yield { type: "text-delta", text: j.delta.text } as LlmEvent;
          else if (j.delta?.type === "input_json_delta" && tool) tool.json += j.delta.partial_json;
        } else if (j.type === "content_block_stop" && tool) {
          let args: Record<string, unknown> = {}; try { args = tool.json ? JSON.parse(tool.json) : {}; } catch { /* invalid args surface in validation */ }
          yield { type: "tool-call", call: { id: tool.id, name: tool.name, args } }; tool = null;
        } else if (j.type === "message_delta") {
          yield { type: "usage", inputTokens: inTok, outputTokens: j.usage?.output_tokens ?? 0 };
          const r = j.delta?.stop_reason; yield { type: "finish", reason: r === "tool_use" ? "tool_use" : r === "max_tokens" ? "length" : "stop" };
        }
      }
    },
  };
}

/** OpenAI-compatible chat completions (also used for Gemini's OpenAI-compatible endpoint and self-hosted servers). */
export function openAiCompatProvider(o: { apiKey: string; baseUrl?: string; name?: string; timeoutMs?: number }): LlmProvider {
  const toWire = (m: ChatMessage) => {
    if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
    if (m.role === "assistant" && m.toolCalls?.length)
      return { role: "assistant", content: m.content || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } })) };
    return { role: m.role, content: m.content };
  };
  return {
    name: o.name ?? "openai",
    async *stream(req) {
      const res = await post(`${o.baseUrl ?? "https://api.openai.com/v1"}/chat/completions`, { authorization: `Bearer ${o.apiKey}` }, {
        model: req.model, temperature: req.temperature, max_tokens: req.maxTokens, stream: true, stream_options: { include_usage: true },
        messages: [{ role: "system", content: req.system }, ...req.messages.map(toWire)],
        ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
      }, req, o.timeoutMs ?? 60_000);
      const calls = new Map<number, { id: string; name: string; args: string }>(); let reason = "stop";
      for await (const d of sseData(res)) {
        if (d === "[DONE]") break;
        let j: Record<string, any>; try { j = JSON.parse(d); } catch { continue; } // eslint-disable-line @typescript-eslint/no-explicit-any
        const ch = j.choices?.[0];
        if (ch?.delta?.content) yield { type: "text-delta", text: ch.delta.content } as LlmEvent;
        for (const tc of ch?.delta?.tool_calls ?? []) {
          const cur = calls.get(tc.index) ?? { id: "", name: "", args: "" };
          if (tc.id) cur.id = tc.id; if (tc.function?.name) cur.name = tc.function.name; if (tc.function?.arguments) cur.args += tc.function.arguments;
          calls.set(tc.index, cur);
        }
        if (ch?.finish_reason) reason = ch.finish_reason;
        if (j.usage) yield { type: "usage", inputTokens: j.usage.prompt_tokens ?? 0, outputTokens: j.usage.completion_tokens ?? 0 };
      }
      for (const c of calls.values()) {
        let args: Record<string, unknown> = {}; try { args = c.args ? JSON.parse(c.args) : {}; } catch { /* surfaced by validation */ }
        yield { type: "tool-call", call: { id: c.id || crypto.randomUUID(), name: c.name, args } as ToolCall };
      }
      yield { type: "finish", reason: calls.size ? "tool_use" : reason === "length" ? "length" : "stop" };
    },
  };
}
