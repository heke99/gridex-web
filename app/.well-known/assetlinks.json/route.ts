import { mobileAssociation } from '@/lib/mobile/appLinkAssociation'

export function GET(request: Request) { return mobileAssociation(request, 'android') }
