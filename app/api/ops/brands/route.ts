import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/src/db";
import { brandConfigs } from "@/src/db/schema";
import { LanguageSchema } from "@/src/domain/types";

const UpdateBrandSchema = z.object({
  brandName: z.string().min(1),
  tone: z.string().min(2).max(80),
  allowedActions: z
    .array(z.enum(["reattempt", "address_update", "prepaid", "rto"]))
    .min(1),
  allowedLanguages: z.array(LanguageSchema).min(1),
  supportContact: z.string().min(3).max(120),
});

export async function GET() {
  try {
    const db = getDb();
    const brands = await db
      .select()
      .from(brandConfigs)
      .orderBy(asc(brandConfigs.brandName));
    return Response.json({ brands });
  } catch (err) {
    console.error("[ops/brands GET] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to load brand configs" }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = UpdateBrandSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid brand config payload" }, { status: 400 });
  }

  try {
    const db = getDb();
    const { brandName, tone, allowedActions, allowedLanguages, supportContact } = parsed.data;

    const [updated] = await db
      .update(brandConfigs)
      .set({
        tone,
        allowedActions,
        allowedLanguages,
        supportContact,
        updatedAt: new Date(),
      })
      .where(eq(brandConfigs.brandName, brandName))
      .returning();

    if (!updated) {
      return Response.json({ error: `Brand ${brandName} not found` }, { status: 404 });
    }

    return Response.json({ ok: true, brand: updated });
  } catch (err) {
    console.error("[ops/brands PATCH] failed:", err instanceof Error ? err.message : "unknown");
    return Response.json({ error: "Failed to update brand config" }, { status: 500 });
  }
}
