import Link from "next/link";
import { randomUUID } from "node:crypto";
import { date, pageNumber } from "@/support/lib/presentation";
import { referralPage } from "@/support/lib/referrals";
import ActionForm from "@/support/components/ActionForm";
import { createReferral } from "./actions";
import Preview from "./Preview";
import styles from "@/support/components/codes.module.css";

export const metadata = { title: "QR-koder" };

export default async function ReferralCodes({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; q?: string; kod?: string }>;
}) {
  const params = await searchParams;
  const page = Math.min(pageNumber(params.page), 10000);
  const search = typeof params.q === "string" ? params.q.trim().slice(0, 120) : "";
  const selected = typeof params.kod === "string" ? params.kod : "";
  const result = await referralPage(page, search, selected);
  if (!result) return (
    <section className="panel">
      <h1>QR-koder</h1>
      <p className="alert" role="alert">Be din administratör ge dig åtkomst under QR-koder → Hantera personal.</p>
      <Link href="/contact-requests">Till kontaktförfrågningar</Link>
    </section>
  );
  const href = (number: number, id = "") => {
    const query = new URLSearchParams({ page: String(number) });
    if (search) query.set("q", search);
    if (id) query.set("kod", id);
    return `/qr-koder?${query}${id ? "#qr" : "#lista"}`;
  };
  return (
    <div className={styles.page}>
      <div className="heading">
        <div>
          <p className="eyebrow">Hänvisningar</p>
          <h1>QR-koder</h1>
          <p className="muted">Skapa en kod per bolag eller säljare och se vilka som vill bli kontaktade.</p>
        </div>
        {result.isAdmin && <Link className="button" prefetch={false} href="/qr-koder/personal">Hantera personal</Link>}
      </div>
      <div className={styles.layout}>
        <section className="panel">
          <h2>Ny QR-kod</h2>
          <ActionForm action={createReferral} idempotencyKey={randomUUID()} submit="Skapa QR-kod">
            <label>Bolagsnamn
              <input name="company" required maxLength={120} placeholder="Exempelbolaget AB" />
              <span className={styles.hint}>Visas i kundens formulär.</span>
            </label>
            <label>Person eller plats (valfritt)
              <input name="referrer" maxLength={100} placeholder="Säljare, butik eller avdelning" />
              <span className={styles.hint}>Syns bara internt. Samma uppgifter ger samma kod.</span>
            </label>
          </ActionForm>
        </section>
        {result.featured ? <Preview key={`${result.featured.id}-${result.featured.revision}`} code={result.featured} isAdmin={result.isAdmin} /> : (
          <section className={`panel ${styles.empty}`} id="qr">
            <svg width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5M3 15v5a1 1 0 0 0 1 1h5m6 0h5a1 1 0 0 0 1-1v-5M2 12h20" />
            </svg>
            <h2>{selected ? "Koden hittades inte" : "Här visas din QR-kod"}</h2>
            <p>Skapa eller välj en kod för att ladda ner den, skriva ut den eller kopiera länken.</p>
          </section>
        )}
      </div>
      <section className="panel" id="lista">
        <div className="row">
          <h2>Sparade koder ({result.total})</h2>
          <form className={styles.filters} action="/qr-koder#lista">
            <input aria-label="Sök bolag eller hänvisare" className={styles.search} name="q" maxLength={120}
              placeholder="Sök bolag eller hänvisare" defaultValue={search} />
            <button>Sök</button>
            {search && <Link href="/qr-koder#lista">Rensa</Link>}
          </form>
        </div>
        {result.items.length === 0 ? <p className="muted">{search ? "Inga koder matchar sökningen." : "Inga koder att visa."}</p> : (
          <div className="table-wrap">
            <table className={styles.list}>
              <thead>
                <tr><th>Bolag</th><th>Person eller plats</th><th>Status</th><th>Skapad</th><th>Förfrågningar</th><th /></tr>
              </thead>
              <tbody>
                {result.items.map(code => (
                  <tr key={code.id} className={code.id === result.featured?.id ? styles.current : undefined}>
                    <td><Link className="case-title" prefetch={false} href={href(page, code.id)}>{code.company_name}</Link></td>
                    <td>{code.referrer || "—"}</td>
                    <td><span className={code.active ? "badge" : "badge urgent"}>{code.active ? "Aktiv" : "Pausad"}</span></td>
                    <td className="muted small">{date(code.created_at)}</td>
                    <td><Link prefetch={false} href={`/contact-requests?referral=${code.id}`}>
                      {code.inquiry_count} <span className={styles.mobileCount}>{code.inquiry_count === 1 ? "förfrågan" : "förfrågningar"}</span>
                    </Link></td>
                    <td><Link prefetch={false} href={href(page, code.id)}>Visa kod</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="pager">
          {page > 1 && <Link className="button" href={href(page - 1)}>← Föregående</Link>}
          {page * 25 < result.total && <Link className="button" href={href(page + 1)}>Nästa →</Link>}
        </div>
      </section>
    </div>
  );
}
