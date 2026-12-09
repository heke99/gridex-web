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
