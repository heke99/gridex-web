"use client";

import Link from "next/link";
import CodeCard from "@/support/components/CodeCard";
import { useActionState } from "react";
import type { Referral } from "@/support/lib/referrals";
import { setReferralActive } from "./actions";
import styles from "@/support/components/codes.module.css";

export default function Preview({ code, isAdmin }: { code: Referral; isAdmin: boolean }) {
  const [result, toggle, pending] = useActionState(
    setReferralActive.bind(null, code.id, code.revision, !code.active), {},
  );
  return (
    <CodeCard code={code} subtitle={code.referrer} controls={
      <form action={toggle}>
        <button type="submit" className={styles.toggle} disabled={pending}>
          {pending ? "Sparar…" : code.active ? "Pausa koden" : "Aktivera igen"}
        </button>
      </form>
    }>
      {result.error && <p className="alert" role="alert">{result.error}</p>}
      {isAdmin && <p><Link href={`/qr-koder/${code.id}`} prefetch={false}>Hantera inloggningar →</Link></p>}
      <Link prefetch={false} href={`/contact-requests?referral=${code.id}`}>
        Visa {code.inquiry_count} {code.inquiry_count === 1 ? "förfrågan" : "förfrågningar"} →
      </Link>
    </CodeCard>
  );
}
