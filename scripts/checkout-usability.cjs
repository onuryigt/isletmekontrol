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
function App({tips=false}){
const [split,setSplit]=React.useState(null),[step,setStep]=React.useState(null);
const lines=['Latte','San Sebastian'].map((name,i)=>({name,id:String(i),quantity:1,unitPrice:[9000,18500][i],displayUnitPrice:[9000,18500][i],displayTotal:[9000,18500][i],unpaidNet:[9000,18500][i],netTotal:[9000,18500][i],paidQuantity:0,paidAmount:0,total:[9000,18500][i],children:[]}));
const [payments,setPayments]=React.useState([]);
const paidTotal=payments.reduce((a,p)=>a+p.amount,0);
const t={id:'t',status:'OPEN',tableName:'Bahçe 1',number:23,total:27500,remaining:27500-paidTotal,payments,lines,paidTotal,pendingTotal:0,split};
return <ThemeProvider theme={theme}><CssBaseline/><PaymentScreen open ticket={t} methods={methods.slice(0,tips?5:2)} settings={{...DEFAULT_SETTINGS,defaultPaymentAmount:'REMAINING',tipsEnabled:tips,tipPresets:[5,10,15]}} fKeys={fKeyMap(methods.map(m=>m.method))} busy={false} online suspended={!!step} blocked={null} onChoose={(method,intent,tip)=>setStep({...intent,tip,method,remaining:t.remaining})} onSplit={async(parts)=>setSplit(parts?{mode:'EQUAL',parts,paidParts:0}:null)} onSplitGroups={noop} onCloseTicket={async()=>window.closes++} onVoid={noop} onEdit={noop} onWait={noop} onClose={()=>window.closedPayment=true}/><PaymentDialog step={step} onClose={()=>setStep(null)} onConfirm={async data=>{window.result.push(data.amount);setPayments([...payments,{...data,id:String(payments.length),name:step.method.name,kind:step.method.kind,status:'SUCCESS',createdAt:new Date().toISOString(),takenByName:'Deneme'}]);if(split)setSplit(split.paidParts+1===split.parts?null:{...split,paidParts:split.paidParts+1});setStep(null)}}/></ThemeProvider>
}
let i=0;
const root=createRoot(document.getElementById('root'));window.reset=(tips=false)=>{window.result=[];window.closes=0;root.render(<App key={++i} tips={tips}/>)};window.reset();
`;
(async()=>{
const bundle=await build({stdin:{contents:source,resolveDir:require('node:path').join(__dirname,'../apps/web/src/pages/pos'),loader:'tsx'},write:false,bundle:true,minify:true,jsx:'automatic',define:{'import.meta.env':'{ "VITE_POS_DEMO":"1" }','__APP_VERSION__':'"test"','process.env.NODE_ENV':'"production"'}});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});try{
await Promise.all([[320,568,true],[390,844,true],[768,1024,true],[1024,768,true],[1366,768,true],[1366,768,false]].map(async([w,h,touch])=>{
const page=await browser.newPage({viewport:{width:w,height:h},hasTouch:touch});page.setDefaultTimeout(4000);page.on('pageerror',e=>console.log('error',e.message));
await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForTimeout(310);
const btn=n=>page.getByRole('button',{name:n,exact:typeof n==='string'}).first();
const click=async n=>{if(touch)await btn(n).tap();else await btn(n).click();await page.waitForTimeout(90)};
const measure=async n=>btn(n).evaluate(e=>{const b=e.getBoundingClientRect(),y=Math.round(b.y),x=Math.round(b.x),h=Math.round(b.height),w=Math.round(b.width);return [y,y+h,e.contains(document.elementFromPoint(x+w/2,y+h/2))&&b.bottom<=innerHeight&&b.y>=0,w,h]});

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
}finally{await browser.close()}
})()
