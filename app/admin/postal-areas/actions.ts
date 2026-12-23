'use server'

import { revalidatePath } from 'next/cache'
import { requireAdminActionAccess } from '@/lib/admin/guards'
import { assertPostalCode, isPriceArea } from '@/lib/gridex/postalAreas'
import type { PriceArea } from '@/lib/gridex/pricing/types'

type Row = { postal_code: string; price_area: PriceArea; source: 'admin' }
export type PostalAreaSaveResult = { saved?: number; error?: string; rows?: { line: number; message: string }[] }

function readRow(postalCode: unknown, area: unknown): Row {
  const postal = assertPostalCode(typeof postalCode === 'string' ? postalCode : '')
  if (!isPriceArea(area)) throw new Error('Ange elområde SE1, SE2, SE3 eller SE4.')
  return { postal_code: postal, price_area: area, source: 'admin' }
}

async function saveRows(supabase: Awaited<ReturnType<typeof requireAdminActionAccess>>['supabase'], rows: Row[]): Promise<PostalAreaSaveResult> {
  const { error } = await supabase.from('gridex_postal_code_price_area').upsert(rows, { onConflict: 'postal_code' })
  if (error) {
    console.error('[admin postal areas] save failed', { code: error.code })
    return { error: 'Sparningen kunde inte bekräftas. Försök igen.' }
  }

  revalidatePath('/admin/postal-areas')
  return { saved: rows.length }
}

export async function savePostalArea(_previous: PostalAreaSaveResult, form: FormData): Promise<PostalAreaSaveResult> {
  const { supabase } = await requireAdminActionAccess({ anyOf: ['pricing.write'] })
  let row: Row
  try {
    row = readRow(form.get('postal_code'), form.get('price_area'))
  } catch (error) {
    return { error: (error as Error).message }
  }
  return saveRows(supabase, [row])
}

export async function importPostalAreas(_previous: PostalAreaSaveResult, form: FormData): Promise<PostalAreaSaveResult> {
  const { supabase } = await requireAdminActionAccess({ anyOf: ['pricing.write'] })
  const input = form.get('bulk')
  if (typeof input !== 'string' || !input.trim()) return { error: 'Klistra in minst en rad.' }
  if (input.length > 200_000) return { error: 'Importera högst 5 000 rader åt gången.' }

  const lines = input.split(/\r?\n/).flatMap((value, index) => value.trim() ? [{ value, line: index + 1 }] : [])
  if (lines.length > 5_000) return { error: 'Importera högst 5 000 rader åt gången.' }

  const rows = new Map<string, { row: Row; line: number }>()
  const errors: NonNullable<PostalAreaSaveResult['rows']> = []
  for (const { value, line } of lines) {
    try {
      const columns = value.split(',').map((column) => column.trim())
      if (columns.length !== 2) throw new Error('Ange ett postnummer och ett elområde, separerade med komma.')
      const row = readRow(columns[0], columns[1])
      const existing = rows.get(row.postal_code)
      if (existing && existing.row.price_area !== row.price_area) {
        throw new Error(`Postnumret har ett annat elområde på rad ${existing.line}.`)
      }
      if (!existing) rows.set(row.postal_code, { row, line })
    } catch (error) {
      errors.push({ line, message: (error as Error).message })
    }
  }

  if (errors.length) return { error: 'Inga postnummer sparades. Rätta raderna och försök igen.', rows: errors }
  return saveRows(supabase, [...rows.values()].map(({ row }) => row))
}
