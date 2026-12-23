import test from 'node:test';import assert from 'node:assert/strict';
import {visibleCustomerRows,loadedSummary,calendarDate,customerRowStatus} from '../apps/mobile/src/listTools.ts';
const rows=[{reference:'one',number:'INV-123',status:'paid',title:'Faktura',description:null},{reference:'two',number:null,status:'open',title:'Fråga',description:'Elavtal'},{reference:'three',number:'INV-456',status:null}];
test('invoice search matches loaded invoice numbers and opaque references only',()=>{assert.equal(visibleCustomerRows('invoices',rows,'inv-123','all')[0].reference,'one');assert.equal(visibleCustomerRows('invoices',rows,'two','all').length,1);assert.equal(visibleCustomerRows('invoices',rows,'Elavtal','all').length,0);});
test('support search and status compose without changing source rows',()=>{const cases=rows.map(row=>row.reference==='two'?{...row,status:'received'}:row),before=JSON.stringify(cases);assert.equal(visibleCustomerRows('support',cases,'elavtal','Öppet').length,1);assert.equal(visibleCustomerRows('support',cases,'elavtal','Löst').length,0);assert.equal(JSON.stringify(cases),before);});
test('overview counts only fetched records and preserves missing status',()=>{const summary=loadedSummary('contracts',rows);assert.equal(summary.count,3);assert.ok(summary.statuses.some(([label,n])=>label==='Uppgift saknas'&&n===1));assert.equal(loadedSummary('support',[]).count,0);});
test('contract calendar days preserve leap days and display verified instants in Stockholm time',()=>{assert.ok(calendarDate('2028-02-29').includes('29'));assert.equal(calendarDate('2026-11-06T23:00:00Z'),'7 november 2026');for(const v of [null,'2026-02-30','bad'])assert.equal(calendarDate(v),'Uppgift saknas');});

test('search finds contracts, facilities, documents and notifications by visible fields', () => {
 for (const [resource, field, value, query] of [
  ['contracts', 'name', 'Rörligt', 'ro\u0308rligt'],
  ['sites', 'address', 'Storgatan 1', 'storgatan'],
  ['documents', 'title', 'Avtalsvillkor', 'villkor'],
  ['notifications', 'message', 'Din faktura är klar', 'faktura'],
 ]) {
  const row = { reference: 'own-record', [field]: value };
  assert.deepEqual(visibleCustomerRows(resource, [row], query, 'all'), [row]);
 }
});

test('dated lists sort known dates while preserving missing dates and input order', () => {
 for (const [resource, field, order] of [
  ['invoices', 'dueDate', ['early', 'late', 'missing']],
  ['contracts', 'startDate', ['late', 'early', 'missing']],
  ['support', 'updatedAt', ['late', 'early', 'missing']],
 ]) {
  const rows = [{ reference: 'missing' }, { reference: 'late', [field]: '2026-11-20' }, { reference: 'early', [field]: '2026-11-10' }];
  assert.deepEqual(visibleCustomerRows(resource, rows, '', 'all').map(row => row.reference), order);
  assert.deepEqual(rows.map(row => row.reference), ['missing', 'late', 'early']);
 }
});

test('contract order respects lifecycle, date fallbacks and stable ties across pages', () => {
 const rows = [
  {reference:'old',lifecycle:'ended',actualStartDate:'2025-11-14'},
  {reference:'next',lifecycle:'upcoming',confirmedStartDate:'2027-03-01'},
  {reference:'tie-a',lifecycle:'current',startDate:'2026-10-25'},
  {reference:'unknown'},
  {reference:'tie-b',lifecycle:'current',actualStartDate:'2026-10-25'},
  {reference:'recent',lifecycle:'current',actualStartDate:'2026-11-20'},
 ];
 assert.deepEqual(visibleCustomerRows('contracts',rows,'','all').map(r=>r.reference),
  ['recent','tie-a','tie-b','next','unknown','old']);
 assert.equal(calendarDate('2026-10-24T22:00:00Z'),'25 oktober 2026');
 assert.equal(calendarDate('2026-02-29'),'Uppgift saknas');
});

test('statuses are shown in Swedish and an unknown code gets a neutral text', () => {
 for (const [resource, status, label] of [
  ['support', 'in_progress', 'Under behandling'], ['support', 'received', 'Öppet'], ['contracts', 'active', 'Aktivt'], ['contracts', 'pending_signature', 'Väntar på signering'],
  ['sites', 'active', 'Aktiv'], ['sites', 'facility_verified', 'Anläggning verifierad'], ['powers', 'revoked', 'Återkallad'], ['documents', 'published', 'Publicerat'],
  ['profile', 'active', 'Aktiv kund'], ['invoices', 'overdue', 'Förfallen'], ['support', null, 'Uppgift saknas'], ['notifications', 'unread', 'Oläst'],
 ]) assert.equal(customerRowStatus(resource, { reference: 'own', status }), label);
 for (const resource of ['support', 'contracts', 'sites', 'documents', 'powers', 'profile', 'invoices']) {
  assert.equal(customerRowStatus(resource, { reference: 'own', status: 'new_internal_code' }), 'Status uppdateras');
 }
 assert.deepEqual(loadedSummary('support', [{ reference: 'own', status: 'in_progress' }]).statuses, [['Under behandling', 1]]);
});
