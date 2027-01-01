import { areaPricesPage, type PricePageProps } from '../spot-settings/areaPrices'

export const dynamic = 'force-dynamic'

export default async function AdminPortfolioPricingPage(props: PricePageProps) {
  return areaPricesPage('portfolio', props ?? {})
}
