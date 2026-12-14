import Link from "next/link";
import { notFound } from "next/navigation";
import { randomUUID } from "node:crypto";
import { STAFF_SUBJECT_UUID } from "@/staff-api/config";
import ActionForm from "@/support/components/ActionForm";
import { referralAdmin } from "@/support/lib/referrals";
import { date, pageNumber } from "@/support/lib/presentation";
import { inviteToCode, revokeCodeAccess } from "./actions";

const states = { sending: "Skickar", invited: "Inbjuden", active: "Aktiv", revoked: "Avstängd", failed: "Utskick misslyckades" };
type Grant = {
  id: string; email: string; state: keyof typeof states; revision: number;
  changed_at: string; accepted_at: string | null;
};

export const metadata = { title: "Hantera inloggningar" };

export default async function AccessPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ page?: string }>;
}) {
  const { id } = await params;
  const admin = await referralAdmin();
  if (!admin || !STAFF_SUBJECT_UUID.test(id)) notFound();
  const page = pageNumber((await searchParams).page);
  const [code, grants] = await Promise.all([
    admin.db.from("support_referral_codes").select("company_name,referrer").eq("id", id).maybeSingle(),
    admin.db.from("support_referral_access").select("id,email,state,revision,changed_at,accepted_at", { count: "exact" })
      .eq("code_id", id).order("changed_at", { ascending: false }).order("id")
      .range((page - 1) * 25, page * 25 - 1).returns<Grant[]>(),
  ]);
  if (code.error || grants.error || grants.count === null) throw new Error("Åtkomsten kunde inte läsas.");
  if (!code.data) notFound();
  return (
    <>
      <p className="small"><Link href={`/qr-koder?kod=${id}`}>← Till QR-koden</Link></p>
      <div className="heading">
        <div>
          <p className="eyebrow">Hantera inloggningar</p>
          <h1 className="pre">{[code.data.company_name, code.data.referrer].filter(Boolean).join(" · ")}</h1>
        </div>
      </div>
      <div className="detail-grid">
        <section>
          <div className="panel">
            <h2>Bjud in till den här QR-koden</h2>
            <p className="muted">Mottagaren kan ladda ner koden och se antalet förfrågningar. Kunduppgifter och andra koder ingår inte.</p>
            <ActionForm action={inviteToCode.bind(null, id, 0)} idempotencyKey={randomUUID()} submit="Skicka inbjudan">
              <label>E-postadress
                <input type="email" name="email" autoComplete="off" maxLength={320} placeholder="namn@företag.se" required />
              </label>
            </ActionForm>
          </div>
          <div className="panel">
            <h2>Inloggningar ({grants.count})</h2>
            {grants.data.length === 0 && <p className="muted">Ingen har bjudits in än.</p>}
            {grants.data.map(grant => {
              const label = states[grant.state];
              return (
                <div className="panel" key={`${grant.id}-${grant.revision}`}>
                  <div className="row">
                    <strong className="pre">{grant.email}</strong>
                    <span className={grant.state === "active" ? "badge" : "badge urgent"}>{label}</span>
                  </div>
                  <p className="small muted">{grant.state === "invited"
                    ? "Giltig till " + date(new Date(Date.parse(grant.changed_at) + 7 * 86400000).toISOString())
                    : date(grant.state === "active" ? grant.accepted_at : grant.changed_at)}</p>
                  <div className="actions">
                    {grant.state !== "active" &&
                      <ActionForm action={inviteToCode.bind(null, id, grant.revision)} idempotencyKey={randomUUID()}
                        submit={grant.state === "revoked" ? "Bjud in igen" : "Skicka igen"}>
                        <input type="hidden" name="email" value={grant.email} />
                      </ActionForm>}
                    {grant.state !== "revoked" && grant.state !== "failed" &&
                      <ActionForm action={revokeCodeAccess.bind(null, id, grant.id, grant.revision)}
                        idempotencyKey={randomUUID()} submit={grant.state === "active" ? "Stäng av åtkomst" : "Återkalla inbjudan"} />}
                  </div>
                </div>
              );
            })}
            <div className="pager">
              {page > 1 && <Link href={`?page=${page - 1}`}>← Föregående</Link>}
              {page * 25 < grants.count && <Link href={`?page=${page + 1}`}>Nästa →</Link>}
            </div>
          </div>
        </section>
        <aside>
          <section className="panel">
            <h2>Så loggar mottagaren in</h2>
            <p>Inbjudan behöver accepteras inom sju dagar. Om mejllänken har gått ut kan mottagaren begära en ny på <Link href="/partner" target="_blank">support123.gridex.se/partner</Link>.</p>
            <p className="muted">Avstängning gäller bara den här koden. Redan utskrivna koder fungerar tills du pausar dem.</p>
          </section>
          <section className="panel">
            <h2>Intern kundtjänst</h2>
            <p>För medarbetare som ska läsa och följa upp kundförfrågningar använder du <Link href="/team">Personal</Link>. Den behörigheten är avsedd för Gridex personal.</p>
          </section>
        </aside>
      </div>
    </>
  );
}
