import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { hasReferralAdminRole, referralAdmin } from "@/support/lib/referrals";
import { pageNumber } from "@/support/lib/presentation";
import ActionForm from "@/support/components/ActionForm";
import { setManager } from "./actions";

export const metadata = { title: "QR-behörigheter" };

export default async function ReferralStaff({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const admin = await referralAdmin();
  if (!admin) notFound();
  const page = pageNumber((await searchParams).page);
  const users = await admin.api.listUsers({ page, page_size: 25 });
  const result = users.data.length ? await admin.db.from("support_referral_managers")
    .select("actor_id,enabled,revision").in("actor_id", users.data.map(user => user.user_id)) : { data: [], error: null };
  if (result.error) throw new Error("QR-behörigheter kunde inte hämtas.");
  return (
    <>
      <p className="small"><Link href="/qr-koder">← QR-koder</Link></p>
      <div className="heading">
        <div><p className="eyebrow">Intern åtkomst</p><h1>QR-behörigheter</h1></div>
        <Link prefetch={false} href="/team" className="button primary">Bjud in medarbetare</Link>
      </div>
      <section className="panel">
        <h2>Gridex personal</h2>
        <p>Bjud först in medarbetaren under Personal. När kontot är aktivt kan du ge personen rätt att skapa, ladda ner och pausa alla QR-koder.</p>
        <p className="muted">Bara administratörer kan dela ut åtkomst. För externa bolag väljer du i stället en kod under <Link href="/qr-koder">QR-koder</Link> och öppnar Hantera inloggningar.</p>
      </section>
      <section className="panel">
        {users.data.map(user => {
          const grant = result.data?.find(row => row.actor_id === user.user_id);
          const isAdmin = hasReferralAdminRole(user.role_key);
          const active = user.status === "active";
          return (
            <div className="row panel" key={`${user.user_id}-${grant?.revision ?? 0}`}>
              <div>
                <h3 className="pre">{user.full_name || user.email || "Medarbetare"}</h3>
                <p className="muted pre">{user.email}</p>
                <span className="badge">{!active ? "Kontot är inte aktivt" : isAdmin ? "Administratör" : grant?.enabled ? "QR-ansvarig" : "Ingen QR-behörighet"}</span>
              </div>
              {user.user_id !== admin.actor && !isAdmin && (active || grant?.enabled) && (
                <ActionForm action={setManager.bind(null, user.user_id, page, grant?.revision ?? 0, !grant?.enabled)}
                  idempotencyKey={randomUUID()} submit={grant?.enabled ? "Ta bort QR-behörighet" : "Ge QR-behörighet"} />
              )}
            </div>
          );
        })}
        <div className="pager">
          {page > 1 && <Link href={`?page=${page - 1}`}>← Föregående</Link>}
          {users.pagination.has_more && <Link href={`?page=${page + 1}`}>Nästa →</Link>}
        </div>
      </section>
    </>
  );
}
