import { areaPricesPage, type PricePageProps } from './areaPrices'

export const dynamic = 'force-dynamic'

export default async function AdminSpotSettingsPage(props: PricePageProps) {
  return areaPricesPage('spot', props ?? {})
}
