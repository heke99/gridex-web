import * as React from 'react'
import {Alert,Text,TextInput,View,Pressable,ScrollView} from 'react-native'
import {fieldError,series,forecastView,type Period,type Metric,areas,fields,weekdays,labels,summary,local,type Form,type PlanCall,type Car} from '../../../packages/mobile-foundation/src/energyPlan'
import {useFamilySharing,useVehicleChoice,useDeparture,phaseOptions,inverterOptions,batteryTrials,useBatterySites,useBatteryPreview,useEnergyPlan} from '../../../packages/mobile-foundation/src/useEnergyPlan'
import type {MobileBrand} from '../../../packages/mobile-foundation/src/brand'

type Props={theme:MobileBrand['theme'];call:PlanCall;account:string}
export function confirmDraftLoss(dirty:boolean,proceed:()=>void){
 if(!dirty){proceed();return}
 Alert.alert('Lämna osparade ändringar?','Ändringarna i laddschemat försvinner om du fortsätter.',[
   {text:'Stanna kvar',style:'cancel'},{text:'Fortsätt',style:'destructive',onPress:proceed}
 ])
}
export function EnergyEditor({cars,nextOnly,family,onDirty,...props}:Props&{onDirty?:(value:boolean)=>void;family?:boolean;cars:Car[];nextOnly?:boolean}){
 const [dirty,setDirty]=React.useState(false)
 React.useEffect(()=>{onDirty?.(dirty);return ()=>onDirty?.(false)},[dirty,onDirty])
 const {vehicle,choose}=useVehicleChoice(React,props.account,cars,!!nextOnly)
 if(nextOnly)return <View style={{gap:8}}>
  <Text accessibilityRole="header" style={{color:props.theme.text}}>Nästa avresa för tilldelad bil</Text>
  {!cars.length&&<Text style={{color:props.theme.text}}>Ingen bil är tilldelad.</Text>}
  {cars.map(car=><Departure key={props.account+car.id} {...props} car={car}/>)}
 </View>
 return <View style={{gap:8}}>
  <Text accessibilityRole="header" style={{color:props.theme.text}}>Smartladdning · Välj bil</Text>
  {!cars.length&&<Text style={{color:props.theme.text}}>Lägg till en bil för att planera laddning manuellt.</Text>}
  <ScrollView horizontal>{cars.map(car=><Pressable accessibilityRole="button" accessibilityState={{selected:car.id===vehicle}} key={car.id} onPress={()=>confirmDraftLoss(dirty,()=>choose(car.id===vehicle?'':car.id))}>
   <Text style={{padding:14,textDecorationLine:car.id===vehicle?'underline':'none',color:car.id===vehicle?props.theme.accent:props.theme.text}}>{car.plate}</Text></Pressable>)}</ScrollView>
  {cars.some(c=>c.id===vehicle)&&<Editor {...props} onDirty={setDirty} vehicle={vehicle} key={props.account+vehicle}/>}
  {family&&vehicle&&<FamilySharing owner={{account:props.account,vehicle}} call={props.call} theme={props.theme} key={'family'+props.account+vehicle}/>}
 </View>
}
function Editor({account,vehicle,call,theme,onDirty}:Props&{vehicle:string;onDirty:(value:boolean)=>void}){
 const [metric,setMetric]=React.useState<Metric>("kwh")
 const {dirty,planningSites,unavailableSite,location,locations,historyPage,groups,addGroup,removeGroup,toggleExtra,groupError,preferences,noticeMessage,periodReport,form:f,change,toggle,run,busy,plan,message,actions,validate}=useEnergyPlan(React,account,vehicle,call)
 React.useEffect(()=>{onDirty(dirty);return ()=>onDirty(false)},[dirty,onDirty])
 const text={color:theme.text}
 const [measuredMetric,setMeasuredMetric]=React.useState<Metric>('kwh')
 const [quarter,setQuarter]=React.useState<number|null>(null)
 const measured=periodReport?.graph(measuredMetric)
 const selectedQuarter=measured?.points.findIndex(pt=>pt.key===quarter)??-1
 const [period,setPeriod]=React.useState<Period>('all')
 const [selected,setSelected]=React.useState('')
 const [focus,setFocus]=React.useState<number|null>(null)
 const periods={all:'Hela förslaget',day:'Dygn',month:'Månad'}
 const graph=plan?forecastView(plan,period,selected,metric,focus,f):null
 const selectedIndex=graph?.slots.findIndex(slot=>slot.from===focus)??-1
 const offset=Math.floor(Math.max(0,selectedIndex)/4)*4
 const button=(label:string,active:boolean,fn:()=>void)=><Pressable key={label} disabled={busy} accessibilityRole="button"
  accessibilityState={{selected:active,disabled:busy}} onPress={fn} style={{padding:12,minHeight:44,borderRadius:8,borderWidth:1,borderColor:active?theme.accent:theme.muted}}>
  <Text style={{color:active?theme.accent:theme.text,textDecorationLine:active?'underline':'none'}}>{label}</Text></Pressable>
 const inputs=(keys:(keyof Form)[])=>fields(f).filter(([k])=>keys.includes(k)).map(([k,label])=><View key={k}><Text style={text}>{label}</Text>
   <TextInput inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel={label} editable={!busy} value={String(f[k]??'')} onChangeText={v=>change({[k]:v})} style={{...text,minHeight:44,borderBottomWidth:1,borderColor:theme.muted}}/>{validate&&<Text style={text}>{fieldError(f,k)}</Text>}</View>)
 return <View style={{gap:10}}>
  <Text style={text}>Förslag från nu i svensk tid. Du styr själv laddningen. Hämta schemat innan du ändrar det.</Text>
  {planningSites&&<View><Text style={text}>Plats för veckoschemat</Text>
   {unavailableSite&&<Text accessibilityRole="alert" style={text}>Den sparade kopplingen är inte längre tillgänglig. Hämta på nytt eller välj en annan plats.</Text>}
   {planningSites.map(s=>button(s.label,s.selected,s.choose))}</View>}
  <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{weekdays.map((d,i)=>button(d,f.days.includes(i+1),()=>toggle(i+1)))}</View>
  <View style={{flexDirection:'row',gap:4}}>{button('Vardagar',false,()=>change({days:[1,2,3,4,5]}))}{button('Helg',false,()=>change({days:[6,7]}))}</View>
  {!f.days.length&&<Text style={text}>Välj minst en veckodag.</Text>}
  {inputs(['departure','once'])}
  <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{(['kWh','%'] as const).map(unit=>button(unit,f.unit===unit,()=>{if(unit!==f.unit)change({unit,amount:'',extraAmount:'',minSoc:''})}))}</View>
  {inputs(['amount','capacity','efficiency','soc','kw'])}
  <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{Object.entries(labels).map(([k,label])=>button(label,f.kind===k,()=>change({kind:k as Form['kind']})))}</View>
  {f.kind==='spot'&&<View style={{flexDirection:'row',flexWrap:'wrap'}}>{areas.map(area=>button(area,f.area===area,()=>change({area})))}</View>}
  {inputs(['ore'])}
  {groups&&<>
   {inputs(['minSoc'])}
   <Text style={text}>Hög prioritet kan ge andra bilar längre väntetid vid delad effekt. Det manuella förslaget räknar bara på din bil.</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap'}}>{['1','2','3'].map(n=>button('Prioritet '+n,(f.priority??'2')===n,()=>change({priority:n})))}</View>
  </>}
  {groups&&(f.extraDays?<View style={{gap:8}}>
   <Text accessibilityRole="header" style={text}>Andra daggruppen</Text>
   <Text style={text}>Effekt, pris och måltyp är gemensamma. Bara nästa gång gäller nästa schemalagda dag och den daggruppens mål.</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap'}}>{weekdays.map((day,i)=>button('Andra gruppen '+day,!!f.extraDays?.includes(i+1),()=>toggleExtra(i+1)))}</View>
   {!!groupError&&<Text style={text}>{groupError}</Text>}
   {inputs(['extraDeparture','extraAmount'])}
   {button('Använd andra gruppen',!!f.extraEnabled,()=>change({extraEnabled:!f.extraEnabled}))}
   {button('Ta bort andra gruppen',false,()=>Alert.alert('Ta bort andra daggruppen när du sparar?',undefined,[{text:'Avbryt'},{text:'Ta bort',onPress:removeGroup}]))}
  </View>:button('Lägg till en daggrupp',false,addGroup))}
  {actions.map(([key,label])=>button(label,false,()=>key==='clear'?Alert.alert('Rensa bilens schema?',undefined,[{text:'Avbryt'},{text:'Rensa',onPress:()=>void run(key)}]):void run(key)))}
  <Text accessibilityLiveRegion="polite" style={text}>{busy?'Hämtar…':message}</Text>
  {preferences.length>0&&<><Text style={text}>Lokala testaviseringar för denna schemaversion</Text>
   {preferences.map(item=>button(item.label,item.active,item.toggle))}
   <Text style={text}>{noticeMessage}</Text></>}
  {locations.length>0&&<><Text style={text}>Välj plats och uttag för avslutade provpass</Text>
   <ScrollView horizontal>{locations.map(site=>button(site.label,location?.id===site.id,()=>{
    setQuarter(null);void historyPage(undefined,site)
   }))}</ScrollView></>}
  {location&&<Text style={text}>Visar mätvärden för {location.label}</Text>}
  {periodReport&&measured&&<><Text accessibilityRole="header" style={text}>{periodReport.title}</Text>
   <Text style={text}>{periodReport.total}</Text>
   {periodReport.months.map(m=><Text key={m} style={text}>{m}</Text>)}
   <ScrollView horizontal>{periodReport.choices.map(({label,selection})=>button(label,false,()=>{setQuarter(null);void historyPage(selection)}))}</ScrollView>
   <Text style={text}>Syntetiska boxvärden och provpriser inklusive moms och påslag. Grått anger en lucka.</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{Object.entries(series).map(([key,label])=>button('Uppmätt · '+label,measuredMetric===key,()=>setMeasuredMetric(key as Metric)))}</View>
   <ScrollView horizontal>{measured.points.map((pt,i)=><Pressable key={pt.key} accessibilityRole="button" accessibilityLabel={periodReport.rows[i]}
    accessibilityState={{selected:quarter===pt.key}} onPress={()=>setQuarter(pt.key)} style={{width:110}}>
    <View style={{height:102}}>
     <View style={{position:'absolute',height:1,width:110,bottom:measured.baseline,backgroundColor:theme.muted}}/>
     <View style={{position:'absolute',bottom:pt.missing?0:pt.bottom,height:pt.missing?100:pt.height,width:90,backgroundColor:pt.missing?theme.muted:pt.negative?'#fbbf24':theme.accent}}/>
    </View>
    <Text style={{...text,textDecorationLine:quarter===pt.key?'underline':'none'}}>{pt.label}</Text>
   </Pressable>)}</ScrollView>
   <Text accessibilityLiveRegion="polite" style={text}>{selectedQuarter<0?'Välj en uppmätt kvart.':periodReport.rows[selectedQuarter]}</Text>
   {periodReport.rows.map((row,i)=><Text key={i} style={text}>{row}</Text>)}</>}
  {plan&&graph&&<>{summary(plan,f).map((s,i)=><Text key={i} style={text}>{s}</Text>)}
   <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{Object.entries(periods).map(([k,label])=>button(label,period===k,()=>{setPeriod(k as Period);setSelected('');setFocus(null)}))}</View>
   {period!=='all'&&<ScrollView horizontal>{graph.keys.map(k=>button(k,k===graph.active,()=>{setSelected(k);setFocus(null)}))}</ScrollView>}
   <Text style={text}>{graph.caption}</Text>
   <Text accessibilityLiveRegion="polite" style={text}>{graph.selected??'Välj en kvart för pris och energimängd.'}</Text>
   <Text style={text}>Per kvart · {plan.shared?'delad effekt kan variera':'konstant effekt under laddning'} · grått anger saknat värde</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>{Object.entries(series).map(([k,label])=>button(label,metric===k,()=>setMetric(k as Metric)))}</View>
   {graph.slots.length>4&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:4}}>
    {offset>0&&button('Föregående intervall',false,()=>setFocus(graph.slots[offset-4].from))}
    {offset+4<graph.slots.length&&button('Nästa intervall',false,()=>setFocus(graph.slots[offset+4].from))}
    {graph.slots.findIndex((slot,i)=>i>=offset+4&&slot.kwh>0)>-1&&button('Nästa laddkvart',false,()=>{
     const slot=graph.slots.find((s,i)=>i>=offset+4&&s.kwh>0)
     if(slot)setFocus(slot.from)
    })}
   </View>}
   <Text style={text}>Kvart {offset+1}–{Math.min(offset+4,graph.slots.length)} av {graph.slots.length} · {local(graph.slots[offset].from)}</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap'}}>{graph.slots.slice(offset,offset+4).map((s,i)=>{
    const point=graph.points[offset+i]
    return <Pressable accessibilityRole="button" accessibilityLabel={graph.detail(s)} accessibilityState={{selected:focus===s.from}} onPress={()=>setFocus(s.from)} key={s.from} style={{flexGrow:1,flexBasis:'25%',minWidth:44,paddingHorizontal:2}}>
     <View style={{height:102}}>
      <View style={{position:'absolute',height:1,width:'100%',bottom:graph.baseline,backgroundColor:theme.muted}}/>
      <View style={{position:'absolute',bottom:point.missing?0:point.bottom,height:point.missing?100:point.height,width:'100%',backgroundColor:point.missing?theme.muted:point.negative?'#fbbf24':theme.accent}}/>
     </View>
     <Text style={{...text,textAlign:'center',textDecorationLine:focus===s.from?'underline':'none'}}>{offset+i+1}</Text>
    </Pressable>
   })}</View>
   {graph.slots.slice(offset,offset+4).map((s,i)=><Text key={s.from} style={text}>{offset+i+1}. {graph.detail(s)}</Text>)}</>}
 </View>
}

export function IndependentBatteryEditor({theme,call}:Omit<Props,'account'>){
 const {sites,selected,select,status,load}=useBatterySites(React,call)
 return <View style={{gap:8}}>
   <Pressable accessibilityRole="button" onPress={()=>void load()}><Text style={{color:theme.accent,padding:14}}>Hämta batteriplatser utan laddabonnemang</Text></Pressable>
   <Text accessibilityLiveRegion="polite" style={{color:theme.text}}>{status}</Text>
   {sites.map(s=><Pressable key={s.account} accessibilityRole="button" accessibilityState={{selected:s.account===selected}}
     onPress={()=>select(s.account===selected?'':s.account)}><Text style={{color:theme.accent,padding:14,textDecorationLine:s.account===selected?'underline':'none'}}>{s.label}</Text></Pressable>)}
   {!!selected&&<BatteryEditor key={selected} account={selected} call={call} theme={theme} independent/>}
 </View>
}
export function BatteryEditor({account,theme,call,independent=false}:Props&{independent?:boolean}){
 const {values,change,message,calculate,phase,detailed,trialRows,fields:inputs}=useBatteryPreview(React,account,call,independent)
 const [open,toggle]=React.useState(false)
 const text={color:theme.text}
 return <View style={{gap:8}}>
  <Pressable accessibilityRole="button" accessibilityState={{expanded:open}} onPress={()=>toggle(!open)}>
    <Text style={{color:theme.accent,padding:14}}>Batteri och sol · manuell prognos</Text>
  </Pressable>
  {open&&<>
   <Text style={text}>Avstängt läge och egenanvändning gäller en kvart med oförändrad last. Ingen styrning. {detailed?'Ange bruttolast utan batteri och solproduktion var för sig.':'Fasgränser ingår inte.'}</Text>
   <Text style={text}>Batteriets anslutning</Text>
   <View style={{flexDirection:'row',flexWrap:'wrap'}}>{phaseOptions.map(option=>
    <Pressable key={option} accessibilityRole="button" accessibilityState={{selected:option===phase}}
      onPress={()=>change('phase',option)}><Text style={{color:option===phase?theme.accent:theme.text,padding:14,textDecorationLine:option===phase?'underline':'none'}}>
      {option}</Text></Pressable>)}</View>
   {detailed&&<><Text style={text}>Växelriktare</Text>
    {inverterOptions.map(([id,label])=><Pressable key={id} accessibilityRole="button"
     accessibilityState={{selected:id===values.inverter}} onPress={()=>change('inverter',id)}>
     <Text style={{color:id===values.inverter?theme.accent:theme.text,padding:14,textDecorationLine:id===values.inverter?'underline':'none'}}>{label}</Text>
    </Pressable>)}</>}
   {inputs.map(([key,label])=><View key={key}><Text style={text}>{label}</Text>
    <TextInput testID={`battery-value-${key}`} inputAccessoryViewID="gridex-keyboard-tools" accessibilityLabel={label} keyboardType="decimal-pad" value={values[key]??''} onChangeText={v=>change(key,v)}
      style={{...text,minHeight:44,borderBottomWidth:1,borderColor:theme.muted}}/></View>)}
   {(['off','self'] as const).map(mode=><Pressable accessibilityRole="button" key={mode} onPress={()=>void calculate(mode)}>
    <Text style={{color:theme.accent,padding:14}}>{mode==='off'?'Beräkna avstängt läge':'Beräkna egenanvändning'}</Text></Pressable>)}
   {process.env.EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL==='true'&&<>
    <Text style={text} accessibilityRole="header">Prisoptimering · syntetiska avtal</Text>
    {!detailed?<Text style={text}>Välj batteriets fasanslutning för att prova prisoptimering.</Text>:
      batteryTrials.map(([id,label])=><Pressable key={id} accessibilityRole="button" onPress={()=>void calculate('trial',id)}>
       <Text style={{color:theme.accent,padding:14}}>{'Prova '+label.toLowerCase()}</Text>
      </Pressable>)}
   </>}
   <Text accessibilityLiveRegion="polite" style={text}>{message}</Text>
   {trialRows.map(row=><Text key={row} style={text}>{row}</Text>)}
  </>}
 </View>
}

function Departure({theme,account,car,call}:Props&{car:Car}){
 const {read,message,busy}=useDeparture(React,account,car.id,call)
 return <View><Pressable accessibilityRole="button" disabled={busy} onPress={read} style={{minHeight:48,justifyContent:'center'}}>
  <Text style={{color:theme.accent}}>Visa nästa avresa · {car.plate}</Text></Pressable>
  <Text accessibilityLiveRegion="polite" style={{color:theme.text}}>{message}</Text></View>
}

export function FamilySharing({call,owner,theme}:Omit<Props,'account'>&{owner?:{account:string;vehicle:string}}){
 const {code,setCode,status,busy,actions,rows}=useFamilySharing(React,call,owner)
 const button=(label:string,run:()=>Promise<void>)=><Pressable key={label} disabled={busy} accessibilityRole="button"
  style={{minHeight:48,justifyContent:'center'}} onPress={run}><Text style={{color:theme.accent}}>{label}</Text></Pressable>
 return <View style={{gap:8}}>
  <Text accessibilityRole="header" style={{color:theme.text}}>{owner?'Dela bilens avresetid':'Familj · ta emot avresetid'}</Text>
  <Text style={{color:theme.text}}>{owner?'Kontrollera koden direkt med mottagaren. Endast nästa avresetid delas i 24 timmar.':'Ge koden direkt till bilägaren. Efter godkännande kan du se nästa avresetid i 24 timmar. Du kan inte styra bilen.'}</Text>
  {owner?<TextInput accessibilityLabel="Mottagarkod" placeholder="Mottagarkod" autoCapitalize="none" autoCorrect={false}
    style={{color:theme.text,borderColor:theme.text,borderWidth:1,padding:12}} value={code} editable={!busy} maxLength={36} onChangeText={setCode}/>
    :code?<Text selectable style={{color:theme.text}}>{code}</Text>:null}
  {actions.map(([label,run])=>button(label,run))}
  <Text accessibilityLiveRegion="polite" style={{color:theme.text}}>{status}</Text>
  {rows.map(row=><View key={row.id}><Text style={{color:theme.text}}>{row.label}</Text>
   {button('Avsluta delning '+row.id.slice(0,8),row.revoke)}</View>)}
 </View>
}
