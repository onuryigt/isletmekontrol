import {useState} from 'react'
import {fetchDemo,session} from './simulation'
import {pilotCustomer} from './pilotMenu'
import {initial as receipt,transition} from './DevicePractice'

const devices = [
  {
    id:'terminal', title:'Satış terminali', options:['Kasa bilgisayarı','Tablet'],
    help:'Terminaller ekranında şubeyi seçin. Aynı cihazda “Bu cihazı terminal yap”ı kullanın. Başka cihazda “Terminal ekle” ile tek kullanımlık kod alın, satış ekranına girin ve şube adını doğrulayın.',
    issue:'Eşleme kodunun süresi doldu. Terminaller ekranından yeni kod alın.',
    action:'Yeni kodla eşlemeyi dene'
  },
  {
    id:'printer', title:'Termal yazıcı', options:['Fırın · Ethernet','Fırın · USB','Kasa · USB','Bu provada kapalı'],
    help:'Yazıcılar ekranından cihazı, bağlantıyı ve köprü terminalini seçin. Fırın yazıcısını hazırlık istasyonuna bağlayın. “Deneme çıktısı” ile kuyruğu ve fiziksel çıktıyı ayrı ayrı kontrol edin.',
    issue:'Kâğıt bitti. Ruloyu takın. Kuyruktaki bekleyen işi kontrol edin ve yalnızca çıkmayan fişi tekrar deneyin.',
    action:'Ruloyu takıp baskıyı dene'
  },
  {
    id:'fiscal', title:'Ödeme ve ÖKC', options:['Kart ve mali fiş','Nakit ve mali fiş','Bu provada kapalı'],
    help:'Marka ve modeli yetkili servise doğrulatın. Uyumlu sürücü ve test cihazı gerekir. Tek işlemde tahsilat, mali fiş, iade ve gün sonunu karşılaştırın. Bu sürüm canlı mali belge düzenlemez.',
    issue:'İşlemin sonucu belirsiz. Tekrar tahsilat yapmadan önce son işlemi cihazdan sorgulayın.',
    action:'Son işlemi sorgula'
  },
  {
    id:'caller', title:'Arayan kimliği', options:['Android 10+ · Test hattı','Bu provada kapalı'],
    help:'GoPOS telefonunun arayan kimliği rolünü değiştirmeyin. Ayrı Android telefon ve hat kullanın. Telefon siparişini açıp test şubesinden 8 haneli kod alın. Kasa Telefonu uygulamasına HTTPS test adresiyle kodu girin. Şubeyi doğruladıktan sonra arayan kimliği iznini verin. Rehber dışı bir cep numarasından test araması yapın.',
    issue:'Çağrı kasaya ulaşmadı. Test telefonunda arayan kimliği iznini ve aktarımın açık olduğunu kontrol edin.',
    action:'İzni verip aramayı dene'
  },
] as const
type Device = typeof devices[number]
type Key = Device['id']
type Check = 'waiting'|'fault'|'passed'
type State = {
  choices: Record<Key,number>
  checks: Record<Key,Check>
  saved: boolean
}
const storageKey = 'karaali-setup-devices-v1'
const initial:State = {
  choices:{terminal:0,printer:0,fiscal:0,caller:0},
  checks:{terminal:'waiting',printer:'waiting',fiscal:'waiting',caller:'waiting'},
  saved:false,
}
const off = (s:State,d:Device) => d.options[s.choices[d.id]] === 'Bu provada kapalı'
const passed = (s:State) => devices.every(d => off(s,d) || s.checks[d.id] === 'passed')
function read():State {
  try {
    const s = JSON.parse(sessionStorage.getItem(storageKey) || 'null') as State
    if (s && devices.every(d => Number.isInteger(s.choices[d.id]) &&
        d.options[s.choices[d.id]] && ['waiting','fault','passed'].includes(s.checks[d.id]))) return s
  } catch { /* A partial session must never count as a passed check. */ }
  return initial
}
export function resetDevices(){sessionStorage.removeItem(storageKey)}
export function devicesReady(){
  const s = read()
  return s.saved === true && passed(s)
}

function proof(s:State,device:Key) {
  switch(device) {
    case 'terminal': return 'Şube, terminal ve örnek personel doğrulandı.'
    case 'printer': return s.choices.printer === 2
      ? 'Kasa · 1 hesap özeti · 23 TL'
      : 'Fırın · 1 kıymalı pide · Soğansız · 1 çıktı'
    case 'fiscal': return '1 işlem · 23 TL ödeme · 2 TL iade · 21 TL net · Fark 0 TL'
    case 'caller': return 'Paket servis · 1 örnek arama · 1 bildirim · Yeni sipariş yok.'
  }
}

// All probes use the in-memory simulator. No hardware or provider API is called.
async function probe(id:Key,retry:boolean){
  if(id==='terminal'){
    const {terminal,staff} = await (await fetchDemo('/api/pos/terminal')).json()
    return !!terminal?.branchName && !!terminal.id &&
      staff.some((s:{membershipId:string})=>s.membershipId===session.staff.membershipId)
  }
  if(id==='caller'){
    const route='/api/pos/terminal/delivery/'
    const orderCount=()=>JSON.parse(sessionStorage.getItem('rc6-state')||'{}').orders?.length ?? 0
    const before=orderCount()
    for(let n=0;n<2;n++){
      const response=await fetchDemo(route+'demo-call',{method:'POST',body:'{}'})
      if(!response.ok)return false
    }
    const {calls}=await (await fetchDemo(route+'inbox')).json()
    return calls.filter((c:{phone?:string})=>c.phone===pilotCustomer.phone).length===1 && before===orderCount()
  }
  const charge=transition(receipt,'charge')
  const approved=transition(charge,'check')
  const ready=retry && id==='printer'? transition(transition(approved,'paper'),'replace'):approved
  const printed=transition(ready,'print')
  if(id==='printer')return printed.status==='printed' && transition(printed,'print')===printed
  return transition(charge,'charge')===charge && transition(printed,'refund').payment==='refunded'
}

export function WizardDevices({done,onDone}:{done:boolean;onDone:()=>void}){
  const [s,set] = useState(read)
  const [busy,lock] = useState(false)
  const [storageError,showError] = useState(false)
  function save(next:State){
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next))
      set(next)
      showError(false)
      return true
    } catch {
      showError(true)
      return false
    }
  }
  function check(id:Key,result:Check){
    save({...s,saved:false,checks:{...s.checks,[id]:result}})
  }
  function select(id:Key,choice:number){
    const checks = {...s.checks,[id]:'waiting' as const}
    if(id==='terminal'){
      checks.printer='waiting'
      checks.fiscal='waiting'
    }
    save({choices:{...s.choices,[id]:choice},saved:false,checks})
  }
  async function run(retry?:Key){
    if(busy)return
    lock(true)
    const checks={...s.checks}
    for(const d of devices){
      if(off(s,d) || (retry ? d.id!==retry : checks[d.id]!=='waiting'))continue
      try { checks[d.id]=await probe(d.id,!!retry)?'passed':'fault' }
      catch { checks[d.id]='fault' }
    }
    lock(false)
    save({...s,checks,saved:false})
  }
  const active = devices.filter(d=>!off(s,d))
  const count = active.filter(d=>s.checks[d.id]==='passed').length
  const faults = active.filter(d=>s.checks[d.id]==='fault')
  return <div className="kw-stack">
    <p>Denemek istediğiniz cihazları seçin. Bu prova gerçek cihaza bağlanmaz, çıktı veya tahsilat oluşturmaz.</p>
    <div className="kw-grid">
      {devices.map(d=>{
        const disabled = off(s,d)
        const result = s.checks[d.id]
        return <section key={d.id} className="kw-card kw-stack" aria-label={d.title}>
          <label>{d.title}
            <select disabled={busy} style={{width:'100%',maxWidth:'100%'}} value={s.choices[d.id]} onChange={e=>select(d.id,Number(e.target.value))}>
              {d.options.map((v,i)=><option key={v} value={i}>{v}</option>)}
            </select>
          </label>
          {disabled ? <p className="kw-muted">Prova dışında</p> :
            result==='fault' ? <>
              <p className="kw-alert">{d.issue}</p>
              <button disabled={busy} onClick={()=>run(d.id)}>{d.action}</button>
            </> : <>
              {result==='passed' && <p className="kw-ok">{proof(s,d.id)}</p>}
              <button disabled={busy} onClick={()=>check(d.id,'fault')} aria-label={d.title+' arızasını dene'}>Arıza senaryosu</button>
            </>}
          <details>
            <summary style={{cursor:'pointer',minHeight:44,lineHeight:'44px'}}>Şubede nasıl kurulur?</summary>
            <p className="kw-muted">{d.help}</p>
          </details>
        </section>
      })}
    </div>
    <p aria-live="polite" className={faults.length?'kw-alert':passed(s)?'kw-ok':'kw-muted'}>
      {count} / {active.length} örnek kontrol geçti. {faults.length
        ? 'Önce arıza adımlarını tamamlayın.'
        : done && s.saved ? 'Prova ayarları kaydedildi.' : 'Fiziksel doğrulama şubede yapılır.'}
    </p>
    {storageError && <p role="alert" className="kw-alert">Ayarlar saklanamadı. Tarayıcıda site verilerine izin verin.</p>}
    <div className="kw-row">
      {!passed(s) && <button className="primary" disabled={busy || !active.some(d=>s.checks[d.id]==='waiting')} onClick={()=>run()}>Cihazları dene</button>}
      <button className={passed(s)?'primary':''} disabled={busy || !passed(s)} onClick={()=>{if(save({...s,saved:true}))onDone()}}>Kaydet ve devam et</button>
    </div>
  </div>
}
