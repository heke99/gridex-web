"use server";

import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { FormState } from "@/support/components/ActionForm";
import { createPartnerAuthClient, createSupportRecoveryRequestClient } from "@/support/lib/session";
import { createInquiryService } from "@/support/lib/public-inquiries";
import { invitationEmail, partnerCallback } from "@/support/lib/referral-access";
import { establishEmailSession } from "@/support/lib/password-recovery";

const sent = { success: "Om du har åtkomst får du en inloggningslänk via e-post." };
const failed = { error: "Det gick inte att begära länken. Försök igen senare." };

export async function requestPartnerLink(_previous: FormState, form: FormData): Promise<FormState> {
  const email = invitationEmail(form);
  if (!email) return { error: "Ange en giltig e-postadress." };
  const h = await headers();
  const ip = h.get(process.env.VERCEL ? "x-vercel-forwarded-for" : "x-forwarded-for")?.split(",")[0] ?? "unknown";
  try {
    const db = createInquiryService();
    for (const [prefix, value, limit] of [["ip", ip, 15], ["address", email, 4]] as const) {
      const rate = await db.rpc("consume_distributed_rate_limit", {
        p_key: "qr-login-" + prefix + ":" + createHash("sha256").update(value).digest("hex"),
        p_limit: limit, p_window_seconds: 900,
      });
      if (rate.error) return failed;
      if (rate.data?.[0]?.allowed !== true) return sent;
    }

    const cutoff = new Date(Date.now() - 7 * 86400000).toISOString();
    const grants = await db.from("support_referral_access").select("id")
      .eq("email", email).or(`state.eq.active,and(state.eq.invited,changed_at.gt.${cutoff})`).limit(1);
    if (grants.error) return failed;
    if (grants.data.length) {
      const client = await createSupportRecoveryRequestClient();
      // Native, single-use email login. Only an administrator may create a grant.
      await client.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: partnerCallback } });
    }
    return sent;
  } catch {
    return failed;
  }
}

export async function acceptPartnerLink(_previous: FormState, data: FormData): Promise<FormState> {
  const client = await createPartnerAuthClient();
  const subject = await establishEmailSession(data, { authClient: async () => client }, "partner");
  if (!subject) return { error: "Länken är ogiltig eller har gått ut. Begär en ny länk." };
  const result = await createInquiryService().rpc("gridex_accept_referral_access_v1", { p_subject: subject });
  if (result.error || result.data !== true) {
    await client.auth.signOut({ scope: "local" });
    return { error: "Ingen aktiv åtkomst hittades. Be din kontakt på Gridex om en ny inbjudan." };
  }
  redirect("/partner");
}

export async function partnerSignOut() {
  const client = await createPartnerAuthClient();
  await client.auth.signOut({ scope: "local" });
  redirect("/partner");
}
