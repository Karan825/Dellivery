import {
    AgentDecisionSchema,
    PROMPT_VERSION,
    buildSystemPrompt,
    buildUserPrompt,
    type AgentDecision,
    type PromptContext,
} from "./prompts/v1";

const USD_TO_INR = 90;

// Approximate published rates per 1M tokens (USD); update if you switch models.
const PRICING_PER_1M_USD: Record<string, { input: number; output: number }> = {
    "gemini-2.5-flash": { input: 0.3, output: 2.5 },
    "gemini-2.0-flash": { input: 0.1, output: 0.4 },
};
const DEFAULT_PRICING = { input: 0.3, output: 2.5 };

export interface LlmTurnResult {
    decision: AgentDecision;
    promptVersion: string;
    model: string;
    inputTokens: number;
    outputTokens: number;
    costInr: number;
    latencyMs: number;
}

export interface GeminiClientOptions {
    apiKey: string;
    model?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
}

/** Calculates INR cost from input + output (including thinking) tokens. */
export function calculateCostInr(
    model: string,
    inputTokens: number,
    outputTokens: number
): number {
    const rate = PRICING_PER_1M_USD[model] ?? DEFAULT_PRICING;
    const usd =
        (inputTokens / 1_000_000) * rate.input +
        (outputTokens / 1_000_000) * rate.output;
    return Number((usd * USD_TO_INR).toFixed(6));
}

interface GeminiResponseJson {
    candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
    }>;
    usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
    };
}

export class GeminiAgentClient {
    private readonly apiKey: string;
    private readonly model: string;
    private readonly timeoutMs: number;
    private readonly fetchImpl: typeof fetch;

    constructor(options: GeminiClientOptions) {
        if (!options.apiKey.trim()) {
            throw new Error("GeminiAgentClient requires a non-empty apiKey");
        }
        this.apiKey = options.apiKey.trim();
        this.model = options.model ?? "gemini-2.5-flash";
        this.timeoutMs = options.timeoutMs ?? 12_000;
        this.fetchImpl = options.fetchImpl ?? fetch;
    }

    /** Calls Gemini once (retries once on malformed JSON) and returns validated decision + ₹ cost. */
    async decideTurn(ctx: PromptContext): Promise<LlmTurnResult> {
        const startMs = Date.now();
        const systemPrompt = buildSystemPrompt();
        const userPrompt = buildUserPrompt(ctx);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`;

        let totalInput = 0;
        let totalOutput = 0;
        let lastError = "Unknown Gemini error";

        for (let attempt = 0; attempt < 2; attempt++) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), this.timeoutMs);

            try {
                const res = await this.fetchImpl(url, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        "x-goog-api-key": this.apiKey,
                    },
                    body: JSON.stringify({
                        systemInstruction: { parts: [{ text: systemPrompt }] },
                        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
                        generationConfig: {
                            temperature: 0.1,
                            responseMimeType: "application/json",
                        },
                    }),
                    signal: controller.signal,
                });
                clearTimeout(timer);

                if (!res.ok) {
                    const errText = await res.text().catch(() => res.statusText);
                    lastError = `Gemini HTTP ${res.status}: ${errText.slice(0, 200)}`;
                    if (res.status >= 500 || res.status === 429) continue;
                    throw new Error(lastError);
                }

                const data = (await res.json()) as GeminiResponseJson;
                totalInput += data.usageMetadata?.promptTokenCount ?? 0;
                // Thinking tokens are billed at the output rate on Gemini 2.5 Flash.
                totalOutput +=
                    (data.usageMetadata?.candidatesTokenCount ?? 0) +
                    (data.usageMetadata?.thoughtsTokenCount ?? 0);

                const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
                const parsed = AgentDecisionSchema.safeParse(JSON.parse(rawText));

                if (!parsed.success) {
                    lastError = `Invalid Gemini JSON schema: ${parsed.error.issues[0]?.message ?? "unknown"}`;
                    continue;
                }

                return {
                    decision: parsed.data,
                    promptVersion: PROMPT_VERSION,
                    model: this.model,
                    inputTokens: totalInput,
                    outputTokens: totalOutput,
                    costInr: calculateCostInr(this.model, totalInput, totalOutput),
                    latencyMs: Date.now() - startMs,
                };
            } catch (err) {
                clearTimeout(timer);
                lastError = err instanceof Error ? err.message : "Gemini request failed";
            }
        }

        throw new Error(lastError);
    }
}