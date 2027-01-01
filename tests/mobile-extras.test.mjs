import test from 'node:test';
import assert from 'node:assert/strict';
import { extraRows, customerDocumentLink } from '../lib/mobile/customerExtras.ts';
import { parseCustomerRows } from '../apps/mobile/src/customerData.ts';
import { parseDocumentLink } from '../apps/mobile/src/detailData.ts';
const refs={profile:'customer_reference',notifications:'notification_reference',documents:'document_reference',powers:'power_of_attorney_reference',acceptances:'acceptance_reference'};
for(const [kind,key] of Object.entries(refs)) test(`${kind} normalizes canonical OPS data for the native parser`,()=>{
 const row={[key]:'owned-reference',display_name:'Own name',message:'Actual notification',scope:['read','switch'],secure_url:'https://files.test/a',portal_identity:'secret',metadata:'secret'};
 const rows=extraRows(kind,{data:kind==='profile'?row:[row]},['https://files.test']);
 assert.equal(parseCustomerRows(kind,{data:{[kind]:rows}})[0].reference,'owned-reference');
 assert.ok(!JSON.stringify(rows).includes('secret')); assert.ok(!JSON.stringify(rows).includes('https:'));
 if(kind==='notifications')assert.equal(rows[0].message,'Actual notification');
 if(kind==='powers')assert.equal(rows[0].scope,'read, switch');
 assert.throws(()=>extraRows(kind,{data:kind==='profile'?{}:[{}]}));
});
test('notification projection preserves older text, distinguishes unknown state and exposes only typed targets', () => {
 const rows = extraRows('notifications', { data: [
  { notification_reference: 'older', body: 'Tidigare besked', is_read: false, related_entity_type: 'invoice', related_entity_id: 'invoice-ref', link_href: 'https://external.invalid' },
  { notification_reference: 'empty', message: '', body: 'Old copy', read_at: '2026-12-01T10:00:00Z' },
  { notification_reference: 'unknown', created_at: 'invalid date', related_entity_type: 'invoice', related_entity_id: '../foreign' },
 ] });
 const [older, empty, unknown] = parseCustomerRows('notifications', { data: { notifications: rows } });
 assert.deepEqual([older.message, older.status, older.entityType, older.entityId], ['Tidigare besked', 'unread', 'invoice', 'invoice-ref']);
 assert.deepEqual([empty.message, empty.status, empty.readAt], ['', 'read', '2026-12-01T10:00:00Z']);
 assert.deepEqual([unknown.status, unknown.createdAt, unknown.entityType, unknown.entityId], [null, null, null, null]);
 assert.ok(!JSON.stringify(rows).includes('external.invalid'));
});
test('customer documents require a unique owned reference and exact approved origin',()=>{
 const row={document_reference:'owned',secure_url:'https://files.test/a'};
 assert.equal(customerDocumentLink({data:[row]},'owned',['https://files.test']).reference,'owned');
 for(const rows of [[],[row,row],[{...row,secure_url:'https://files.test.evil.test/a'}]])assert.throws(()=>customerDocumentLink({data:rows},'owned',['https://files.test']));
 assert.throws(()=>customerDocumentLink({data:[row]},'foreign',['https://files.test']));
});

test('mobile opens the chosen document version and rejects an unrelated newer version', async t => {
 const configuration={GRIDEX_MOBILE_API_ENABLED:'true',NEXT_PUBLIC_SUPABASE_URL:'https://auth.example.invalid',
  NEXT_PUBLIC_SUPABASE_ANON_KEY:'synthetic-public-key',GRIDEX_MOBILE_DOCUMENT_ORIGINS:'https://files.test'};
 for(const [key,value] of Object.entries(configuration)) {
  const previous=process.env[key];process.env[key]=value;
  t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous;});
 }
 const visited=[];
 globalThis.__mobileReadFixture={
  createClient:()=>({auth:{getUser:async()=>({data:{user:{id:'owned-user',email_confirmed_at:'2026-12-08T00:00:00Z'}}})},
   from:()=>({select(){return this;},eq(){return this;},maybeSingle:async()=>({data:{customer_number:'owned-number'}})})}),
  async resource(identity,resource,_reference,query) {
   assert.equal(identity.userId,'owned-user');assert.equal(resource,'documents');
   assert.ok([...query.keys()].every(key=>key==='cursor'));visited.push(query.get('cursor'));
   if(!query.has('cursor'))return {data:[{document_reference:'owned',version:'new',secure_url:'https://files.test/new.pdf'}],
    page:{has_more:true,next_cursor:'old-page'}};
   return {data:[{document_reference:'owned',version:'old',secure_url:'https://files.test/old.pdf'}],page:{has_more:false,next_cursor:null}};
  },
 };
 t.after(()=>delete globalThis.__mobileReadFixture);
 const {GET}=await import('../app/api/mobile/customer/documents/[id]/open/route.ts');
 const open=version=>GET(new Request(`https://mobile.test/api/mobile/customer/documents/owned/open?version=${version}`,{
  headers:{authorization:'Bearer verified-customer-token'},
 }),{params:Promise.resolve({id:'owned'})});
 const response=await open('old');assert.equal(response.status,200);
 const body=await response.json();
 assert.equal(parseDocumentLink(body,'owned','customerDocument','old'),'https://files.test/old.pdf');
 assert.throws(()=>parseDocumentLink(body,'owned','customerDocument','new'));
 assert.deepEqual(visited,[null,'old-page']);
 assert.equal((await open('unavailable')).status,503);
});

test('invoice adjustments survive the web detail and native list/detail roundtrip without local settlement', async () => {
 const {invoiceDetail} = await import('../lib/mobile/customerDetails.ts');
 const {normalizeResource} = await import('../lib/mobile/customerResources.ts');
 const {invoiceAdjustmentLines} = await import('../packages/mobile-foundation/src/invoiceAdjustments.ts');
 const {parseInvoiceDetail,invoiceDetailListRow} = await import('../apps/mobile/src/detailData.ts');
 for(const [fields, expected] of [
   [{amount_to_pay:0,remaining_amount:0,credited_amount:0},0],
   [{amount_to_pay:75,remaining_amount:15,credited_amount:60},15],
   [{amount_to_pay:35},35],
   [{remaining_amount:null,credited_amount:null},undefined],
   [{amount_to_pay:20,remaining_amount:null,credited_amount:null},undefined],
   [{},undefined],
 ]) {
   const invoice={invoice_reference:'one',amount_inc_vat:125,status:'issued',currency:'SEK',...fields};
   const [list]=parseCustomerRows('invoices',{data:{invoices:normalizeResource('invoices',{data:[invoice]})}});
   const web=invoiceDetail({data:{invoice,documents:[],lines:[]}},'one',[]);
   const native=parseInvoiceDetail({data:{invoiceDetail:[web]}},'one');
   for(const row of [list,web,native,invoiceDetailListRow(native,list)]) {
     assert.equal(row.amount,125);
     const due=(status,paidAt)=>invoiceAdjustmentLines(row,status,paidAt,row.amount).find(line=>line.label==='Att betala')?.amount;
     assert.equal(due('issued'),expected);
     assert.equal(due('paid'),undefined);
     assert.equal(due('sent','2026-12-01'),undefined);
     assert.equal(due('cancelled'),undefined);
   }
 }
 assert.throws(()=>normalizeResource('invoices',{data:[{invoice_reference:'one',amount_to_pay:-1}]}));
});

test('app preserves a recorded revocation and document binding including legacy responses',()=>{
 const [poa]=parseCustomerRows('powers',{data:{powers:extraRows('powers',{data:[{power_of_attorney_reference:'p',scopes:['supplier_switch'],revoked_at:'2026-12-25T13:00:00Z'}]})}});
 assert.equal(poa.revokedAt,'2026-12-25T13:00:00Z');
 assert.equal(poa.scope,'supplier_switch');
 const [doc]=parseCustomerRows('documents',{data:{documents:extraRows('documents',{data:[{document_reference:'d',contract_reference:'c'}]})}});
 assert.equal(doc.contractReference,'c');
});

test('file actions require configured origins, without hiding metadata-only listings with a fresh lookup',async()=>{
 const {documentAllowsLookup}=await import('../lib/mobile/customerDetails.ts');
 const published={status:'published'};
 const origins=['https://files.example.test'];
 assert.equal(documentAllowsLookup(published,[]),false);
 assert.equal(documentAllowsLookup(published,origins),true);
 assert.equal(documentAllowsLookup({...published,secure_url:null},origins),false);
 assert.equal(documentAllowsLookup({...published,secure_url:'https://other.invalid/file'},origins),false);
 assert.equal(documentAllowsLookup({...published,secure_url:origins[0]+'/file'},origins),true);
});

test('native archive verifies bytes, reference and metadata before opening a file', async () => {
  const { verifiedArchiveBytes, archivePdfPath } = await import('../apps/mobile/src/archivePdf.ts');
  const { createHash } = await import('node:crypto');
  const pdf = Buffer.from('%PDF-1.7 synthetic');
  const reference = 'archive:one';
  const hash = createHash('sha256').update(pdf).digest('hex');
  const response = (bytes=pdf, type='application/pdf') => new Response(bytes, { headers: {
    'content-type': type, 'x-gridex-document-sha256': hash, 'x-gridex-verification-reference': reference,
  } });
  assert.equal(archivePdfPath('/archive', reference), '/archive/archive%3Aone');
  assert.throws(() => archivePdfPath('/archive', '../other'));
  assert.deepEqual(Buffer.from(await verifiedArchiveBytes(response(), reference, hash)), pdf);
  await assert.rejects(verifiedArchiveBytes(response(), reference, '0'.repeat(64)));
  await assert.rejects(verifiedArchiveBytes(response(), reference+'wrong', hash));
  await assert.rejects(verifiedArchiveBytes(response(Buffer.from('different')), reference, hash));
  await assert.rejects(verifiedArchiveBytes(response(pdf, 'text/html'), reference, hash));
});
