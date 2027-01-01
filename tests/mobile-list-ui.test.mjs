import test from 'node:test';import assert from 'node:assert/strict';
import React from '../apps/mobile/node_modules/react/index.js';import Renderer from '../apps/mobile/node_modules/react-test-renderer/index.js';
import {CustomerList,ContractSummary} from '../apps/mobile/src/CustomerList.tsx';import {gridexBrand} from '../apps/mobile/brands/gridex.mjs';
globalThis.IS_REACT_ACT_ENVIRONMENT=true;const {act}=Renderer;
const rows=[{reference:'ref-one',number:'INV-1',title:'First',status:'paid'},{reference:'ref-two',number:'INV-2',title:'Second',status:'issued'}];
test('native invoice search, status selection and reset operate on visible rows',async()=>{let view;await act(async()=>{view=Renderer.create(React.createElement(CustomerList,{resource:'invoices',rows,theme:gridexBrand.theme},row=>React.createElement('Row',{reference:row.reference})));});assert.equal(view.root.findAllByType('Row').length,2);
await act(async()=>view.root.findByType('TextInput').props.onChangeText('INV-2'));assert.equal(view.root.findAllByType('Row')[0].props.reference,'ref-two');
await act(async()=>view.root.findAllByType('Pressable').find(v=>v.props.children.props.children==='Betald').props.onPress());assert.equal(view.root.findAllByType('Row').length,0);
await act(async()=>view.root.findAllByType('Pressable').at(-1).props.onPress());assert.equal(view.root.findAllByType('Row').length,2);await act(async()=>view.unmount());});
test('native contract summary shows reference and a real calendar date',async()=>{let view;await act(async()=>{view=Renderer.create(React.createElement(ContractSummary,{row:{reference:'own-contract',startDate:'2026-11-06'},theme:gridexBrand.theme}));});const text=JSON.stringify(view.toJSON());assert.ok(text.includes('own-contract'));assert.ok(text.includes('november'));await act(async()=>view.unmount());});

test('native agreement cards show current first, separate mixed pricing and preserve distinct dates and zero fees', async () => {
  const upcoming = { reference: 'upcoming', lifecycle: 'upcoming', status: 'signed', requestedStartDate: '2099-12-01', confirmedStartDate: '2099-12-09', priceModel: 'mixed', fixedPrice: 86.25, monthlyFee: 49, invoiceFee: 0, bindingMonths: 12, noticeMonths: 0 };
  const active = { reference: 'current', lifecycle: 'current', status: 'active', actualStartDate: '2026-11-30T23:30:00Z' };
  let view;
  await act(async () => { view = Renderer.create(React.createElement(CustomerList, { resource: 'contracts', rows: [upcoming, active], theme: gridexBrand.theme }, row => React.createElement(ContractSummary, { row, theme: gridexBrand.theme }))); });
  const cards = view.root.findAllByType(ContractSummary);
  assert.deepEqual(cards.map(card => card.props.row.reference), ['current', 'upcoming']);
  const text = card => card.findAllByType('Text').map(node => [node.props.children].flat().join('')).join('\n');
  assert.match(text(cards[0]), /Faktiskt startdatum: 1 december 2026/);
  const upcomingText = text(cards[1]);
  for (const line of ['Önskat startdatum: 1 december 2099', 'Bekräftat startdatum: 9 december 2099', 'Fast del: 86,25 öre/kWh', 'Månadsavgift: 49 kr/mån', 'Fakturaavgift: 0 kr/faktura', 'Uppsägningstid: 0 månader', 'Rörlig del beräknas enligt avtalet.']) assert.ok(upcomingText.includes(line), line);
  assert.doesNotMatch(upcomingText, /Faktiskt startdatum|Fast energipris/);
  await act(async () => view.unmount());
});

test('support, document and authorization details use Swedish labels, dates and numbers', async () => {
  const { SupportPanel, InvoicePanel } = await import('../apps/mobile/src/CustomerDetailPanels.tsx');
  const { CustomerExtraPanel } = await import('../apps/mobile/src/CustomerExtraPanel.tsx');
  const theme = gridexBrand.theme;
  const render = async (Component, props) => {
    let view;
    await act(async () => { view = Renderer.create(React.createElement(Component, { theme, busy: false, ...props })); });
    const text = view.root.findAllByType('Text').map(node => [node.props.children].flat().join('')).join('\n').replace(/\s/g, ' ');
    await act(async () => view.unmount());
    return text;
  };
  const support = await render(SupportPanel, { detail: { title: 'Fråga', status: 'in_progress', description: null, moreMessages: false,
    messages: [{ reference: 'm', author: 'staff', kind: 'message', body: 'Hej', createdAt: '2026-11-01T23:30:00Z' }] } });
  assert.match(support, /Status: Under behandling.*2026-11-02 00:30/);
  assert.doesNotMatch(support, /in_progress|T23:30/);
  const powers = await render(CustomerExtraPanel, { resource: 'powers', row: { reference: 'p', status: 'active', scope: 'supplier_switch, private_code', acceptedAt: '2026-11-01T23:30:00Z', validFrom: '2026-11-02', validTo: null } });
  assert.match(powers, /Omfattning: Leverantörsbyte, Okänt ändamål Status: Giltig Godkänd: 2 november 2026 Gäller från: 2 november 2026 Gäller till: Uppgift saknas/);
  const invoice = await render(InvoicePanel, { invoice: { reference: 'i', number: '1', status: 'issued', currency: 'SEK', amount: 1234.5, documents: [], lines: [
    { reference: 'l', description: 'El', quantity: 1234.25, unitPrice: 0.8625, amountExVat: 10, vatAmount: 2.5, amountIncVat: 12.5 }] } });
  assert.match(invoice, /Totalt inklusive moms: 1 234,50 SEK/);
  assert.match(invoice, /Antal: 1 234,25 À-pris: 0,8625 SEK/);
});

test('the app reads and shows notice in days, and keeps months for other agreements', async () => {
  const { parseCustomerRows } = await import('../apps/mobile/src/customerData.ts');
  for (const [terms, line] of [[{ noticeDays: 14 }, '14 dagar'], [{ noticeDays: 1 }, '1 dag'], [{ noticeMonths: 1 }, '1 månader']]) {
    const [row] = parseCustomerRows('contracts', { data: { contracts: [{ reference: 'c', name: null, status: 'active', startDate: null, ...terms }] } });
    let view;
    await act(async () => { view = Renderer.create(React.createElement(ContractSummary, { row, theme: gridexBrand.theme })); });
    const lines = view.root.findAllByType('Text').map(node => [node.props.children].flat().join('')).filter(text => text.startsWith('Uppsägningstid'));
    assert.deepEqual(lines, ['Uppsägningstid: ' + line]);
    await act(async () => view.unmount());
  }
});
