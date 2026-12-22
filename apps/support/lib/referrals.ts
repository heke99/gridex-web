import "server-only";
import { StaffApiError } from "../../../lib/staff-api/client";
import { STAFF_SUBJECT_UUID } from "../../../lib/staff-api/config";
import { createInquiryService } from "./public-inquiries";
import { requireSupportSession, type SupportSession } from "./session";

export type Referral = {
  id: string;
  company_name: string;
  referrer: string;
  active: boolean;
  revision: number;
  created_at: string;
  inquiry_count: number;
};

const columns = "id,company_name,referrer,active,revision,created_at,inquiry_count";

export function hasReferralAdminRole(role: string) {
  return role === "owner" || role === "company_admin" || role === "super_admin";
}

// Resolve the current central actor on each request. The tenant login and
// the ability to read cases alone do not grant permission to manage codes.
export async function isReferralAdmin({ api, userId }: SupportSession) {
  try {
    let page = 1;
    while (true) {
      const result = await api.listUsers({ status: "active", page, page_size: 100 });
      const actor = result.data.find(user => user.user_id === userId);
      if (actor) return actor.status === "active" && hasReferralAdminRole(actor.role_key);
      if (!result.pagination.has_more || !result.data.length || page * 100 >= result.pagination.total) return false;
      page++;
    }
  } catch (error) {
    if (error instanceof StaffApiError && error.status === 403) return false;
    throw error;
  }
}

export async function referralAdmin() {
  const session = await requireSupportSession();
  if (!await isReferralAdmin(session)) return null;
  return { db: createInquiryService(), actor: session.userId, api: session.api };
}

export async function referralManager() {
  const session = await requireSupportSession();
  const isAdmin = await isReferralAdmin(session);
  const db = createInquiryService();
  if (!isAdmin) {
    const { data, error } = await db.from("support_referral_managers")
      .select("actor_id").eq("actor_id", session.userId).eq("enabled", true).maybeSingle();
    if (error) throw new Error("Behörigheten kunde inte kontrolleras.");
    if (data?.actor_id !== session.userId) return null;
  }
  return { db, actor: session.userId, isAdmin };
}

export async function referralPage(page: number, search: string, selected: string) {
  const admin = await referralManager();
  if (!admin) return null;
  let query = admin.db.from("support_referral_summary").select(columns, { count: "exact" });
  if (search) query = query.ilike("search_label", `%${search.replace(/[\\%_]/g, "\\$&")}%`);
  const result = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
    .range((page - 1) * 25, page * 25 - 1).returns<Referral[]>();
  if (result.error || result.count === null) throw new Error("QR-koderna kunde inte hämtas.");
  let featured = selected ? result.data.find(row => row.id === selected) : result.data[0];
  if (!featured && selected && STAFF_SUBJECT_UUID.test(selected)) {
    const { data, error } = await admin.db.from("support_referral_summary").select(columns)
      .eq("id", selected).maybeSingle<Referral>();
    if (error) throw new Error("QR-koden kunde inte hämtas.");
    featured = data ?? undefined;
  }
  return { items: result.data, total: result.count, featured, isAdmin: admin.isAdmin };
}
