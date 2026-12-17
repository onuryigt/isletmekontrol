import {useState} from 'react'
import {isTablet} from '../src/pages/pos/keyboardPolicy'
import {dayNet, duplicateCount, expectedNet, moneyOf, pilotCustomer, pilotItems, receipts, taxChoices} from './pilotMenu'
import {installPilot, pilotPhoneConflict, pilotRows, resetPilot} from './simulation'

const tl=(value:number)=>(value/100).toLocaleString('tr-TR',{minimumFractionDigits:2,maximumFractionDigits:2})+' TL'
const amount=(value:number)=>String(value/100).replace('.',',')
export function menuReady(){ return !!pilotRows() && !pilotPhoneConflict() }
export function resetMenu(){ resetPilot() }

export function WizardMenu({done,onDone}:{done:boolean,onDone:()=>void}) {
  const prior=pilotRows()
  const automatic=isTablet() || /Windows|Win32|Win64/i.test(navigator.userAgent+' '+navigator.platform)
  const [pad,open]=useState<number|null>(null)
  const [replace,selectAll]=useState(false)
  const toggle=(i:number|null)=>{open(i);selectAll(true)}
  const [draft,set]=useState(()=>pilotItems.map((product,i)=>({
    amount: prior ? amount(prior[i].price) : i===2 ? '' : amount(product.price),
    tax:prior?.[i].taxRateBp ?? 1000
  })))
  const [checked,check]=useState(false)
  const [error,fail]=useState(false)
  const rows=draft.map(d=>({price:moneyOf(d.amount),taxRateBp:d.tax}))
  const valid=rows.every(r=>r.price>0) && dayNet===expectedNet && !pilotPhoneConflict()
  const edit=(index:number,patch:Partial<typeof draft[number]>)=>{
    set(old=>old.map((r,i)=>i===index?{...r,...patch}:r))
    check(false)
    fail(false)
  }
  const press=(i:number,key:string)=>{
    const current=draft[i].amount
    const initial=replace?'':current
    const next=key==='Sil' ? current.slice(0,-1) : key==='Temizle' ? '' :
      initial+(key===',' && !initial?'0,':key)
    if (key==='Sil' || key==='Temizle' || /^\d{1,7}([.,]\d{0,2})?$/.test(next)) {
      edit(i,{amount:next})
      selectAll(false)
    }
  }
  return <div className="kw-stack">
    <p className="kw-muted">GoPOS örnek aktarımı yalnızca bu sekmede çalışır. Eski fişler bugünkü ciroya eklenmez.</p>
    {done && prior && <div className="kw-ok">Menü kasada. Değişiklikler yalnızca yeni satışlara uygulanır. Geçmiş fişler ve müşteri tekrar eklenmez.</div>}
    <div className="kw-grid">
      <section className="kw-card">
        <h3>Geçmiş gün · 3 fiş</h3>
        {receipts.map(r=><div key={r.no} className="kw-row" style={{justifyContent:'space-between',padding:'4px 0'}}>
          <span>#{r.no} · {r.label}</span><span style={{fontVariantNumeric:'tabular-nums'}}>{tl(r.amount)}</span>
        </div>)}
        <p style={{marginTop:8}}><b>Net {tl(dayNet)}</b> · Fark {tl(dayNet-expectedNet)}</p>
      </section>
      <section className="kw-card">
        <h3>1 müşteri · {pilotCustomer.addresses.length} adres</h3>
        <p>{pilotCustomer.name}</p>
        {pilotCustomer.addresses.map(a=><p className="kw-muted" key={a.id}>{a.label} · {a.address}</p>)}
        <p style={{marginTop:8}}>{duplicateCount} yinelenen adres atlanır.</p>
      </section>
    </div>
    <div>
      <h3>Satış fiyatlarını kontrol et</h3>
      <p className="kw-muted">Fiyatlar KDV dahil. Örnek vergi oranlarını değiştirebilirsin.</p>
    </div>
    <div className="kw-stack" style={{gap:10}}>
      {pilotItems.map((p,i)=><section className="kw-card" key={p.id}>
        <div style={{display:'flex',flexWrap:'wrap',alignItems:'center',gap:10}}>
          <strong style={{flex:'1 0 140px'}}>{p.name}</strong>
          <div style={{display:'grid',gridTemplateColumns:'minmax(0,1.3fr) minmax(0,1fr)',gap:10,flex:'1 1 220px'}}>
            <label style={{minWidth:0}}>Fiyat (TL)
              <input style={{width:'100%',minWidth:0}} aria-label={p.name+' fiyatı'} inputMode={automatic || pad===i?'none':'decimal'} value={draft[i].amount} placeholder="Fiyat gir" maxLength={10}
                onClick={e=>{if(automatic) {e.currentTarget.select();toggle(i)} else toggle(null)}}
                onChange={e=>{edit(i,{amount:e.target.value});selectAll(false)}}
                onKeyDown={e=>{if (e.key==='Escape'||e.key==='Enter'){e.preventDefault();toggle(null)}}}/>
            </label>
            <label style={{minWidth:0}}>KDV
              <select style={{width:'100%',minWidth:0}} aria-label={p.name+' KDV'} value={draft[i].tax} onFocus={()=>toggle(null)} onChange={e=>edit(i,{tax:Number(e.target.value)})}>
                {taxChoices.map(t=><option key={t} value={t}>%{t/100}</option>)}
              </select>
            </label>
          </div>
          <button style={{minHeight:44}} type="button" aria-label={p.name+' tuş takımı'} aria-expanded={pad===i}
            onClick={()=>toggle(pad===i?null:i)}>Tuş takımı</button>
        </div>
        {pad===i && <div role="group" aria-label={p.name+' fiyat tuşları'}
          style={{maxWidth:330,margin:'12px auto 0',display:'grid',gridTemplateColumns:'repeat(3,minmax(0,1fr))',gap:6}}>
          {['7','8','9','4','5','6','1','2','3',',','0','Sil','Temizle'].map(key=>
            <button key={key} type="button" style={{minWidth:44,minHeight:44,padding:4,fontSize:key.length>2?14:18}}
              onClick={()=>press(i,key)}>{key}</button>)}
          <button type="button" className="primary" style={{gridColumn:'span 2',minHeight:44}} onClick={()=>toggle(null)}>Tamam</button>
        </div>}
        {!rows[i].price && <div className="kw-row" style={{marginTop:10}}>
          <span className="kw-muted">{draft[i].amount?'Geçerli bir TL tutarı gir.':'Fiyat eksik.'}</span>
          <button type="button" onClick={()=>{edit(i,{amount:amount(p.price)});toggle(null)}}>Örnek fiyatı kullan · {tl(p.price)}</button>
        </div>}
      </section>)}
    </div>
    {pilotPhoneConflict() && <div className="kw-alert">Örnek telefon başka bir kayıtta kullanılıyor. Örnek verileri sıfırlayıp yeniden dene.</div>}
    {error && <div role="alert" className="kw-alert">Örnek aktarım kaydedilemedi. Tarayıcıdaki boş alanı kontrol et.</div>}
    <label style={{display:'flex',gap:10,alignItems:'center',minHeight:44}}>
      <input type="checkbox" style={{width:22,height:22,flex:'0 0 auto'}} checked={checked} disabled={!valid} onChange={e=>check(e.target.checked)}/>
      Gün sonunu, fiyatları ve KDV oranlarını kontrol ettim.
    </label>
    <button className="primary" type="button" disabled={!valid||!checked} onClick={()=>{
      if(installPilot(rows))onDone()
      else fail(true)
    }}>{prior?'Menüyü güncelle':'Örnek kayıtları kasaya aktar'}</button>
  </div>
}
