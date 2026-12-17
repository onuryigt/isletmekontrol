import {useEffect, useState} from 'react'
import {fetchDemo, refreshDemo, pilotRows} from './simulation'
import {fmtMoney} from '../src/lib/format'

const key = 'karaali-channels-v1'
const providers = {
  YEMEKSEPETI: 'Yemeksepeti', GETIR: 'Getir Yemek', MIGROS: 'Migros Yemek', TRENDYOL: 'Trendyol Yemek',
}
type Provider = keyof typeof providers
const codes = Object.keys(providers) as Provider[]
type Product = {id:string; name:string; price:number; soldOut:boolean}
type Choice = {enabled:boolean; mapped:string; receipt?:string; issue?:string}
type Config = {version?:string; channels:Record<Provider,Choice>; assign:boolean; saved:boolean; history:string[]}
type DemoOrder = {id:string;channel:string;clientOpId:string;total:number;collected:boolean}
function register():{orders?:DemoOrder[];deliveryOptions?:{assign?:boolean}} {
  return JSON.parse(sessionStorage.getItem('rc6-state') || '{}')
}
function saved():Config | undefined {
  return JSON.parse(sessionStorage.getItem(key) || 'null') ?? undefined
}
function persist(cfg:Config) {
  sessionStorage.setItem(key,JSON.stringify(cfg))
}
export function resetChannels() {
  sessionStorage.removeItem(key)
}
export function channelsReady() {
  const cfg = saved()
  if (!cfg?.saved || cfg.version!==menuVersion()) return false
  const state = register()
  return !!state.deliveryOptions?.assign === cfg.assign && codes.every(code => {
    const c = cfg.channels[code]
    return !c.enabled || (!!c.receipt && !c.issue && state.orders?.some(o=>o.id===c.receipt && o.channel===code))
  })
}
function endpoint(path:string, body:object) {
  return fetchDemo('/api/pos/terminal/delivery/'+path, {method:'POST',body:JSON.stringify(body)})
}
function menuVersion() {
  return JSON.stringify(pilotRows() ?? [])
}
function initial() {
  return saved() ?? {
    channels:Object.fromEntries(codes.map(code=>[code,{enabled:true,mapped:''}])) as Config['channels'],
    assign:!!register().deliveryOptions?.assign, saved:false,history:[],
  }
}
function mapping(items:Product[],code:Provider) {
  const pide = items.find(i=>i.name==='Kıymalı pide')
  const names = pide ? ['Kıymalı pide','Kaşarlı pide','Yayık ayranı','Kıymalı pide'] : ['Latte','Çay','Limonata','Mercimek çorbası']
  return items.find(i=>i.name===names[codes.indexOf(code)]) ?? items[0]
}
export function WizardChannels({done,onDone}:{done:boolean;onDone:()=>void}) {
  const [cfg,set] = useState<Config>(initial)
  const [items,list] = useState<Product[]>([])
  const [busy,lock] = useState(false)
  const [notice,warn] = useState('')
  function update(next:Config) {
    persist(next); set(next); warn('')
  }
  function edit(code:Provider,change:Partial<Choice>) {
    const row = {...cfg.channels[code],...change,receipt:undefined,issue:undefined}
    update({...cfg,saved:false,channels:{...cfg.channels,[code]:row}})
  }
  useEffect(()=>{
    let mounted=true
    fetchDemo('/api/pos/menu/terminal').then(r=>r.json()).then(data=>{
      if(!mounted) return
      const products:Product[] = data.items.filter((i:Product)=>!i.soldOut)
      if (!products.length) throw Error()
      list(products)
      const current=initial()
      const channels={...current.channels}
      let stale=false
      for (const code of codes) {
        const row=channels[code]
        const expected=mapping(products,code)
        const receipt=register().orders?.find(o=>o.id===row.receipt)
        if (!saved()) channels[code]={...row,mapped:expected.id}
        else if (row.receipt && (current.version!==menuVersion() || row.mapped!==expected.id || receipt?.total!==expected.price)) {
          channels[code]={...row,receipt:undefined,issue:'Menü değişti. Ürünü kontrol edip tekrar deneyin.'}
          stale=true
        }
      }
      update({...current,channels,saved:current.saved&&!stale})
    }).catch(()=>{if(mounted) warn('Satışta ürün yok. Menü adımını tamamlayıp geri dönün.')})
    return ()=>{mounted=false}
  },[])
  const active = codes.filter(code=>cfg.channels[code].enabled)
  const checked = active.filter(code=>cfg.channels[code].receipt)
  const ready = checked.length===active.length && !!items.length
  async function test() {
    if(busy) return
    lock(true);warn('')
    const channels={...cfg.channels}
    const history=[...cfg.history]
    try {
      for(const code of active){
        const row=channels[code]
        const expected=mapping(items,code)
        try {
          if (row.mapped!==expected.id) throw Error('Eşleme yanlış. “'+expected.name+'” seçip tekrar deneyin.')
          const clientOpId=['pilot',code,expected.id,expected.price].join('-')
          const order={clientOpId,demoPlatform:code,orderType:'TAKEAWAY',paymentChannel:'ONLINE',
            note:'Kurulum denemesi',items:[{menuItemId:row.mapped,quantity:1}]}
          const first=await (await endpoint('orders',order)).json()
          const again=await (await endpoint('orders',order)).json()
          const rows=register().orders?.filter(o=>o.clientOpId===clientOpId) ?? []
          if (!first.id || !again.duplicate || first.id!==again.id || rows.length!==1 || rows[0].id!==first.id ||
            rows[0].total!==expected.price || !rows[0].collected || rows[0].channel!==code)
            throw Error('Sipariş veya ödeme doğrulanamadı. Paket listesini kontrol edin.')
          channels[code]={...row,receipt:first.id,issue:undefined}
        } catch (e) {
          const issue = e instanceof Error ? e.message : 'Tekrar deneyin.'
          channels[code]={...row,issue,receipt:undefined}
          history.unshift(providers[code]+' · '+issue)
        }
      }
      update({...cfg,version:menuVersion(),channels,history:history.slice(0,8),saved:false})
      refreshDemo()
    } finally {lock(false)}
  }
  async function save() {
    if(busy || !ready) return
    lock(true)
    try {
      const result=await endpoint('demo-settings',{assign:cfg.assign})
      if(!result.ok){warn((await result.json()).message);return}
      update({...cfg,version:menuVersion(),saved:true})
      refreshDemo()
      onDone()
    } catch {warn('Ayarlar kaydedilemedi. Yeniden deneyin.')}
    finally {lock(false)}
  }
  return <div className="kw-stack">
    <p>Deneyeceğiniz kanalları seçin. Her açık kanaldan Paket Servis’e bir ön ödemeli gel-al siparişi eklenir. Aynı sipariş iki kez geldiğinde yalnızca biri kaydedilir.</p>
    <p className="kw-muted">Örnek mağaza · Gerçek platforma bağlanılmaz. İşletmenizde her kanal için mağaza kodu ve sağlayıcı yetkisi gerekir.</p>
    <div className="kw-grid">
      {!!items.length && codes.map(code=>{
        const row=cfg.channels[code]
        const product=mapping(items,code)
        return <section className="kw-card kw-stack" key={code}>
          <label className="kw-row">
            <input type="checkbox" disabled={busy} checked={row.enabled} onChange={e=>edit(code,{enabled:e.target.checked})}/>
            <strong>{providers[code]}</strong>
          </label>
          {row.enabled ? <>
            <div>
              <p className="kw-muted">Gelen ürün · {product.name} · {fmtMoney(product.price)}</p>
              <label>Kasadaki karşılığı
                <select aria-label={providers[code]+' ürün eşlemesi'} disabled={busy} value={row.mapped} onChange={e=>edit(code,{mapped:e.target.value})}>
                  <option value="">Ürün seçin</option>
                  {items.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </label>
            </div>
            {row.issue ? <p className="kw-alert">{row.issue}</p> : row.receipt ? <p className="kw-ok">Tek sipariş · Tutar doğru</p> : <p className="kw-muted">Kontrol bekliyor</p>}
          </> : <p className="kw-muted">Kapalı · Yeni örnek sipariş alınmaz.</p>}
        </section>
      })}
    </div>
    <div className="kw-card">
      <label className="kw-row"><input type="checkbox" disabled={busy} checked={cfg.assign} onChange={e=>update({...cfg,assign:e.target.checked,saved:false})}/>
        <strong>Kendi kuryeme atama yap</strong></label>
      <p className="kw-muted">Açıksa adrese giden paketlerde kurye seçersiniz. Gel-al siparişlerinde kurye sorulmaz.</p>
    </div>
    {notice && <p role="alert" className="kw-alert">{notice}</p>}
    <div aria-live="polite">
      {!active.length ? <p>Tüm kanallar kapalı. Telefonla sipariş alabilirsiniz.</p> :
        <p className={ready?'kw-ok':'kw-muted'}>{checked.length} / {active.length} kanal denemesi geçti. {ready?'Siparişleri Paket Servis ekranında görebilirsiniz.':'Eşlemeleri kontrol edip denemeyi başlatın.'}</p>}
    </div>
    {!!cfg.history.length && <details><summary>Son hatalar ({cfg.history.length})</summary>{cfg.history.map((entry,i)=><p key={i}>{entry}</p>)}</details>}
    <div className="kw-row">
      {!!active.length && <button type="button" className={ready?'':'primary'} disabled={busy||!items.length} onClick={test}>Örnek siparişleri dene</button>}
      <button type="button" className={ready?'primary':''} disabled={busy||!ready} onClick={save}>{done&&cfg.saved?'Devam et':'Kaydet ve devam et'}</button>
    </div>
  </div>
}
