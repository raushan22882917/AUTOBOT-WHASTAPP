import { z } from "zod";

export const MODELS = {
  "demo-extractive": { provider: "demo", tier: "economy", label: "Demo (extractive, no API key)" },
  "claude-haiku-5-5": { provider: "anthropic", tier: "economy", label: "Claude Haiku 5.5" },
  "claude-sonnet-5-5": { provider: "anthropic", tier: "standard", label: "Claude Sonnet 5.5" },
  "claude-opus-5-5": { provider: "anthropic", tier: "premium", label: "Claude Opus 5.5" },
  "gpt-4o-mini": { provider: "openai", tier: "economy", label: "GPT-4o mini" },
  "gpt-4o": { provider: "openai", tier: "standard", label: "GPT-4o" },
  "gemini-2.0-flash": { provider: "gemini", tier: "economy", label: "Gemini 2.0 Flash" },
} as const;
export type ModelId = keyof typeof MODELS;
export const CREDITS_PER_TURN = { economy: 1, standard: 3, premium: 10 } as const;

export const HandoffRules = z.object({
  onUserRequest: z.boolean().default(true),
  onNoMatch: z.boolean().default(false),
  onNegativeSentiment: z.boolean().default(false),
  keywords: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  onActionFailure: z.boolean().default(true),
  slaFirstResponseMinutes: z.number().int().min(1).max(10080).default(15),
});

export const Profile = z.object({
  businessName: z.string().trim().max(120).default(""),
  website: z.string().trim().max(300).default(""),
  description: z.string().trim().max(1500).default(""),
  industry: z.string().trim().max(80).default(""),
  supportEmail: z.string().trim().max(200).default(""),
  supportPhone: z.string().trim().max(40).default(""),
});

export const AgentConfig = z.object({
  /** Business details collected during onboarding (also used to pre-fill instructions and the fallback message). */
  profile: Profile.default({}),
  instructions: z.string().max(20000).default(""),
  tone: z.enum(["friendly", "professional", "concise", "playful"]).default("friendly"),
  languages: z.array(z.string().min(2).max(10)).max(10).default(["en"]),
  model: z.string().max(80).default("demo-extractive"),
  fallbackModel: z.string().max(80).nullable().default(null),
  temperature: z.number().min(0).max(1).default(0.2),
  maxResponseTokens: z.number().int().min(64).max(4096).default(800),
  guardrails: z.array(z.string().trim().min(1).max(500)).max(50).default([]),
  greeting: z.string().max(500).default("Hi! How can I help you today?"),
  suggestedQuestions: z.array(z.string().trim().min(1).max(200)).max(6).default([]),
  fallbackMessage: z.string().max(1000).default("I don't have enough information to answer that. Would you like me to connect you with a person?"),
  /** Optional per-agent monthly credit ceiling (cost control). */
  monthlyCreditCap: z.number().int().min(1).nullable().default(null),
  enableInteractiveUi: z.boolean().default(false),
  minSimilarity: z.number().min(0).max(1).default(0.2),
  avatarUrl: z.string().url().max(500).nullable().default(null),
  handoff: HandoffRules.default({}),
  businessHours: z.object({ timezone: z.string().max(60).default("Asia/Kolkata"), days: z.array(z.number().int().min(0).max(6)), start: z.string().regex(/^\d\d:\d\d$/), end: z.string().regex(/^\d\d:\d\d$/) }).nullable().default(null),
  theme: z.object({ primary: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#111111"), position: z.enum(["right", "left"]).default("right"), title: z.string().max(60).default("Chat with us"), dark: z.boolean().default(false) }).default({}),
  allowedOrigins: z.array(z.string().max(200)).max(20).default([]),
});
export type AgentConfig = z.infer<typeof AgentConfig>;
export const defaultAgentConfig = (): AgentConfig => AgentConfig.parse({});
