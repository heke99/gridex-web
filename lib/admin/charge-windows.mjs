// Shared pure quarter-hour allocation. Times are UTC milliseconds and rates are öre/kWh.
const quarter=900000;
export function allocateWindows({now,deadline,required,kw,tariff,rates,goal,soc}){
  const slots=[];
  for(let t=Math.floor(now/quarter)*quarter;t<deadline;t+=quarter){
    const from=Math.max(now,t),to=Math.min(deadline,t+quarter);
    const ore=tariff.kind==='spot'?rates.get(t)??null:tariff.ore??null;
    slots.push({from,to,ore,kwh:0,cost:null});
  }
  const complete=slots.every(s=>s.ore!==null);
  const order=complete?[...slots].sort((a,b)=>a.ore-b.ore||a.from-b.from):slots;
  // Power is constant. Round the total duration once so a split quarter
  // cannot add a millisecond when the remaining kWh is converted back to time.
  const duration=Math.ceil(required/kw*3600000);
  let left=required,finished=now,cost=0,remainingMs=duration;
  for(const s of order){
    if(left<1e-8)break;
    s.kwh=Math.min(left,kw*(s.to-s.from)/3600000);
    left-=s.kwh;
    const usedMs=Math.min(remainingMs,s.to-s.from);
    remainingMs-=usedMs;
    finished=Math.max(finished,s.from+usedMs);
    if(s.ore!==null){s.cost=s.kwh*s.ore/100;cost+=s.cost;}
  }
  // A single customer tariff applies to the whole delivery, even across a partial quarter.
  if(complete&&tariff.kind!=='spot')cost=(required-left)*tariff.ore/100;
  return {execution:'not_dispatched',deadline,required,delivered:required-left,
    missing:left<1e-8?0:left,ready:left<1e-8?finished:null,earliest:now+duration,
    projected:goal.unit==='%'?Math.min(100,soc+(required-left)*goal.efficiency*100/goal.capacity):null,
    complete,cost:complete?cost:null,slots};
}
