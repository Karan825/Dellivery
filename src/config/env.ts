import { z } from "zod";

const EnvSchema = z.object({
    TMS_BASE_URL: z.url().default("https://d2fx6o52qv8n2b.cloudfront.net"),
    TMS_API_KEY: z.string().min(1, "TMS_API_KEY is required"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    GEMINI_API_KEY: z.string().min(1, "GEMINI_API_KEY is required"),
    GEMINI_MODEL: z.string().min(1).default("gemini-2.5-flash"),
    ENABLE_EVAL_HOOKS: z
        .enum(["true", "false"])
        .default("false")
        .transform((v) => v === "true"),
    ENCRYPTION_KEY: z
        .string()
        .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY must be 64 hex chars (32 bytes)"),
    TMS_WEBHOOK_SECRET: z.string().optional(),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

/** Lazy validation so `next build` in CI passes without runtime secrets. */
export function getEnv(): AppEnv {
    if (cachedEnv) return cachedEnv;
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
        const details = parsed.error.issues
            .map((i) => `- ${i.path.join(".")}: ${i.message}`)
            .join("\n");
        throw new Error(`Invalid environment configuration:\n${details}`);
    }
    cachedEnv = parsed.data;
    return cachedEnv;
}