import Link from 'next/link'
import type { Metadata } from 'next'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { requireAdminPageAccess } from '@/lib/admin/guards'
import { activeSuperAdmin } from '@/lib/admin/paymentEvents'
import { supabaseService } from '@/lib/supabase/service'
import { brandColumns, type BrandRow } from '@/lib/admin/whiteLabel'
import { trialCompanies, trialCompany } from '@/lib/admin/companyTrial'
import CustomerTrial from './CustomerTrial'
import { saveBrand } from './actions'

export const dynamic='force-dynamic'
const path='/admin/white-label'
const messages:Record<string,string>={
  saved:'Utkastet är sparat.',published:'Företagets profil är publicerad.',paused:'Profilen är avpublicerad. Du kan ändra den igen.',
  conflict:'Profilen har ändrats. Läs in aktuell version.', unavailable:'Kunde inte spara just nu.',
  duplicate:'Domänen eller laddkontot används redan av ett annat företag.',
  invalid:'Ange företagets namn, egen domän utan sökväg, giltig färg och tre HTTPS-länkar på externa domäner.',
  account:'Kontrollera att det bekräftade konto-ID:t är samma som i utkastet.',
  verify:'Bekräfta först att domän, logga och återställning fungerar.',
}
const panel='min-w-0 rounded-3xl border border-white/10 bg-white/5 p-5 sm:p-6'
const input='mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-white/20 bg-black/50 px-3 text-white'
const primary='inline-flex min-h-11 items-center justify-center rounded-xl bg-cyan-300 px-4 font-medium text-black hover:bg-cyan-200'

function TestCompanies() {
  return <section className={panel} aria-labelledby="test-companies" id="testforetag">
    <h2 id="test-companies" className="text-lg font-semibold">Testföretag</h2>
    <p className="mt-1 text-sm text-white/70">Öppna en kundvy och välj Logga in som testkund. Allt sker i webbläsaren med simulerade bilar, laddboxar och betalningar. Inget sparas.</p>
    <ul className="mt-4 grid gap-3 lg:grid-cols-2">{trialCompanies.map(company =>
      <li key={company.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-white/15 bg-black/25 p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={'/testforetag/'+company.id+'.png'} width="48" height="48" className="rounded-xl" alt="" />
        <div className="grow">
          <h3 className="font-semibold">{company.name}</h3>
          <p className="text-sm text-white/70">{company.customer} · {company.plate}</p>
        </div>
        <Link prefetch={false} href={path+'?test='+company.id}
          aria-label={'Öppna kundvy för '+company.name} className={primary}>Öppna kundvy</Link>
      </li>
    )}</ul>
  </section>
}

type PageProps = {searchParams:Promise<{edit?:string,message?:string,test?:string}>}

const requireSuperAdmin = cache(async () => {
  const ctx=await requireAdminPageAccess({anyOf:['admin.access']})
  if(!await activeSuperAdmin(ctx)) redirect('/admin')
})

export async function generateMetadata({searchParams}:PageProps):Promise<Metadata> {
  const company=trialCompany((await searchParams).test)
  if(!company) return {}
  await requireSuperAdmin()
  const icon='/testforetag/'+company.id+'.png'
  return {title:{absolute:company.name+' · Testkund'},icons:{icon,apple:icon,shortcut:icon}}
}

export default async function WhiteLabelPage({searchParams}:PageProps) {
  await requireSuperAdmin()
  const params=await searchParams
  const company=trialCompany(params.test)
  if(company) return <CustomerTrial key={company.id} company={company} />
  const {data,error}=await supabaseService.from('gridex_charging_brands').select(brandColumns).order('name').returns<BrandRow[]>()
  if(error || !data) return <><TestCompanies/><p role="alert">Företagsregistret kan inte läsas. <Link href={path} className="underline">Försök igen</Link></p></>
  const row=data.find(r=>r.id===params.edit)
  const message=params.message && Object.hasOwn(messages,params.message) ? messages[params.message] : ''
  const stamp=<><input type="hidden" name="id" value={row?.id??''}/><input type="hidden" name="version" value={row?.version??0}/></>
  return <div className="space-y-5">
    <header className={panel}>
      <p className="text-xs font-medium uppercase tracking-widest text-cyan-300">Superadmin / Biloptimering</p>
      <h1 className="mt-2 text-3xl font-semibold">White label</h1>
      <p className="mt-2 text-sm text-white/70">Hantera företag i Gridex. Kunderna ser företagets namn, logotyp, färg och kontaktvägar på den egna domänen.</p>
    </header>
    {message && <p role="status" className="rounded-xl border border-cyan-300/30 p-4 text-sm">{message}</p>}
    {!row && <TestCompanies/>}
    <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-semibold">Företag ({data.length})</h2>
          <Link className="text-sm text-cyan-300 underline" href={path}>Nytt företag</Link></div>
        {!data.length && <p className="mt-4 text-sm text-white/65">Inga registrerade företag ännu. Testföretagen visas separat.</p>}
        <ul className="mt-3 space-y-3">{data.map(b=>
          <li key={b.id}><Link href={path+'?edit='+b.id} prefetch={false} aria-current={row?.id===b.id?'page':undefined}
            className={'block rounded-xl border p-3 break-words '+(row?.id===b.id?'border-cyan-300':'border-white/10')}>
            <span className="mr-2 inline-block size-3 rounded-full" style={{backgroundColor:b.accent}}/>{b.name}
            <span className="mt-1 block text-xs text-white/70">{b.host}</span>
            <span className={'mt-1 block text-sm '+(b.published?'text-emerald-300':'text-amber-200')}>{b.published?'Publicerad':'Utkast'}</span>
          </Link></li>)}</ul>
      </section>
      <section className={panel}>
        <h2 className="text-lg font-semibold">{row?'Företagsprofil':'Lägg till företag'}</h2>
        {row && <div className="my-4 space-y-2 rounded-xl border border-white/10 bg-black/30 p-4 break-words">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt={row.name} src={row.logo_url} referrerPolicy="no-referrer" className="max-h-14 max-w-full object-contain"/>
          <p className="border-l-4 pl-3 font-semibold" style={{borderColor:row.accent}}>{row.name}</p>
          <p className="text-sm">{row.host}</p><p className="text-sm text-white/70">{row.account_id??'Inget företagskonto kopplat ännu'}</p>
          <div className="flex flex-wrap gap-3 text-sm text-cyan-200">
            <a href={row.support_url} rel="noreferrer" target="_blank">Kundservice ↗</a>
            <a href={row.privacy_url} rel="noreferrer" target="_blank">Integritet ↗</a>
          </div>
        </div>}
        {!row?.published && <form action={saveBrand} key={row?.id??'new'} className="mt-4 grid min-w-0 grid-cols-1 gap-4 text-sm">
          {stamp}
          {([
            ['name','Företagsnamn',row?.name,'Företagets namn'],
            ['host','Kundportalens domän',row?.host,'ladda.foretag.se'],
            ['logoUrl','Logotyp (PNG eller JPEG för mobilappen)',row?.logo_url,'https://foretag.se/logga.png'],
            ['supportUrl','Kundservice',row?.support_url,'https://foretag.se/kundservice'],
            ['privacyUrl','Integritetspolicy',row?.privacy_url,'https://foretag.se/integritet'],
          ] as const).map(([field,title,value,placeholder])=>
            <label key={field}>{title}<input name={field} type={field.endsWith('Url')?'url':'text'} className={input}
              required maxLength={field==='name'?120:field==='host'?253:2048} defaultValue={value??''} placeholder={placeholder}/></label>)}
          <label>Profilfärg<input type="color" name="accent" className={input} defaultValue={row?.accent??'#26c4b0'}/></label>
          <label>Företagskontots ID i laddtjänsten<input name="accountId" className={input} defaultValue={row?.account_id??''}
            autoComplete="off" maxLength={36} placeholder="UUID, kan lämnas tomt i utkast"/></label>
          <p className="text-white/70">Kontrollera att kontot tillhör företaget och har åtkomst till optimering och externt API. ID:t blir offentligt med profilen. Det ger ingen inloggningsbehörighet.</p>
          <button name="action" value="save" className={primary}>Spara utkast</button>
        </form>}
        {row && <form action={saveBrand} className="mt-5 grid gap-3 border-t border-white/15 pt-4 text-sm">
          {stamp}
          {row.published ? <>
            <a href={'https://'+row.host+'/energi'} target="_blank" rel="noreferrer" className="text-cyan-300 underline">Öppna kundportalen ↗</a>
            <p className="text-white/70">Avpublicera profilen innan du ändrar den. Kopplingen till portalen stängs då för nya besök.</p>
            <button name="action" value="pause" className="min-h-11 rounded-xl border border-amber-300/40 text-amber-200">Avpublicera</button>
          </> : row.account_id ? <>
            <p className="text-white/70">Publiceringen gör profilen tillgänglig för företagsportalen. DNS, HTTPS, tillåtna ursprung och inloggningens returadresser behöver vara klara först.</p>
            <label>Bekräfta konto-ID från laddtjänsten<input className={input} name="confirmedAccount" autoComplete="off" required maxLength={36}/></label>
            <label className="flex items-start gap-3"><input type="checkbox" required name="verified" value="yes" className="mt-1"/>
              Jag har kontrollerat företagets konto, behörigheter, domän, logotyp och återställning av lösenord.</label>
            <button name="action" value="publish" className={primary}>Publicera profil</button>
          </> : <p>Spara utkastet med ett företagskonto för att kunna publicera.</p>}
        </form>}
      </section>
    </div>
  </div>
}
