import { MODELS } from "@agentbase/core";
import { anthropicProvider, openAiCompatProvider, withRetry } from "./providers.js";
import { demoProvider } from "./demo.js";
import type { LlmProvider } from "./types.js";

export interface ProviderRegistry {
  /** Returns the provider for a model id, or null when that model's provider isn't configured. */
  forModel(model: string): LlmProvider | null;
  available(): { id: string; label: string; tier: string }[];
}

export function registryFromEnv(env: NodeJS.ProcessEnv = process.env, overrides: Record<string, LlmProvider> = {}): ProviderRegistry {
  const byProvider: Record<string, LlmProvider | undefined> = {
    demo: demoProvider,
    anthropic: env.ANTHROPIC_API_KEY ? withRetry(anthropicProvider({ apiKey: env.ANTHROPIC_API_KEY, baseUrl: env.ANTHROPIC_BASE_URL, workspaceId: env.ANTHROPIC_WORKSPACE_ID })) : undefined,
    openai: env.OPENAI_API_KEY ? withRetry(openAiCompatProvider({ apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL })) : undefined,
    gemini: env.GEMINI_API_KEY ? withRetry(openAiCompatProvider({ name: "gemini", apiKey: env.GEMINI_API_KEY, baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" })) : undefined,
    ...overrides,
  };
  const providerOf = (model: string) => (MODELS as Record<string, { provider: string }>)[model]?.provider;
  return {
    forModel: (m) => overrides[m] ?? byProvider[providerOf(m) ?? ""] ?? (env.CUSTOM_LLM_BASE_URL && env.CUSTOM_LLM_API_KEY && m.startsWith("custom:") ? withRetry(openAiCompatProvider({ name: "custom", apiKey: env.CUSTOM_LLM_API_KEY, baseUrl: env.CUSTOM_LLM_BASE_URL })) : null),
    available: () => Object.entries(MODELS).filter(([id]) => overrides[id] ?? byProvider[(MODELS as Record<string, { provider: string }>)[id]!.provider]).map(([id, m]) => ({ id, label: m.label, tier: m.tier })),
  };
}

/** One-shot text completion through the registry (used by Backstage helpers). Returns null if the model is unavailable or is the demo model. */
export async function completeText(providers: ProviderRegistry, model: string, system: string, user: string, maxTokens = 500): Promise<string | null> {
  const provider = providers.forModel(model);
  if (!provider || provider.name === "demo") return null;
  let out = "";
  for await (const ev of provider.stream({ model, system, messages: [{ role: "user", content: user }], temperature: 0.2, maxTokens })) if (ev.type === "text-delta") out += ev.text;
  return out.trim() || null;
}
