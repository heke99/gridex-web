import { mobileConfigPermissions } from './mobileConfigAccess'
import { customerMessagePermissions } from './customerMessageAccess'
import { canOperate } from './operationsAccess'
import { customerAccess, visibleServiceAreas } from './serviceAreas'

export type AdminLink = { href: string; label: string }
export type AdminGroup = { label: string; items: AdminLink[] }

// Build the menu on the server. Each destination checks its own access on request.
export function adminNavigation(permissions: string[], roles: string[]) {
  const has = (...keys: string[]) => keys.some(key => permissions.includes(key))
  const admin = has('admin.access')
  const viewer = { roles, permissions }
  if (!admin && !has('support_tickets.manage')) return { tabs: [], services: [], groups: [] }
  const superAdmin = admin && roles.includes('super_admin')
  const spot = has('spot.read', 'spot.write', 'spot.publish', 'pricing.write')
  const pricing = has('pricing.read', 'pricing.write', 'pricing.publish', 'pricing.publish_prod')
  const rolesVisible = has('rbac.read', 'rbac.write')
  const group = (label: string, rows: [boolean, string, string][]): AdminGroup => ({
    label,
    items: rows.filter(([show]) => show).map(([, slug, name]) => ({ href: '/admin' + slug, label: name })),
  })

  const tabs = group('Huvudmeny', [
    [admin || has('support_tickets.manage'), '', 'Översikt'],
    [(admin && (superAdmin || roles.includes('admin'))) || has(...customerAccess.anyOf), '/customers', 'Kunder'],
    [admin && has('rbac.write'), '/users', 'Personal'],
  ]).items
  const services = visibleServiceAreas(permissions, roles).map(({ href, label }) => ({ href, label }))
  const groups = [
    group('Kundservice', [
      [canOperate(viewer, 'support'), '/support-tickets', 'Supportärenden'],
      [superAdmin || has(...customerMessagePermissions), '/customer-messages', 'Kundutskick'],
      [superAdmin || has(...mobileConfigPermissions), '/mobile-config', 'App och meddelanden'],
    ]),
    group('Elavtal och priser', [
      [has('contracts.read', 'contracts.write'), '/contracts', 'Avtalsprodukter'],
      [pricing, '/pricing', 'Prisversioner'],
      [spot, '/spot-settings', 'Spotinställningar'],
      [spot, '/monthly-spot', 'Månadsspot'],
      [has('portfolio.read', 'portfolio.write', 'pricing.write'), '/portfolio-pricing', 'Portfölj och fastpris'],
      [pricing, '/calculator', 'Kalkylator'],
      [pricing, '/customer-spec', 'Kundspecifikation'],
    ]),
    group('Inställningar', [
      [admin, '/account', 'Mitt konto'],
      [rolesVisible, '/rbac/roles', 'Roller'],
      [rolesVisible, '/rbac/permissions', 'Behörigheter'],
      [canOperate(viewer, 'integrations'), '/integrations', 'Integrationer'],
      [canOperate(viewer, 'audit'), '/audit/agreements', 'Avtalshistorik'],
      [canOperate(viewer, 'audit'), '/audit/pricing', 'Prishistorik'],
    ]),
  ].filter(section => section.items.length > 0)

  return { tabs, services, groups }
}

export function currentSection(pathname: string, href: string) {
  return pathname === href || (href !== '/admin' && pathname.startsWith(href + '/'))
}
