'use client'

import { useActionState, useState } from 'react'
import { POSTAL_PRICE_AREAS } from '@/lib/gridex/postalAreas'
import { importPostalAreas, savePostalArea, type PostalAreaSaveResult } from './actions'

function SaveResult({ result }: { result: PostalAreaSaveResult }) {
  if (result.error) return <div className="text-sm text-amber-200" role="alert">
    <p>{result.error}</p>
    {result.rows && <ul className="mt-2 list-disc space-y-1 pl-5">
      {result.rows.map(({ line, message }) => <li key={line}>Rad {line}. {message}</li>)}
    </ul>}
  </div>
  if (result.saved) return <p className="text-sm text-emerald-200" role="status">
    {result.saved} {result.saved === 1 ? 'postnummer sparat' : 'postnummer sparade'}.
  </p>
  return null
}

export default function PostalAreaForms() {
  const [postalCode, setPostalCode] = useState('')
  const [priceArea, setPriceArea] = useState('SE3')
  const [bulk, setBulk] = useState('')
  const [singleResult, singleAction, singlePending] = useActionState(savePostalArea, {})
  const [bulkResult, bulkAction, bulkPending] = useActionState(importPostalAreas, {})

  return <>
    <section className="rounded-xl border border-gray-800 bg-gray-950 p-6">
      <h2 className="mb-4 font-semibold">Lägg till eller uppdatera</h2>
      <form action={singleAction} className="space-y-3">
        <div className="grid items-end gap-3 sm:grid-cols-3">
          <label className="grid gap-1 text-sm">Postnummer
            <input name="postal_code" inputMode="numeric" placeholder="11122" required
              value={postalCode} onChange={(event) => setPostalCode(event.target.value)}
              className="rounded-lg border border-gray-800 bg-black p-2" />
          </label>
          <label className="grid gap-1 text-sm">Elområde
            <select name="price_area" value={priceArea} onChange={(event) => setPriceArea(event.target.value)}
              className="rounded-lg border border-gray-800 bg-black p-2">
              {POSTAL_PRICE_AREAS.map((area) => <option key={area}>{area}</option>)}
            </select>
          </label>
          <button disabled={singlePending} className="rounded-lg bg-cyan-500 px-4 py-2 font-bold text-black disabled:opacity-50">
            {singlePending ? 'Sparar…' : 'Spara'}
          </button>
        </div>
        <SaveResult result={singleResult} />
      </form>
    </section>

    <section className="rounded-xl border border-gray-800 bg-gray-950 p-6">
      <h2 className="mb-2 font-semibold">Importera postnummer</h2>
      <form action={bulkAction} className="space-y-3">
        <label className="grid gap-2 text-sm text-gray-300">Ett postnummer och elområde per rad
          <textarea name="bulk" rows={8} required maxLength={200_000} placeholder={'11122,SE3\n21100,SE4'}
            value={bulk} onChange={(event) => setBulk(event.target.value)}
            className="w-full rounded-lg border border-gray-800 bg-black p-3" />
        </label>
        <button disabled={bulkPending} className="rounded-lg border border-cyan-500 px-4 py-2 disabled:opacity-50">
          {bulkPending ? 'Importerar…' : 'Importera'}
        </button>
        <SaveResult result={bulkResult} />
      </form>
    </section>
  </>
}
