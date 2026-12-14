import Image from "next/image";
import Link from "next/link";
import ActionForm from "@/support/components/ActionForm";
import CodeCard from "@/support/components/CodeCard";
import styles from "@/support/components/codes.module.css";
import { createPartnerAuthClient } from "@/support/lib/session";
import { pageNumber } from "@/support/lib/presentation";
import type { Referral } from "@/support/lib/referrals";
import { partnerSignOut, requestPartnerLink } from "./actions";

export const metadata = { title: "Mina QR-koder" };
type SharedCode = Pick<Referral, "id" | "active" | "company_name" | "inquiry_count">;

export default async function PartnerPortal({ searchParams }: {
  searchParams: Promise<{ kod?: string; page?: string }>;
}) {
  const client = await createPartnerAuthClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return (
    <main className="staff-login">
      <section className="staff-login-card">
        <Image src="/brand/gridex-logo.svg" alt="Gridex" width={160} height={48} priority />
        <h1>Logga in till dina QR-koder</h1>
        <p className="muted">Ange adressen som Gridex bjöd in. Du får en engångslänk via e-post.</p>
        <ActionForm action={requestPartnerLink} submit="Skicka inloggningslänk" idempotencyKey="partner-login">
          <label>E-postadress
            <input name="email" type="email" autoComplete="email" maxLength={320} required />
          </label>
        </ActionForm>
      </section>
    </main>
  );

  const search = await searchParams;
  const page = pageNumber(search.page);
  // Scoped by auth.uid() in Postgres. Never pass a browser-selected subject or
  // fetch the staff summary, invitations or customer tickets for this page.
  const result = await client.rpc("gridex_my_referral_codes_v1")
    .range((page - 1) * 25, page * 25);
  if (result.error || !Array.isArray(result.data)) throw new Error("Dina QR-koder kunde inte läsas.");
  const codes: SharedCode[] = result.data.slice(0, 25);
  const selected = codes.find(code => code.id === search.kod) ?? codes[0];
  return (
    <main className={`workspace ${styles.page}`} style={{ maxWidth: 880 }}>
      <div className="heading">
        <div>
          <p className="eyebrow">Gridex</p>
          <h1>Mina QR-koder</h1>
          <p className="muted pre">{user.email}</p>
        </div>
        <form action={partnerSignOut}><button>Logga ut</button></form>
      </div>
      {(codes.length > 1 || page > 1) && (
        <div className="panel">
          <h2>Välj kod</h2>
          {codes.map(code => (
            <p key={code.id}>
              <Link prefetch={false} href={`/partner?page=${page}&kod=${code.id}#qr`} className="pre">
                {code.company_name} · {code.id.slice(0, 8)}
              </Link>
            </p>
          ))}
          <div className="pager">
            {page > 1 && <Link href={`/partner?page=${page-1}`}>← Föregående</Link>}
            {result.data.length > 25 && <Link href={`/partner?page=${page+1}`}>Nästa →</Link>}
          </div>
        </div>
      )}
      <div className={styles.partner}>
        {selected ? (
          <CodeCard key={selected.id} code={selected}>
            <p><strong>{selected.inquiry_count}</strong> {selected.inquiry_count === 1 ? "kontaktförfrågan" : "kontaktförfrågningar"}</p>
          </CodeCard>
        ) : <p className="panel">Du har inga koder att visa här. Kontakta Gridex om du saknar en kod.</p>}
      </div>
    </main>
  );
}
