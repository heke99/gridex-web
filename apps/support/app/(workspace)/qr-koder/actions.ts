"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { STAFF_SUBJECT_UUID } from "@/staff-api/config";
import { referralManager } from "@/support/lib/referrals";
import type { FormState } from "@/support/components/ActionForm";

const denied = { error: "Du saknar behörighet att hantera QR-koder." };

function field(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === "string" ? value.trim().replace(/\s+/gu, " ") : "";
}

export async function createReferral(_previous: FormState, data: FormData): Promise<FormState> {
  const admin = await referralManager();
  if (!admin) return denied;
  const company = field(data, "company");
  const person = field(data, "referrer");
  if (!company || company.length > 120 || person.length > 100 || /\p{Cc}/u.test(company + person)) {
    return { error: "Kontrollera bolagsnamnet och den eventuella hänvisaren." };
  }
  // The normalized pair is the unique business key, even across browser tabs.
  const { data: id, error } = await admin.db.rpc("gridex_register_referral_v1", {
    p_company: company, p_referrer: person, p_actor: admin.actor,
  });
  if (error || typeof id !== "string" || !STAFF_SUBJECT_UUID.test(id)) {
    return { error: "Koden kunde inte skapas. Försök igen." };
  }
  revalidatePath("/qr-koder");
  redirect(`/qr-koder?kod=${id}#qr`);
}

export async function setReferralActive(
  id: string, revision: number, active: boolean,
): Promise<FormState> {
  const admin = await referralManager();
  if (!admin) return denied;
  if (typeof id !== "string" || !STAFF_SUBJECT_UUID.test(id) || typeof active !== "boolean" ||
      !Number.isSafeInteger(revision) || revision < 1) return { error: "Ogiltig QR-kod." };

  const { data, error } = await admin.db.from("support_referral_codes")
    .update({ active, revision: revision + 1, changed_by: admin.actor, changed_at: new Date().toISOString() })
    .eq("id", id).eq("active", !active).eq("revision", revision).select("id").maybeSingle();
  if (error) return { error: "Status kunde inte sparas. Försök igen." };
  if (!data) return { error: "Koden har ändrats. Ladda om sidan för att se aktuell status." };
  revalidatePath("/qr-koder");
  return { success: active ? "Koden är aktiv." : "Koden är pausad." };
}
