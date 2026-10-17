export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface ChatMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  /** assistant turns that requested tools */
  toolCalls?: ToolCall[];
  /** tool turns: which call this answers */
  toolCallId?: string;
  name?: string;
}
export interface ToolDef { name: string; description: string; parameters: Record<string, unknown> }

export type LlmEvent =
  | { type: "text-delta"; text: string }
  | { type: "tool-call"; call: ToolCall }
  | { type: "usage"; inputTokens: number; outputTokens: number }
  | { type: "finish"; reason: "stop" | "tool_use" | "length" | "other" };

export interface LlmRequest {
  model: string; system: string; messages: ChatMessage[]; tools?: ToolDef[];
  temperature: number; maxTokens: number; signal?: AbortSignal;
}
export interface LlmProvider { readonly name: string; stream(req: LlmRequest): AsyncIterable<LlmEvent> }
