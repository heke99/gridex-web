import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from '../apps/mobile/node_modules/react/index.js';
import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';
import { gridexBrand } from '../apps/mobile/brands/gridex.mjs';
import { ChargingDetailPanel } from '../apps/mobile/src/ChargingDetailPanel.tsx';
import { CustomerInvoiceList } from '../apps/mobile/src/CustomerInvoiceList.tsx';
import { parseCustomerRows } from '../apps/mobile/src/customerData.ts';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const {act} = Renderer;
const accountId = '22222222-2222-4222-8222-222222222222';
const subscriptionId = '44444444-4444-4444-8444-444444444444';
const orderId = '55555555-5555-4555-8555-555555555555';
const cursor = `2026-12.${subscriptionId}`;
const electricity = parseCustomerRows('invoices',{data:{invoices:[{
  reference:'electric-invoice', number:'EL-205', amount:200, currency:'SEK', status:'paid', dueDate:'2026-12-01',
  periodStart:'2026-10-31T23:10:00Z', periodEnd:'2026-11-30',
}]}});
const invoice = (invoiceNumber,month = '2026-12') => ({subscriptionId,month,invoiceNumber,status:'open',issuer:'Trafexa Nordic AB'});
const page = (item,nextCursor = null) => ({data:{accountId,items:[item],nextCursor}});
const label = node => React.Children.toArray(node.props.children).join('');
const text = view => view.root.findAllByType('Text').map(label).join('\n');
const press = (view,caption) => act(async () => {
  const button = view.root.findAllByType('Pressable').find(node => label(node.findByType('Text')) === caption);
  assert.ok(button,caption);
  await button.props.onPress();
});

test('a partner does not substitute a brand for a missing legal issuer', async t => {
  let view;
  const props={electricity,electricityIssuer:null,electricityHasMore:false,busy:false,theme:gridexBrand.theme};
  await act(async()=>{view=Renderer.create(React.createElement(CustomerInvoiceList,props))});
  t.after(()=>act(async()=>view.unmount()));
  assert.match(text(view),/EL-205\nElfaktura\n/);
  assert.doesNotMatch(text(view),/Gridex/);
  const withIssuer=parseCustomerRows('invoices',{data:{invoices:[{...electricity[0],issuer:' Faktura AB '}]}});
  await act(async()=>view.update(React.createElement(CustomerInvoiceList,{...props,electricity:withIssuer})));
  assert.match(text(view),/Elfaktura · Faktura AB/);
});

test('native invoices share search and keep document links and pagination scoped to their issuer', async () => {
  const queries = [], opened = [], electricActions = [];
  globalThis.__customerAppLinkFixture = {open: async url => opened.push(url)};
  const read = async query => {
    queries.push(query);
    return query.cursor ? page(invoice('LADD-OLD','2026-09')) : page(invoice('LADD-301'),cursor);
  };
  const props = {
    electricity, electricityHasMore:true, busy:false, theme:gridexBrand.theme, webOrigin:'https://gridex.se',
    loadMore:() => electricActions.push('next'), reloadElectricity:() => electricActions.push('retry'),
    openElectricity:reference => electricActions.push(reference),
  };
  let view;
  try {
    await act(async () => { view = Renderer.create(React.createElement(CustomerInvoiceList,props)); });
    assert.deepEqual(queries,[]);
    assert.match(text(view),/EL-205\nElfaktura · Gridex El AB\nPeriod 2026-11-01 – 2026-11-30/);
    await act(async () => view.update(React.createElement(CustomerInvoiceList,{...props,read})));
    assert.match(text(view),/LADD-301\nLaddfaktura · Trafexa Nordic AB\nAvräkningsperiod december 2026[\s\S]+EL-205/);
    await act(async () => view.root.findByType('TextInput').props.onChangeText('trafexa'));
    assert.doesNotMatch(text(view),/EL-205/);
    await press(view,'Öppna laddfakturan på webben');
    await act(async () => view.root.findByType('TextInput').props.onChangeText(''));
    await press(view,'Visa fakturadetaljer');
    await press(view,'Visa fler elfakturor');
    await press(view,'Visa äldre laddfakturor');
    assert.match(text(view),/EL-205[\s\S]+LADD-OLD/);
    assert.doesNotMatch(text(view),/LADD-301/);
    await press(view,'Hämta igen');
    await press(view,'Visa senaste laddfakturorna');
    assert.deepEqual(electricActions,['electric-invoice','next','retry']);
    assert.deepEqual(queries,[{},{account:accountId,cursor},{account:accountId,cursor},{}]);
    assert.deepEqual(opened,[`https://gridex.se/mina-sidor/laddning/hemunderlag/${subscriptionId}/2026-12/faktura?account=${accountId}`]);
  } finally {
    if (view) await act(async () => view.unmount());
    delete globalThis.__customerAppLinkFixture;
  }
});

test('replacing the invoice reader aborts the previous account query and hides its results', async () => {
  let previous, view;
  const oldReader = (_query,signal) => new Promise(resolve => { previous = {resolve,signal}; });
  const deniedReader = async () => ({error:'denied'});
  const props = {electricity,electricityHasMore:false,busy:false,theme:gridexBrand.theme,
    loadMore() {}, reloadElectricity() {}, openElectricity() {}};
  try {
    await act(async () => { view = Renderer.create(React.createElement(CustomerInvoiceList,{...props,read:oldReader})); });
    await act(async () => view.update(React.createElement(CustomerInvoiceList,{...props,read:deniedReader})));
    assert.equal(previous.signal.aborted,true);
    await act(async () => previous.resolve(page(invoice('LADD-REVOKED'))));
    assert.match(text(view),/Du har inte åtkomst till laddfakturorna/);
    assert.match(text(view),/EL-205/);
    assert.doesNotMatch(text(view),/LADD-REVOKED/);
  } finally { if (view) await act(async () => view.unmount()); }
});

test('only an eligible native charging order offers a protected first invoice link', async () => {
  const opened = [];
  globalThis.__customerAppLinkFixture = {open: async url => opened.push(url)};
  const panel = (status,initialInvoiceAvailable) => React.createElement(ChargingDetailPanel,{
    key:status, theme:gridexBrand.theme, target:{section:'laddorder',reference:orderId}, back() {},
    read:async () => ({data:{accountId,id:orderId,status,createdAt:'2026-12-10',energyWh:null,initialInvoiceAvailable,
      ...(status==='paid'?{withdrawalDeadline:'2026-12-24'}:{}),
      ...(status==='refunded'?{agreement:{termsVersion:'privat-2026-11-13-v5',name:'Prov',amountMinor:'37500',acceptedAt:'2026-12-10T12:00:00Z'}}:{})}}),
  });
  let view;
  const caption = 'Kontrollera abonnemangets första faktura på webben';
  try {
    await act(async () => { view = Renderer.create(panel('pending',true)); });
    assert.ok(!text(view).includes(caption));
    await act(async () => view.update(panel('paid',true)));
    await press(view,caption);
    assert.deepEqual(opened,[`https://customer-web.test/mina-sidor/laddning/ordrar/${orderId}/faktura?account=${accountId}`]);
    await press(view,'Visa beställningen på Mina sidor');
    assert.equal(opened[1],`https://customer-web.test/mina-sidor/laddning/ordrar/${orderId}`);
    assert.match(text(view),/support@gridex.se/);
    await act(async () => view.update(panel('refunded',false)));
    assert.match(text(view),/Ångerfristen kan inte bekräftas här.*support@gridex.se/);
    assert.ok(!text(view).includes('Visa beställningen på Mina sidor'));
    assert.ok(!text(view).includes(caption));
  } finally {
    if (view) await act(async () => view.unmount());
    delete globalThis.__customerAppLinkFixture;
  }
});

test('an empty charging page with a continuation cannot claim all invoices are absent',async()=>{
 const read=async q=>q.cursor?page(invoice('OLDER','2026-09')):{data:{accountId,items:[],nextCursor:cursor}}
 let view
 try{
  await act(async()=>{view=Renderer.create(React.createElement(CustomerInvoiceList,{electricity:[],read,busy:false,theme:gridexBrand.theme}))})
  assert.doesNotMatch(text(view),/Inga fakturor finns att visa/)
  await press(view,'Visa äldre laddfakturor')
  assert.match(text(view),/OLDER/)
 }finally{if(view)await act(async()=>view.unmount())}
})
test('an active invoice status remains selected and visible on pages with no matches',async()=>{
 const read=async q=>q.cursor?page({...invoice('OLDER','2026-09'),status:'paid'}):page(invoice('OPEN'),cursor)
 let view
 try{
  await act(async()=>{view=Renderer.create(React.createElement(CustomerInvoiceList,{electricity,read,busy:false,theme:gridexBrand.theme}))})
  await press(view,'Öppen')
  await press(view,'Visa äldre laddfakturor')
  assert.ok(view.root.findAllByType('Pressable').some(node=>node.props.accessibilityState?.selected&&label(node.findByType('Text'))==='Öppen (0)'))
  await press(view,'Rensa sökning och filter')
  assert.match(text(view),/OLDER/)
 }finally{if(view)await act(async()=>view.unmount())}
})

test('paid invoice lines show only their confirmed service period and allocated discount', async () => {
  const {parseChargingInvoiceDetails,chargingServicePeriodLabel} = await import('../packages/mobile-foundation/src/chargingInvoices.ts');
  const source = {...invoice('TEST'),status:'paid'};
  assert.match(chargingServicePeriodLabel(parseChargingInvoiceDetails(source)),/Aktuell rabatt är okänd/);
  const servicePeriod = {startsAt:'2026-03-31T22:00:00.000Z',endsAt:'2026-04-30T22:00:00.000Z',amountMinor:'166000',discountMinor:'9000'};
  for (const [discountMinor,expected] of [['0','1660,00kr'],['9000','1570,00kr'],['0','1660,00kr']]) {
    const row = parseChargingInvoiceDetails({...source,servicePeriod:{...servicePeriod,discountMinor}});
    const label = chargingServicePeriodLabel(row).replace(/\s/g,'');
    assert.ok(label.includes(expected),label);
    assert.ok(label.includes('2026-04-01') && label.includes('2026-05-01'),label);
    assert.equal(label.includes('90,00krirabatt'),discountMinor === '9000');
  }
  assert.throws(()=>parseChargingInvoiceDetails({...source,status:'open',servicePeriod}));
  for (const change of [{startsAt:servicePeriod.endsAt},{endsAt:'bad'},{discountMinor:'166001'},{discountMinor:'-1'}]) {
    assert.throws(()=>parseChargingInvoiceDetails({...source,servicePeriod:{...servicePeriod,...change}}));
  }
});
