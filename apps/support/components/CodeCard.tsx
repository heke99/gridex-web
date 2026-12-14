"use client";

import { QRCodeCanvas } from "qrcode.react";
import { useRef, useState, type ReactNode } from "react";
import type { Referral } from "@/support/lib/referrals";
import styles from "./codes.module.css";

export default function CodeCard({ code, controls, subtitle, children }: {
  code: Pick<Referral, "id" | "active" | "company_name">;
  controls?: ReactNode;
  subtitle?: string;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [notice, setNotice] = useState("");
  const url = `https://gridex.se/kontakt/${code.id}`;
  function download() {
    if (!canvas.current) return;
    const link = document.createElement("a");
    const label = code.company_name.replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 60);
    link.download = `Gridex-${label}-${code.id.slice(0, 8)}.png`;
    link.href = canvas.current.toDataURL("image/png");
    link.click();
  }

  return (
    <section className={`panel ${styles.preview}`} id="qr" aria-label="Vald QR-kod">
      {code.active && (
        <div className={styles.print}>
          <div className={styles.printTitle}>
            <strong>Gridex</strong>
            <h1>Vill du att vi hör av oss?</h1>
            <p>Skanna koden med mobilkameran och välj telefon eller e-post.</p>
          </div>
          <QRCodeCanvas ref={canvas} value={url} size={1176} level="Q" marginSize={4}
            role="img" aria-label={`QR-kod för ${code.company_name}`} />
          <p className={styles.printTitle}>Tips från {code.company_name}</p>
        </div>
      )}
      <div className={styles.details}>
        <div className="row">
          <span className={code.active ? "badge" : "badge urgent"}>{code.active ? "Aktiv" : "Pausad"}</span>
          {controls}
        </div>
        <h2>{code.company_name}</h2>
        {subtitle && <p className="muted">{subtitle}</p>}
        {code.active ? (
          <>
            <a className={styles.url} href={url} target="_blank" rel="noreferrer">{url}</a>
            <div className="actions">
              <button type="button" className="primary" onClick={download}>Ladda ner PNG</button>
              <button type="button" onClick={() => window.print()}>Skriv ut</button>
              <button type="button" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(url);
                  setNotice("Länken är kopierad.");
                } catch {
                  setNotice("Markera och kopiera länken ovan.");
                }
              }}>Kopiera länk</button>
            </div>
            <p role="status" className="small">{notice}</p>
          </>
        ) : <p className="muted">Formuläret är stängt tills Gridex aktiverar koden igen.</p>}
        {children}
      </div>
    </section>
  );
}
