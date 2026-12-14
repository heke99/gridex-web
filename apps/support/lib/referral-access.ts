import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { STAFF_SUBJECT_UUID } from "../../../lib/staff-api/config";
import { tenantDeliveryPorts } from "./tenant-delivery";

export const partnerCallback = "https://support123.gridex.se/auth/invitation?flow=qr";

export function invitationEmail(data: FormData) {
  const value = data.get("email");
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 320 && /^[^\s@\p{Cc}]+@[^\s@\p{Cc}]+\.[^\s@\p{Cc}]+$/u.test(email) ? email : "";
}

export async function sendCodeInvitation(
  db: SupabaseClient, actor: string, code: string, revision: number, form: FormData,
) {
  const operation = form.get("idempotency_key");
  const email = invitationEmail(form);
  if (!email || typeof code !== "string" || !STAFF_SUBJECT_UUID.test(code) ||
      typeof operation !== "string" || !STAFF_SUBJECT_UUID.test(operation) ||
      !Number.isSafeInteger(revision) || revision < 0) return { error: "Kontrollera e-postadressen och försök igen." };

  const claim = await db.rpc("gridex_claim_referral_access_v1", {
    p_code: code, p_email: email, p_actor: actor, p_operation: operation, p_revision: revision,
  });
  if (claim.error) return { error: "Inbjudan kunde inte registreras. Försök igen senare." };
  if (!claim.data) return { error: "Adressen finns redan eller har nyss bjudits in. Kontrollera listan och vänta en minut innan du skickar igen." };

  // Use tenant Auth delivery only. Do not grant Staff or change passwords for
  // existing customers. A concurrent revocation wins over a late delivery.
  let subject: string | null = null;
  try {
    subject = await tenantDeliveryPorts(db).deliverAuth(email, null, partnerCallback);
  } catch {
    subject = null;
  }
  const { data, error } = await db.from("support_referral_access")
    .update({ state: subject ? "invited" : "failed", user_id: subject, revision: revision + 2 })
    .eq("id", claim.data).eq("operation_id", operation).eq("state", "sending")
    .eq("revision", revision + 1).select("id").maybeSingle();
  if (error || !data || !subject) return { error: "Inbjudan kunde inte bekräftas. Kontrollera status innan du försöker igen." };
  return { success: "Inbjudan har skickats. Mottagaren loggar in med länken i mejlet." };
}
