import { randomUUID } from "node:crypto";
import Link from "next/link";
import type { Metadata } from "next";
import { Suspense } from "react";
import FaqJsonLd from "@/components/seo/FaqJsonLd";
import {
  getOpsClientStatus,
  isOpsError,
} from "@/lib/ops/client";
import { loadWebsitePublicContractFeed, logWebsitePublicContractFeedError, type WebsitePublicContractCard } from "@/lib/website/publicContractFeed";
import { CUSTOMER_CATALOG_PAUSED_NOTICE } from "@/lib/website/customerFacingCopy";
import { customerTypeLabel } from "@/lib/website/customerType";
import { faqByIds } from "@/lib/content/faq";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Elavtal – jämför rörligt, portfölj och fastpris",
  description:
    "Jämför Gridex elavtal: rörligt elpris, portföljavtal och fastpris. Se aktuella priser och villkor innan du går vidare.",
  alternates: { canonical: "https://gridex.se/elavtal" },
};

function ContractCard({ contract, display, signupEnabled, stale }: WebsitePublicContractCard & {
  signupEnabled: boolean;
  stale: boolean;
}) {
  const label = customerTypeLabel(contract.customer_types);
  const canSign = signupEnabled && display.onlineReady;

  return (
    <article className="flex flex-col justify-between rounded-3xl border border-white/10 bg-[#0B0F17] p-8 transition hover:border-cyan-500/30">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-white">
                {display.headline}
              </h2>
              {contract.badge_text ? (
                <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-[10px] text-cyan-200">
                  {contract.badge_text}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-sm text-gray-400">{display.typeLabel}</p>
          </div>
          {!stale && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[10px] text-emerald-200">
              Aktuellt
            </span>
          )}
        </div>

        <p className="mt-4 rounded-2xl border border-white/10 bg-white/5 p-4 text-sm leading-6 text-gray-300">
          {display.description}
        </p>

        <dl className="mt-5 grid gap-2 text-sm text-gray-300">
          {display.rows.map((row) => (
            <div key={row.key} className="flex justify-between gap-4">
              <dt className="text-gray-500">{row.label}</dt>
              <dd className="text-right">{row.formatted}</dd>
            </div>
          ))}
        </dl>

        {canSign ? (
          <div className="mt-4 rounded-2xl border border-cyan-500/20 bg-cyan-500/10 p-4 text-xs leading-6 text-cyan-50/85">
            Din uppskattade månadskostnad beräknas först när du har angett
            adress, elområde och förbrukning.
          </div>
        ) : (
          <div className="mt-4 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs leading-6 text-amber-50/85">
            Det här avtalet kan inte tecknas online just nu. Kontakta
            kundservice så hjälper vi dig.
          </div>
        )}

        {label && <p className="mt-3 text-sm text-gray-300">{label}.</p>}

        <p className="mt-4 text-xs leading-5 text-gray-500">
          Villkor, prisinformation och eventuell fullmakt visas tydligt innan du
          tecknar.
        </p>
      </div>

      <div className="mt-6 grid gap-3">
        {canSign ? (
          <Link
            href={display.ctaHref}
            className="rounded-xl bg-cyan-500 px-5 py-3 text-center font-bold text-black transition hover:bg-cyan-400 focus:outline-none focus:ring-2 focus:ring-cyan-300/70"
          >
            Räkna pris och teckna
          </Link>
        ) : (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-5 py-3 text-center text-sm font-semibold text-amber-100">
            Kan inte tecknas online just nu
          </div>
        )}
        <Link
          href="/kundservice"
          className="rounded-xl border border-white/10 px-5 py-3 text-center text-sm text-gray-200 transition hover:border-cyan-500/40 hover:bg-white/5 focus:outline-none focus:ring-2 focus:ring-cyan-300/50"
        >
          Frågor om avtalet?
        </Link>
      </div>
    </article>
  );
}

export default function AvtalPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-14 px-6 py-12 md:py-16">
      <section aria-labelledby="verksamhet-elavtal" className="space-y-5">
        <h2 id="verksamhet-elavtal" className="text-2xl font-bold">Elavtal för företag och fastighetsägare</h2>
        <p>Se över elhandelskostnaden med ett underlag som visar årsförbrukning, påslag och fasta avgifter. Gridex hjälper er att bedöma nästa steg för verksamheten eller hyresfastigheten.</p>
        <div className="grid gap-5 md:grid-cols-2">
          <Link href="/elavtal/foretag" className="rounded-2xl border border-white/10 p-6 hover:border-cyan-500/40">
            <h3 className="text-lg font-semibold">Företag, produktion och industri</h3>
            <p className="mt-2 text-gray-400">Jämför avtalet utifrån drift, förbrukningsprofil och årskostnad. Läs om elavtal för företag →</p>
          </Link>
          <Link href="/elavtal/fastighetsagare" className="rounded-2xl border border-white/10 p-6 hover:border-cyan-500/40">
            <h3 className="text-lg font-semibold">Privata hyresvärdar och fastighetsägare</h3>
            <p className="mt-2 text-gray-400">Gå igenom fastighetselen och elhandelsavgifterna per anläggning. Läs om elavtal för fastighetsägare →</p>
          </Link>
        </div>
      </section>
      <Suspense fallback={<p role="status">Hämtar aktuella elavtal…</p>}>
        <ContractCatalogue />
      </Suspense>
    </div>
  );
}

async function ContractCatalogue() {
  const status = getOpsClientStatus();
  let cards: WebsitePublicContractCard[] = [];
  let loadError: string | null = null;
  let blockedFeed = false;
  let stale = false;
  let supportReference: string | null = null;

  if (status.configured) {
    try {
      const feed = await loadWebsitePublicContractFeed({ context: "website contracts" });
      cards = feed.cards;
      stale = feed.snapshot.stale;
      blockedFeed = feed.state === "feed_loaded_with_blocked_contracts" && feed.contracts.length === 0;
      if (blockedFeed) {
        supportReference =
          feed.snapshot.upstream_request_id ??
          feed.snapshot.upstream_correlation_id ??
          (feed.snapshot.publication_revision !== null
            ? `PUB-${feed.snapshot.publication_revision}`
            : randomUUID().slice(0, 8).toUpperCase());
      }
    } catch (error) {
      logWebsitePublicContractFeedError("website contracts", error);
      loadError = "Kunde inte hämta aktuella elavtal.";
      supportReference = isOpsError(error)
        ? error.requestId ?? error.correlationId ?? randomUUID().slice(0, 8).toUpperCase()
        : randomUUID().slice(0, 8).toUpperCase();
    }
  } else {
    loadError = "Aktuella elavtal kan inte hämtas just nu.";
    supportReference = "INTEGRATION";
  }

  const signupEnabled = status.configured && status.liveSignupEnabled && !stale && !loadError && !blockedFeed;
  const faqItems = faqByIds(['avtalsskillnad', 'vad-ingar', 'prisbegrepp']);

  return (
    <>
      <FaqJsonLd items={faqItems} />
      <section className="relative overflow-hidden rounded-3xl border border-white/10 bg-[#0B0F17] p-8 md:p-12">
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-cyan-500/10 blur-[120px]" />

        <div className="relative grid gap-8 md:grid-cols-[1.2fr_0.8fr] md:items-center">
          <div className="space-y-5">
            <div className="inline-flex rounded-full border border-cyan-500/20 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-300">
              Jämför elavtal • Tydliga villkor • Aktuella priser
            </div>

            <div>
              <h1 className="text-4xl font-bold tracking-tight text-white md:text-5xl">
                Hitta rätt elavtal
                <br />
                för dig
              </h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-gray-300 md:text-lg">
                Jämför rörligt, portfölj och fastpris på ett sätt som är lätt
                att förstå. Här ser du våra aktuella elavtal och villkor innan
                du går vidare med din teckning.
              </p>
            </div>

            <div className="flex flex-col gap-3 sm:flex-row">
              {signupEnabled && (
                <Link
                  href="/teckna-avtal"
                  className="rounded-xl bg-cyan-500 px-6 py-3 text-center font-bold text-black transition hover:bg-cyan-400"
                >
                  Teckna elavtal
                </Link>
              )}
              <Link
                href="/kundservice"
                className="rounded-xl border border-white/10 px-6 py-3 text-center text-gray-200 transition hover:border-cyan-500/40 hover:bg-white/5"
              >
                Få hjälp att välja
              </Link>
            </div>
          </div>

          <div className="grid gap-4">
            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <div className="text-sm font-semibold text-white">
                Aktuella villkor
              </div>
              <p className="mt-1 text-sm text-gray-400">
                Här ser du våra aktuella elavtal, priser och villkor.
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <div className="text-sm font-semibold text-white">
                Flera avtalsformer
              </div>
              <p className="mt-1 text-sm text-gray-400">
                Välj det upplägg som passar din vardag, din förbrukning och din
                risknivå.
              </p>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
              <div className="text-sm font-semibold text-white">
                Enkel teckning
              </div>
              <p className="mt-1 text-sm text-gray-400">
                När du hittat rätt avtal går du vidare till teckningsflödet.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-white/10 bg-gray-950 p-5">
          <div className="text-sm font-semibold text-white">Rörligt elpris</div>
          <p className="mt-2 text-sm text-gray-400">
            För dig som vill följa marknadspriset och ha ett avtal som rör sig
            med elmarknaden.
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-gray-950 p-5">
          <div className="text-sm font-semibold text-white">Portföljavtal</div>
          <p className="mt-2 text-sm text-gray-400">
            För dig som vill ha en mer aktiv prissättning med fokus på balans
            mellan risk och stabilitet.
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-gray-950 p-5">
          <div className="text-sm font-semibold text-white">Fastpris</div>
          <p className="mt-2 text-sm text-gray-400">
            För dig som vill ha mer förutsägbarhet och enklare planering av
            elkostnaden.
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-gray-950 p-5">
          <div className="text-sm font-semibold text-white">Mixavtal</div>
          <p className="mt-2 text-sm text-gray-400">
            För dig som vill kombinera rörligt marknadspris med en förvaltad
            prisandel.
          </p>
        </div>
      </section>

      <section className="space-y-6">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-bold text-white">Våra elavtal</h2>
          <p className="mt-3 text-gray-400">
            Här ser du fasta villkor och avgifter. Din beräknade månadskostnad
            visas när du har angett adress, elområde och förbrukning.
          </p>
        </div>

        {loadError ? (
          <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-8">
            <div className="text-lg font-semibold text-amber-100">
              Avtalen kan inte laddas just nu
            </div>
            <p className="mt-2 max-w-2xl text-sm text-amber-50/80">
              {loadError} Teckning är därför tillfälligt pausad.
            </p>
            {supportReference ? (
              <p className="mt-3 text-xs text-amber-100/70">
                Supportreferens: {supportReference}
              </p>
            ) : null}
          </div>
        ) : null}

        {!loadError && blockedFeed ? (
          <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-8">
            <div className="text-lg font-semibold text-amber-100">
              Publicerade avtal kan inte visas just nu
            </div>
            <p className="mt-2 max-w-2xl text-sm text-amber-50/80">
              Ett eller flera avtal stoppades av en teknisk kontraktskontroll. Teckning är tillfälligt pausad.
            </p>
            {supportReference ? (
              <p className="mt-3 text-xs text-amber-100/70">Supportreferens: {supportReference}</p>
            ) : null}
          </div>
        ) : null}

        {stale && !blockedFeed && (
          <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-6 text-amber-100">
            <p className="font-semibold">{CUSTOMER_CATALOG_PAUSED_NOTICE}</p>
            {cards.length > 0 && <p className="mt-2 text-sm">Här visas senast bekräftade uppgifter.</p>}
          </div>
        )}

        {!loadError && !blockedFeed && !stale && cards.length === 0 ? (
          <div className="rounded-3xl border border-white/10 bg-[#0B0F17] p-8">
            <div className="text-lg font-semibold text-white">
              Inga elavtal finns att visa just nu
            </div>
            <p className="mt-2 max-w-2xl text-sm text-gray-400">
              När nya avtal finns tillgängliga visas de här.
            </p>
          </div>
        ) : null}

        {cards.length > 0 ? (
          <div className="grid gap-6 md:grid-cols-3">
            {cards.map(({ contract, display }) => (
              <ContractCard
                key={contract.offer_reference}
                contract={contract}
                display={display}
                signupEnabled={signupEnabled}
                stale={stale}
              />
            ))}
          </div>
        ) : null}
      </section>

      <section className="rounded-3xl border border-white/10 bg-gray-950 p-6 md:p-8">
        <h2 className="text-2xl font-bold text-white">Vanliga frågor</h2>
        <div className="mt-6 space-y-4">
          {faqItems.map((item) => (
            <details
              key={item.question}
              className="rounded-2xl border border-white/10 bg-white/5 p-4"
            >
              <summary className="cursor-pointer text-sm font-semibold text-white focus:outline-none focus:ring-2 focus:ring-cyan-500/40">
                {item.question}
              </summary>
              <p className="mt-3 text-sm leading-6 text-gray-300">
                {item.answer}
              </p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
