"use server";

import { revalidatePath } from "next/cache";
import { hasReferralAdminRole, referralAdmin } from "@/support/lib/referrals";
import { STAFF_SUBJECT_UUID } from "@/staff-api/config";
import type { FormState } from "@/support/components/ActionForm";

export async function setManager(
  actor: string, page: number, revision: number, enabled: boolean,
): Promise<FormState> {
  const admin = await referralAdmin();
  if (!admin || typeof actor !== "string" || !STAFF_SUBJECT_UUID.test(actor) || actor === admin.actor ||
      !Number.isSafeInteger(revision) || revision < 0 || !Number.isSafeInteger(page) ||
      page < 1 || typeof enabled !== "boolean" || (!enabled && revision === 0)) {
    return { error: "Du kan inte ändra den här behörigheten." };
  }
  if (enabled) {
    const staff = await admin.api.listUsers({ page, page_size: 25 });
    if (!staff.data.some(user => user.user_id === actor && user.status === "active" && !hasReferralAdminRole(user.role_key))) {
      return { error: "Medarbetaren finns inte på den här sidan eller är inte aktiv. Uppdatera listan." };
    }
  }
  const changes = { enabled, revision: revision + 1, changed_by: admin.actor, changed_at: new Date().toISOString() };
  const table = admin.db.from("support_referral_managers");
  const mutation = revision === 0
    ? table.insert({ actor_id: actor, ...changes })
    : table.update(changes).eq("actor_id", actor).eq("revision", revision).eq("enabled", !enabled);
  const { data, error } = await mutation.select("actor_id").maybeSingle();
  if (error || !data) return { error: "Kunde inte bekräfta ändringen. Uppdatera listan och kontrollera behörigheten." };
  revalidatePath("/qr-koder/personal");
  return { success: "Behörigheten är sparad." };
}
