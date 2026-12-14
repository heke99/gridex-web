"use server";

import { revalidatePath } from "next/cache";
import { STAFF_SUBJECT_UUID } from "@/staff-api/config";
import type { FormState } from "@/support/components/ActionForm";
import { referralAdmin } from "@/support/lib/referrals";
import { sendCodeInvitation } from "@/support/lib/referral-access";

const denied = { error: "Endast administratörer kan hantera inloggningar." };

export async function inviteToCode(
  code: string, revision: number, _previous: FormState, form: FormData,
): Promise<FormState> {
  const admin = await referralAdmin();
  if (!admin) return denied;
  const result = await sendCodeInvitation(admin.db, admin.actor, code, revision, form);
  revalidatePath("/qr-koder/[id]", "page");
  return result;
}

export async function revokeCodeAccess(
  code: string, grant: string, revision: number,
): Promise<FormState> {
  const admin = await referralAdmin();
  if (!admin) return denied;
  if (![code, grant].every(id => typeof id === "string" && STAFF_SUBJECT_UUID.test(id)) ||
      !Number.isSafeInteger(revision) || revision < 1) return { error: "Ogiltig åtkomst." };
  const { data, error } = await admin.db.from("support_referral_access")
    .update({ state: "revoked", changed_at: new Date().toISOString(), changed_by: admin.actor, revision: revision + 1 })
    .eq("code_id", code).eq("id", grant).eq("revision", revision).neq("state", "revoked")
    .select("id").maybeSingle();
  if (error || !data) return { error: "Ändringen kunde inte bekräftas. Ladda om sidan och kontrollera åtkomsten." };
  revalidatePath(`/qr-koder/${code}`);
  return { success: "Åtkomsten har stängts av." };
}
