import type { WebsitePriceEvidence } from '@/lib/website/priceEvidence'

const money = new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' })

export default function SignedPriceEvidence({ evidence }: { evidence: WebsitePriceEvidence }) {
  const noun = evidence.production ? 'ersättning' : 'kostnad'
  return <section id="prisunderlag" className="space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5">
    <h2 className="font-semibold">Prisunderlag vid teckningen</h2>
    <p className="text-sm text-white/70">Elområde {evidence.priceArea} · Beräknad avtalsstart {evidence.date}</p>
    <p className="text-sm text-white/70">{evidence.binding ? 'Avtalet har ett fast energipris.' : `Kalkylen visar en uppskattad ${noun} utifrån underlaget vid teckningen.`}</p>
    <dl className="grid gap-3 sm:grid-cols-2">
      <div><dt className="text-sm text-white/65">Beräknad {noun} exkl. moms</dt><dd>{money.format(evidence.monthlyNet)} per månad</dd></div>
      <div><dt className="text-sm text-white/65">Beräknad {noun} inkl. moms</dt><dd>{money.format(evidence.monthlyGross)} per månad</dd></div>
    </dl>
    {evidence.lines.length > 0 && <dl className="divide-y divide-white/10 text-sm">
      {evidence.lines.map((line, index) => <div key={index} className="flex flex-wrap justify-between gap-x-4 py-2">
        <dt>{line.name}</dt><dd className="text-white/75">{money.format(line.net)} exkl. moms · {money.format(line.gross)} inkl. moms</dd>
      </div>)}
    </dl>}
    <p className="break-words text-xs text-white/60">Underlag {evidence.reference} · Version {evidence.version}{evidence.revision === null ? '' : ` · Katalogrevision ${evidence.revision}`}</p>
  </section>
}
