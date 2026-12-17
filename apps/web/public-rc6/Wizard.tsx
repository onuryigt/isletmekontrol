import {safeToUpdate} from './pilotSafety'
import React,{useState,useEffect} from 'react'
import {currentOptions,saveOptions,fetchDemo,session,pilotRows} from './simulation'
import {WizardMenu,menuReady,resetMenu} from './WizardMenu'
import {WizardChannels,channelsReady,resetChannels} from './WizardChannels'
import {WizardDevices,devicesReady,resetDevices} from './WizardDevices'
import {pilotItems} from './pilotMenu'
import {applyProfile,profiles} from '../src/lib/registerProfiles'
import {writeStaffSession} from '../src/lib/posTerminal'
import './wizard.css'

const key='kw-progress-v1'
const titles=['Şube ve satış','GoPOS ve menü','Sipariş kanalları','Cihazlar','Personel','Test merkezi']
type Progress={step:number;profile?:string;staff?:boolean;check?:{total:number;receipt:number;version:string}}
const load=():Progress=>JSON.parse(sessionStorage.getItem(key)||'{"step":0}')
const version=()=>JSON.stringify(pilotRows())
export function resetWizard(){
  resetMenu();resetDevices();resetChannels();sessionStorage.removeItem(key)
}
function readiness(p:Progress){
 const profile=profiles.find(q=>q.id===p.profile)
 const options=currentOptions()
 return [!!profile&&profile.settings.tableSales===options.tableSales&&profile.settings.quickSales===options.quickSales,
 menuReady(),channelsReady(),devicesReady(),!!p.staff]
}
function openRegister(path='satis'){
 location.assign('/#/'+path)
}
function Branch({p,save}:{p:Progress,save:(patch:Partial<Progress>)=>void}){
 const [choice,set]=useState(p.profile||'restaurant')
 const [error,fail]=useState('')
 return <div className="kw-stack">
  <p>Bu provada örnek şube hazır. Satış şeklini seç, ardından menüyü ve bağlantıları dene.</p>
  <section className="kw-card kw-grid">
   <div><span className="kw-muted">İşletme</span><h3>Karaali Pidecisi</h3></div>
   <div><span className="kw-muted">Şube</span><h3>Merkez · Örnek</h3></div>
   <div><span className="kw-muted">Para ve saat</span><h3>TL · İstanbul</h3></div>
  </section>
  <h3>Kasayı nasıl kullanacaksın?</h3>
  <div className="kw-grid">
   {profiles.filter(t=>['restaurant','delivery'].includes(t.id)).map(t=><button className="kw-choice" key={t.id} aria-pressed={choice===t.id} onClick={()=>set(t.id)}>
     <strong>{t.id==='restaurant'?'Salon ve paket':'Paket ve gel-al'}</strong><span>{t.description}</span></button>)}
  </div>
  <p className="kw-muted">Kasa ayarlarını daha sonra Menü → Modüller bölümünden değiştirebilirsin. Örnekler bu sekmede kalır. Gerçek müşteri, şifre veya API anahtarı girme.</p>
  {error&&<div role="alert" className="kw-alert">{error}</div>}
  <div><button className="primary" onClick={()=>{
    try{
      const profile=profiles.find(t=>t.id===choice)!
      saveOptions({...applyProfile(profile,currentOptions()),askGuestCount:false})
      save({profile:choice})
    }catch(e){fail((e as Error).message)}
  }}>Şubeyi kaydet ve devam et</button></div>
 </div>
}
function Staff({finish}:{finish:()=>void}){
 const [pin,set]=useState('')
 const [bad,fail]=useState(false)
 return <div className="kw-stack">
  <p>İki örnek kullanıcı hazır. Gerçek panelde her çalışana kendi rolünü ve PIN’ini tanımla.</p>
  <div className="kw-grid"><section className="kw-card"><h3>Deneme Kasa Sorumlusu</h3>Satış, ödeme ve gün sonu</section>
  <section className="kw-card"><h3>Deneme Garsonu</h3>Masa ve sipariş provası</section></div>
  <section className="kw-card kw-stack">
   <p>Sorumlu girişi için örnek PIN’i tuşla. <b>1234</b></p>
   <div className="kw-pin">
    <output aria-label="Girilen rakam sayısı">{'●'.repeat(pin.length)}{'○'.repeat(4-pin.length)}</output>
    {['1','2','3','4','5','6','7','8','9','Sil','0','Temizle'].map(x=><button key={x} onClick={()=>{
      fail(false);set(x==='Sil'?pin.slice(0,-1):x==='Temizle'?'':(pin+x).slice(0,4))
    }}>{x}</button>)}
   </div>
   {bad&&<p role="alert" className="kw-alert">Örnek PIN eşleşmedi. 1234 ile tekrar dene.</p>}
   <div><button className="primary" disabled={pin.length!==4} onClick={()=>{
     if(pin!=='1234'){fail(true);set('');return}
     writeStaffSession(session);finish()
   }}>Girişi doğrula</button></div>
  </section>
 </div>
}

// Use the same demo ticket, payment and receipt operations as the counter.
export async function runSale(){
 const request=async(path:string,body?:object)=>{
  const res=await fetchDemo('/api/pos/'+path,body?{method:'POST',body:JSON.stringify(body)}:{})
  const data=await res.json()
  if(!res.ok)throw Error(data.message||'Kasa yanıt vermedi.')
  return data
 }
 const menu=await request('menu/terminal')
 const item=menu.items.find(i=>i.id===pilotItems[0].id)
 const cash=menu.paymentMethods.find(m=>m.kind==='CASH')
 if(!item||!cash||item.price!==pilotRows()?.[0].price)throw Error('Menü ve nakit ayarlarını yeniden kontrol et.')
 const clientOpId='setup-'+version()
 let {ticket}=await request('tickets',{clientOpId})
 const path='tickets/'+ticket.id+'/commands'
 if(!ticket.lines.length)({ticket}=await request(path,{clientOpId:clientOpId+'-item',type:'ADD_ITEM',version:ticket.version,menuItemId:item.id,quantity:1}))
 if(ticket.total!==item.price)throw Error('Fiş ve fiyat uyuşmadı. Açık örnek adisyonu kontrol et.')
 if(ticket.status==='OPEN')({ticket}=await request(path,{clientOpId:clientOpId+'-pay',type:'PAY',version:ticket.version,paymentMethodId:cash.id,tendered:ticket.total}))
 const receipt=await request('receipts/'+ticket.id)
 if(ticket.status!=='PAID'||receipt.paymentTotal!==item.price||receipt.paymentDiff!==0)throw Error('Fiş ve tahsilat uyuşmadı. Raporları kontrol et.')
 return {receipt:ticket.number,total:receipt.paymentTotal,version:version()}
}

function Summary({p,move,checked}:{p:Progress,move:(n:number)=>void,checked:(c:Progress['check'])=>void}){
 const [busy,set]=useState(false)
 const [error,fail]=useState('')
 const flags=readiness(p)
 const complete=flags.every(Boolean)
 const result=complete&&p.check?.version===version()?p.check:null
 return <div className="kw-stack">
  <div className="kw-card">{flags.map((ok,i)=><div key={i} className="kw-test">
    <span>{titles[i]}</span><button onClick={()=>move(i)}>{ok?'✓ Kontrol edildi':'Adımı tamamla'}</button>
  </div>)}</div>
  {!complete?<div className="kw-alert">Eksik veya değişen ayarları yukarıdan tamamla.</div>:
   <><p>Bir kıymalı pideyi örnek kasadan geçirip nakit tahsilatı fişle karşılaştır. İlk deneme bu sekmenin raporlarına eklenir.</p>
   {result&&<div role="status" className="kw-ok"><h3>Kasa provası tamamlandı</h3>Fiş #{result.receipt} · {(result.total/100).toLocaleString('tr-TR',{minimumFractionDigits:2})} TL nakit · Fark 0,00 TL</div>}
   {error&&<div role="alert" className="kw-alert">{error}</div>}
   <div className="kw-row">
    <button disabled={busy} className={result?'':'primary'} onClick={async()=>{
      set(true);fail('')
      try{checked(await runSale())}catch(e){fail((e as Error).message);checked(undefined)}finally{set(false)}
    }}>{busy?'Kontrol ediliyor…':result?'Fişi tekrar kontrol et':'Örnek satış yap ve doğrula'}</button>
    {result&&<><button className="primary" onClick={()=>openRegister()}>Kasayı aç</button>
      <button onClick={()=>openRegister('satis/paket')}>Paket servisi aç</button></>}
   </div></>}
  <div className="kw-alert"><h3>Canlı satış kapalı</h3>GoPOS çalışmaya devam etsin. Platform erişimleri, gerçek yazıcı, telefon, banka ve mali cihaz doğrulanmadı. Bu prova işletmedeki siparişleri etkilemez.</div>
  <details><summary>Sonraki adımda neyi deneyeceğim?</summary><p>Kasada Test düğmesine dokun. Notlu siparişi mutfağa gönder, iki tahsilatla kapat ve raporu karşılaştır. Menüden cihaz hatalarını ve paket teslimatını da deneyebilirsin.</p></details>
 </div>
}

export function Wizard(){
 const [p,set]=useState(load)
 useEffect(()=>{
   const host=window as Window & {karaaliHealthy?:boolean;karaaliCanUpdate?:()=>boolean}
   let dirty=false
   const touch=()=>{dirty=true}
   document.addEventListener('pointerdown',touch,true)
   document.addEventListener('keydown',touch,true)
   host.karaaliHealthy=true
   host.karaaliCanUpdate=()=>p.step===0&&!dirty&&!document.querySelector('[role="dialog"],dialog[open]')&&safeToUpdate(sessionStorage)
   return ()=>{
     document.removeEventListener('pointerdown',touch,true)
     document.removeEventListener('keydown',touch,true)
     delete host.karaaliCanUpdate
     delete host.karaaliHealthy
   }
 },[p.step])
 const flags=readiness(p)
 const step=p.step
 const count=flags.filter(Boolean).length
 function update(patch:Partial<Progress>){
   const next={...p,...patch}
   sessionStorage.setItem(key,JSON.stringify(next));set(next)
 }
 function move(n:number){update({step:n})}
 function finish(patch:Partial<Progress>={}){update({...patch,step:step+1,check:undefined})}
 useEffect(()=>{document.getElementById('root')?.scrollTo?.(0,0)},[step])
 return <main className="kw"><div className="kw-wrap">
   <nav aria-label="Kurulum adımları"><div><b>Karaali Pidecisi</b><p>Kurulum provası</p></div>
   <progress value={count} max={5}/><small>{count} / 5 bölüm hazır</small>
   <div className="kw-nav">{titles.map((title,i)=><button key={i} aria-current={step===i?'step':undefined} onClick={()=>move(i)}>
     <span>{flags[i]?'✓':i+1}</span>{title}</button>)}</div>
   <button className="kw-back" onClick={()=>openRegister()}>Deneme kasasına geç ↗</button>
   <button className="kw-back" onClick={()=>location.assign('/?guncelleme=1')}>Güncelleme provası</button>
   {document.documentElement.dataset.pilotVersion==='1.1'&&<details><summary>1.1 · Kurulum raporu</summary>
   <textarea readOnly aria-label="Kurulum raporu" rows={8} onFocus={e=>e.target.select()} value={['Karaali · Örnek şube',...flags.map((v,i)=>titles[i]+' — '+(v?'Hazır':'Eksik')),p.check&&p.check.version===version()?'Fiş #'+p.check.receipt+' · '+(p.check.total/100).toFixed(2)+' TL':'Satış doğrulanmadı'].join('\n')}/></details>}
   </nav>
   <article key={step}><div className="kw-row" style={{justifyContent:'space-between'}}>
    <span className="kw-muted">Adım {step+1} / 6</span>
    {step>0&&<button onClick={()=>move(step-1)}>← Önceki</button>}
   </div>
   <h2>{titles[step]}</h2>
   {step===0?<Branch p={p} save={finish}/>:step===1?<WizardMenu done={flags[1]} onDone={()=>finish()}/>:step===2?<WizardChannels done={flags[2]} onDone={()=>finish()}/>:step===3?<WizardDevices done={flags[3]} onDone={()=>finish()}/>:step===4?<Staff finish={()=>finish({staff:true})}/>:<Summary p={p} move={move} checked={check=>update({check})}/>}
   </article>
 </div></main>
}
