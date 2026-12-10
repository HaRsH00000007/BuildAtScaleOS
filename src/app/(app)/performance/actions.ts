"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertPermission, getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { otherAdminExists } from "@/lib/admins";
import { formObject, fromZod, toActionError, type ActionState } from "@/lib/actions";
import { tierFor } from "@/lib/performance";

const amendSchema = z.object({
  score: z.coerce.number({ invalid_type_error: "Enter a score" }).min(0, "0 to 100").max(100, "0 to 100"),
  reason: z.string({ required_error: "Say why the score changes" }).min(5, "Say why the score changes").max(300),
});

/** Admins amend a locked month's score; the reason, who and when show in the snapshot table. */
export async function amendSnapshot(snapshotId: string, _: ActionState, formData: FormData): Promise<ActionState> {
  try {
    await assertPermission("people.manage");
    const user = (await getCurrentUser())!;
    const snap = await db.performanceSnapshot.findUniqueOrThrow({ where: { id: snapshotId }, select: { userId: true } });
    if (snap.userId === user.id && (await otherAdminExists(user.id, "people.manage"))) return { error: "Another admin amends your own score." };
    const parsed = amendSchema.safeParse(formObject(formData));
    if (!parsed.success) return fromZod(parsed.error);
    const score = Math.round(parsed.data.score * 10) / 10;
    await db.performanceSnapshot.update({
      where: { id: snapshotId },
      data: { score, tier: tierFor(score), amendReason: parsed.data.reason, amendedById: user.id, amendedAt: new Date() },
    });
    revalidatePath("/performance");
    revalidatePath("/home");
    return {};
  } catch (err) {
    return toActionError(err);
  }
}
