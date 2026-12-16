import { publicMetadata } from '@/lib/seo/publicMetadata'
import type { Metadata } from 'next'
import { partnerCatalogueUrl } from '@/lib/charging/partnerCatalogue'
import { qualifiedPublicChargingPortalHref } from '@/lib/charging/publicPortal.mjs'
import styles from './page.module.css'

const linkStyle = 'inline-flex min-h-11 items-center text-[var(--gx-accent)] underline underline-offset-4'
const sectionStyle = 'mt-8 space-y-4 border-t border-[var(--gx-border)] pt-8'
const paragraphStyle = 'leading-7 text-[var(--gx-text-muted)]'

const example = `const response = await fetch(
  '${partnerCatalogueUrl}',
)
if (!response.ok) throw new Error('Erbjudandena kan inte hämtas')
const catalogue = await response.json()`

export const dynamic = 'force-dynamic'

export const metadata: Metadata = publicMetadata({
  title: 'Partner-API för ladderbjudanden',
  description: 'Läs om Gridex Laddnings publika erbjudandekatalog, OpenAPI och hur företag begär åtkomst till energiplanering.',
  alternates: { canonical: 'https://gridex.se/utvecklare' },
})

export default function ChargingDeveloperPage() {
  const companyPortal = qualifiedPublicChargingPortalHref('products')
  return (
    <div className="mx-auto max-w-6xl px-6 py-16">
      <article className={`${styles.documentation} max-w-3xl`}>
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">Partner-API för ladderbjudanden</h1>
        <p className="mt-5 max-w-2xl text-lg leading-8 text-[var(--gx-text-muted)]">Visa Gridex Laddnings publika erbjudanden i er app. Kunden hanterar sitt konto och godkänner avtal i den befintliga laddportalen.</p>
        <a className={`${linkStyle} mt-3`} href="#planering">Till energiplanering för företag</a>

        <section className={sectionStyle} aria-labelledby="catalogue-heading">
          <h2 id="catalogue-heading" className="text-2xl font-semibold">Hämta erbjudandena</h2>
          <p className={paragraphStyle}>Katalogen är publik och tillåter läsning från andra webbursprung. Lyckade GET-svar kan cachelagras i upp till 60 sekunder. Okänd partnerkod ger HTTP 404. Visa ett felmeddelande om aktuella erbjudanden inte kan hämtas.</p>
          {companyPortal
            ? <pre className="whitespace-pre-wrap break-words rounded-lg border border-[var(--gx-border)] bg-[var(--gx-surface-raised)] p-4 text-sm leading-6"><code>{example}</code></pre>
            : <p className={paragraphStyle}>Katalogen öppnar när Gridex laddportal är klar.</p>}
          <p className={paragraphStyle}>Belopp anges i öre, SEK inklusive moms. Visa pris, <code>price_condition</code> och <code>availability_reason</code> tillsammans. Visa köp som stängt när <code>purchase_available</code> är <code>false</code>. Priset för Gridex El + Laddning gäller under bekräftad rabattgrundande elleverans. Elavtalet och avgifterna faktureras separat.</p>
          <div className="flex flex-wrap gap-x-6">
            {companyPortal && <a className={linkStyle} href={partnerCatalogueUrl} referrerPolicy="no-referrer">Öppna katalogens JSON-svar</a>}
            <a className={linkStyle} href="/openapi/partner-offers-v1.json" referrerPolicy="no-referrer">OpenAPI för erbjudanden</a>
          </div>
        </section>

        <section className={sectionStyle} aria-labelledby="handoff-heading">
          <h2 id="handoff-heading" className="text-2xl font-semibold">Låt kunden fortsätta</h2>
          <p className={paragraphStyle}>Öppna katalogens <code>landing_url</code> eller <code>energy_wizard_url</code> i webbläsaren. Kampanjkoden anger källa. Kundportalen verifierar konto, rabattgrundande elleverans och avtal. Håll personuppgifter, profiler och autentiseringstoken utanför länkarna.</p>
          <div className="flex flex-wrap gap-x-6">
            <a className={linkStyle} href="/partner/gridex">Prova kundresan</a>
            <a className={linkStyle} href="/energiguide?partner=gridex" referrerPolicy="no-referrer">Öppna Energiguiden</a>
          </div>
        </section>

        <section className={sectionStyle} aria-labelledby="planering">
          <h2 id="planering" tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold">Energiplanering för godkända företag</h2>
          <p className={paragraphStyle}>Gridex granskar produktåtkomst och extern API-åtkomst separat. Extern åtkomst till kunddata kräver inloggning, en registrerad OAuth-klient, avgränsade rättigheter och kundens medgivande för berörda bilar. Styrning kräver verifierad bil, laddbox och styrmandat.</p>
          <p className={paragraphStyle}>De tidigare publika beräknings- och prisvägarna svarar med HTTP 403 (<code>PRODUCT_ACCESS_REQUIRED</code>). OpenAPI-dokumentet beskriver de stängda vägarna. Energiguidens publika kartläggning sker i webbläsaren.</p>
          <div className="flex flex-wrap gap-x-6">
            {companyPortal
              ? <a className={linkStyle} href={companyPortal} referrerPolicy="no-referrer">Begär företagsåtkomst i laddportalen</a>
              : <a className={linkStyle} href="mailto:support@gridex.se?subject=F%C3%B6retags%C3%A5tkomst">Fråga Gridex om företagsåtkomst</a>}
            <a className={linkStyle} href="/openapi/energy-planner-v1.json" referrerPolicy="no-referrer">OpenAPI för energiplanering</a>
          </div>
        </section>

        <section className={sectionStyle} aria-labelledby="access-heading">
          <h2 id="access-heading" className="text-2xl font-semibold">Partneråtkomst</h2>
          <p className={paragraphStyle}>Extern partneranslutning avvaktar. SSO, beställningar på kundens vägnar och återrapportering av kunddata kräver särskilda godkännanden, överenskommelser och serverautentisering före aktivering.</p>
          <a className={linkStyle} href="mailto:support@gridex.se?subject=Partnerintegration">Kontakta Gridex om integrationen</a>
        </section>
      </article>
    </div>
  )
}
