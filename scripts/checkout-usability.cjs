// LONG_ONLY=1 runs only the 24-item touch/desktop matrix. STRICT_LAYOUT=1 rejects hidden methods or clipped rows.
// Chromium rehearsal with simulated payment callbacks. No bank or store connection.
const {build}=require('esbuild'), {chromium}=require('playwright'),assert=require('node:assert/strict');
const source=`
import React from 'react';
import {createRoot} from 'react-dom/client';
import {ThemeProvider,CssBaseline} from '@mui/material';
import {makeTheme} from '../../theme';
import {registerTokens} from '../../design/tokens';
import {PaymentScreen} from './payment/PaymentScreen';
import {PaymentDialog} from './PaymentDialog';
import {fKeyMap} from './payment/paymentModel';
import {DEFAULT_SETTINGS} from '../../lib/posFloor';
const methods=[['CASH','Nakit'],['CARD','Kredi kartı'],['MEAL_CARD','Multinet'],['ACCOUNT','Cari hesap'],['UNPAID','Ödenmez']].map(([kind,name],i)=>({method:{kind,name,id:String(i),showChangeCalculator:i===0,allowTip:i===1,terminalType:i===1?'CARD':'NONE'},disabled:null}));
const theme=makeTheme('dark', registerTokens('dark'));
const noop=()=>{};
function App({longTicket=false}){
const [split,setSplit]=React.useState(null),[step,setStep]=React.useState(null);
const items=longTicket ? Array.from({length:24},(_,i)=>['Bol kaşarlı karışık pide '+(i+1),15000]) : [['Latte',9000],['San Sebastian',18500]];
const lines=items.map(([name,price],i)=>({name,id:String(i),quantity:1,unitPrice:price,displayUnitPrice:price,displayTotal:price,unpaidNet:price,netTotal:price,paidQuantity:0,paidAmount:0,total:price,children:[]}));
const total=lines.reduce((sum,line)=>sum+line.total,0);
const [payments,setPayments]=React.useState([]);
const paidTotal=payments.reduce((a,p)=>a+p.amount,0);
const t={id:'t',status:'OPEN',tableName:'Bahçe 1',number:23,total,remaining:total-paidTotal,payments,lines,paidTotal,pendingTotal:0,split};
return <ThemeProvider theme={theme}><CssBaseline/><PaymentScreen open ticket={t} methods={methods.slice(0,longTicket?5:2)} settings={{...DEFAULT_SETTINGS,defaultPaymentAmount:'REMAINING',tipsEnabled:longTicket,tipPresets:[5,10,15]}} fKeys={fKeyMap(methods.map(m=>m.method))} busy={false} online suspended={!!step} blocked={null} onChoose={(method,intent,tip)=>{window.chosenAmount=intent.amount;setStep({...intent,tip,method,remaining:t.remaining})}} onSplit={async(parts)=>setSplit(parts?{mode:'EQUAL',parts,paidParts:0}:null)} onSplitGroups={noop} onCloseTicket={async()=>window.closes++} onVoid={noop} onEdit={noop} onWait={noop} onClose={()=>window.closedPayment=true}/><PaymentDialog step={step} onClose={()=>setStep(null)} onConfirm={async data=>{window.result.push(data.amount);setPayments([...payments,{...data,id:String(payments.length),name:step.method.name,kind:step.method.kind,status:'SUCCESS',createdAt:new Date().toISOString(),takenByName:'Deneme'}]);if(split)setSplit(split.paidParts+1===split.parts?null:{...split,paidParts:split.paidParts+1});setStep(null)}}/></ThemeProvider>
}
let i=0;
const root=createRoot(document.getElementById('root'));window.reset=(longTicket=false)=>{window.chosenAmount=null;window.result=[];window.closes=0;root.render(<App key={++i} longTicket={longTicket}/>)};window.reset(true);
`;
(async()=>{
const bundle=await build({stdin:{contents:source,resolveDir:require('node:path').join(__dirname,'../apps/web/src/pages/pos'),loader:'tsx'},write:false,bundle:true,minify:true,jsx:'automatic',define:{'import.meta.env':'{ "VITE_POS_DEMO":"1" }','__APP_VERSION__':'"test"','process.env.NODE_ENV':'"production"'}});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});try{
const regressions=[];
await Promise.all([[844,390,true],[320,568,true],[390,844,true],[768,1024,true],[1024,768,true],[1366,768,true],[1366,768,false]].map(async([w,h,touch])=>{
const page=await browser.newPage({viewport:{width:w,height:h},hasTouch:touch});page.setDefaultTimeout(10000);page.on('pageerror',e=>console.log('error',e.message));
await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForTimeout(310);
const btn=n=>page.getByRole('button',{name:n,exact:typeof n==='string'}).first();
const click=async n=>{if(touch)await btn(n).tap();else await btn(n).click();await page.waitForTimeout(90)};
const measure=async n=>btn(n).evaluate(e=>{const b=e.getBoundingClientRect(),y=Math.round(b.y),x=Math.round(b.x),h=Math.round(b.height),w=Math.round(b.width);return [y,y+h,e.contains(document.elementFromPoint(x+w/2,y+h/2))&&b.bottom<=innerHeight&&b.y>=0,w,h]});

// Measure payment controls before scrolling or switching to ticket details.
await btn('Nakit ile öde').waitFor();
await page.evaluate(async()=>{await Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})))});
const layout=await page.evaluate(()=>{
  const title=document.querySelector('h1');
  const scrollAreas=[...document.querySelectorAll('div,ul,section')]
    .filter(e=>e.scrollHeight>e.clientHeight+2 && ['auto','scroll'].includes(getComputedStyle(e).overflowY))
    .map(e=>[e.tagName,e.clientHeight,e.scrollHeight]);
  return {titleClipped:title.scrollWidth>title.clientWidth,scrollAreas};
});
for(const [key,name] of [['cash','Nakit ile öde'],['card','Kredi kartı ile öde'],['third',/1\/3/]]) {
  const [, ,visible,width,height]=await measure(name);
  layout[key]={visible,width,height};
}
const details='Adisyon ayrıntıları';
const back='Ödemeye dön';
layout.detailToggle=await btn(details).isVisible();
if(layout.detailToggle) {
  layout.detailVisible=(await measure(details))[2];
  await click(details);
}
const rows=page.getByRole('checkbox');
await rows.nth(23).waitFor({state:'attached'});
assert.equal(await rows.count(),24);
layout.groupVisible=(await measure('Kişilere böl'))[2];
Object.assign(layout,await rows.first().evaluate(row=>{
  const list=row.closest('ul');
  const rect=row.getBoundingClientRect();
  const hit=y=>row.contains(document.elementFromPoint(rect.x+rect.width/2,y));
  return {listHeight:list.clientHeight,rowHeight:row.offsetHeight,firstVisible:hit(rect.top+2)&&hit(rect.bottom-2)};
}));
const last=rows.last();
if(touch)await last.tap();else await last.click();
assert.equal(await last.isChecked(),true,'Last item must be selectable');
if(layout.detailToggle) {
  layout.backVisible=(await measure(back))[2];
  await click(back);
  await btn('Nakit ile öde').waitFor();
}
await click('Nakit ile öde');
assert.equal(await page.evaluate(()=>window.chosenAmount),15000,'Selected line amount must survive returning to payment');
console.log('LONG',JSON.stringify({w,h,touch,...layout,lastSelected:true}));
if(layout.titleClipped || !layout.third.visible || !layout.firstVisible || !layout.groupVisible || !layout.cash.visible || !layout.card.visible ||
  (layout.detailToggle && (!layout.detailVisible || !layout.backVisible))) regressions.push([w,h,touch]);
if(process.env.LONG_ONLY==='1' || w===844) return page.close();

let hidden=0,total=0,closed=0,taps=0;
const action=async (n,out)=>{const m=await measure(n);if(!m[2]){out.push(String(n));hidden++}await click(n);taps++};
for(let r=0;r<Number(process.env.ROUNDS||2);r++)for(let count of [1,2,3]){
  await page.evaluate(()=>window.reset());await page.waitForTimeout(290);
  const out=[];
  if(count>1)await action(count===2?/1\/2/:/1\/3/,out);
  for(let i=0;i<count;i++){
    const cash=(i+r)%2===0;
    await action(cash?'Nakit ile öde':'Kredi kartı ile öde',out);
    await page.waitForTimeout(260);
    await action(cash?/Ödemeyi al/:/Terminale gönder/,out);
    await page.waitForTimeout(245);
    total++;
  }
  await action('Adisyonu kapat',out);
  const result=await page.evaluate(()=>[window.result,window.closes]);
  assert.deepEqual(result,[[[],[27500],[13750,13750],[9166,9167,9167]][count],1]);
  closed++;
  if(!r)console.log(w,touch,count,JSON.stringify(result),JSON.stringify(out));
}
console.log('OK',JSON.stringify({w,touch,closed,total,taps,hidden}));await page.close();
}));
if(process.env.STRICT_LAYOUT==='1') assert.deepEqual(regressions,[],'Payment controls hidden or less than one row available');
}finally{await browser.close()}
})()
