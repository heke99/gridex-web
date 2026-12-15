const fields={
 contracts:['name','status','startDate'],sites:['address','postalCode','city','facilityId','priceArea','status'],invoices:['number','status','currency','dueDate','paidAt','amount'],
 support:['title','description','status','createdAt','updatedAt'],profile:['name','email','phone','customerNumber','customerType','status'],notifications:['title','message','severity','status','readAt','createdAt'],
 documents:['title','type','version','status','createdAt','availability'],powers:['scope','status','acceptedAt','validFrom','validTo'],acceptances:['type','documentCode','version','acceptedAt','source'],
 invoiceDetail:['number','status','currency','amount','dueDate','issuedAt','periodStart','periodEnd'],supportDetail:['title','description','status','createdAt','updatedAt','moreMessages'],
};
const project=(row,keys)=>{
 if(!row||typeof row!=='object'||typeof row.reference!=='string'||!row.reference)throw new Error('Missing reference');
 return Object.fromEntries(['reference',...keys].map(k=>{const value=row[k];if(k!=='reference'&&value!==null&&!(typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value)))throw new Error('Invalid field');return [k,value];}));
};

const invoiceDatePattern = /^(\d{4}-\d{2}-\d{2})(?:[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?$/i;
const stockholmDate = new Intl.DateTimeFormat('sv-SE', {
 timeZone: 'Europe/Stockholm',
 year: 'numeric',
 month: '2-digit',
 day: '2-digit',
});

/** @param {unknown} value */
function invoiceBoundary(value) {
 if (typeof value !== 'string') return null;
 const input = value.trim();
 const day = invoiceDatePattern.exec(input)?.[1];
 if (!day) return null;

 const midnight = new Date(`${day}T00:00:00Z`);
 if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) return null;
 if (input === day) return { day, timestamp: null };

 const instant = new Date(input);
 const timestamp = instant.getTime();
 if (!Number.isFinite(timestamp)) return null;
 const { year, month, day: localDay } = Object.fromEntries(
  stockholmDate.formatToParts(instant).map(part => [part.type, part.value]),
 );
 return year.length <= 4 ? { day: `${year.padStart(4, '0')}-${month}-${localDay}`, timestamp } : null;
}

/**
 * Invoice periods use Stockholm calendar dates. Preserve verified boundaries
 * and omit contradictory pairs so an invalid period cannot obscure a valid invoice.
 * @param {unknown} start
 * @param {unknown} end
 */
export function projectInvoicePeriod(start, end) {
 const from = invoiceBoundary(start);
 const to = invoiceBoundary(end);
 if (from && to && (from.day > to.day ||
     (from.timestamp !== null && to.timestamp !== null && from.timestamp > to.timestamp))) return {};
 return {
  ...(from ? { periodStart: from.day } : {}),
  ...(to ? { periodEnd: to.day } : {}),
 };
}

export function projectCustomerItems(kind,items){
 if(!fields[kind])throw new Error('Unsupported projection');
 return items.map(row=>{
  const out=project(row,fields[kind]);
  if(kind==='invoices'){
   Object.assign(out,projectInvoicePeriod(row.periodStart,row.periodEnd));
  }
  if(kind==='invoiceDetail'){
   if(!Array.isArray(row.lines)||!Array.isArray(row.documents))throw new Error('Invalid invoice');
   out.lines=row.lines.map(v=>project(v,['description','quantity','unitPrice','amountExVat','vatAmount','amountIncVat']));
   out.documents=row.documents.map(v=>project(v,['title','type','available']));
  }
  if(kind==='supportDetail'){
   if(!Array.isArray(row.messages))throw new Error('Invalid messages');
   out.messages=row.messages.map(v=>{if(v.visibility!==undefined&&v.visibility!=='public')throw new Error('Nonpublic message');return project(v,['author','kind','body','createdAt']);});
  }
  return out;
 });
}
