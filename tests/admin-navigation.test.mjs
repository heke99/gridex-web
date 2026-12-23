import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { adminNavigation, currentSection } from '../lib/admin/nav.schema.ts'

test('customer and staff directories have separate top level tabs and a unique active section', () => {
  const {tabs, services, groups} = adminNavigation(['admin.access','rbac.write'], ['staff','super_admin'])
  assert.deepEqual(tabs.map(item => item.label), ['Översikt','Kunder','Personal'])
  assert.deepEqual(services.map(item => item.label), ['Gridex El','Laddabonnemang','Biloptimering','White label'])
  const all = [...tabs, ...services, ...groups.flatMap(group => group.items)]
  assert.equal(new Set(all.map(item => item.href)).size, all.length)
  for (const item of all) {
    assert.ok(existsSync(new URL('../app' + item.href + '/page.tsx', import.meta.url)), item.href)
    assert.deepEqual(all.filter(link => currentSection(item.href,link.href)), [item])
  }
  assert.deepEqual(all.filter(it => currentSection('/admin/customers/123', it.href)).map(it => it.label), ['Kunder'])
  assert.deepEqual(all.filter(it => currentSection('/admin/users', it.href)).map(it => it.label), ['Personal'])
  assert.equal(currentSection('/admin/users-old','/admin/users'), false)
})

test('personal data and charging shortcuts reflect effective permissions', () => {
  for (const permissions of [[],['admin.access'],['rbac.write'],['customers.write','admin.access']]) {
    assert.equal(adminNavigation(permissions,['super_admin']).tabs.some(tab => tab.href === '/admin/users'), false)
  }
  const ordinary = adminNavigation(['admin.access'],['customer_service_agent'])
  assert.deepEqual(ordinary.services.map(item => item.href), [])
  const support = adminNavigation(['support_tickets.manage'], ['staff'])
  assert.deepEqual(support.tabs.map(item => item.href), ['/admin'])
  assert.deepEqual(support.groups.flatMap(group => group.items.map(item => item.href)), ['/admin/support-tickets'])
  assert.equal(support.services.length,0)
})

test('the 18 standard roles have distinct customer, staff, finance and pricing views', () => {
  const consoleRights = ['admin.access']
  const commercial = [...consoleRights,'pricing.read']
  const administration = [...commercial,'pricing.write','contracts.read','rbac.read','support.access']
  const screens = ['customers','users','agreements','support-tickets','pricing','spot-settings',
    'portfolio-pricing','contracts','billing','optimering','white-label','rbac/roles','integrations']
  const ordinary = ['customers','agreements','support-tickets','pricing','spot-settings','portfolio-pricing','contracts','rbac/roles','integrations']
  for (const [role, permissions, expected] of [
    ['super_admin',[...administration,'rbac.write'],screens],
    ['admin',administration,ordinary],
    ['customer_service_agent',[...consoleRights,'support.access'],['customers','support-tickets']],
    ['compliance_manager',[...commercial,'rbac.read'],['pricing','rbac/roles']],
    ['pricing_approver',[...commercial,'pricing.publish'],['pricing']],
    ['pricing_manager',[...commercial,'pricing.write','portfolio.write','spot.write'],['pricing','spot-settings','portfolio-pricing']],
    ['partner',['partner.access'],[]],
    ...['company_admin','customer','customer_service_manager','executive_readonly','finance_readonly',
      'operations_agent','operations_manager','partner_api_user','partner_manager','sales_manager','staff']
      .map(role => [role,[],[]]),
  ]) {
    const {tabs,services,groups} = adminNavigation(permissions,[role])
    const links = [...tabs,...services,...groups.flatMap(group => group.items)].map(link => link.href)
    if (!expected.length) assert.deepEqual(links,[],role)
    assert.deepEqual(screens.filter(path => links.includes('/admin/' + path)),expected,role)
  }
})
