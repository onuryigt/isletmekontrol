import {UpdatePractice} from './UpdatePractice'
import './install.js'
import {Wizard,resetWizard} from './Wizard'
import {readStage} from './demoTracking'
import {CustomerSample} from './DemoConnections'
import {DemoModules} from './DemoModules'
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BrowserRouter} from 'react-router-dom'
import '@fontsource-variable/inter'
import '@fontsource-variable/inter-tight'
import {shellNav} from '../src/pages/pos/PosShell'
import {PosScreen} from '../src/pages/pos/PosScreenPage'
import {RegisterWorkspace} from '../src/pages/pos/RegisterWorkspace'
import {writeStaffSession} from '../src/lib/posTerminal'
import {fetchDemo,session} from './simulation'

const stage=readStage(location.hash)
if(new URLSearchParams(location.search).get('guncelleme')==='1'){
 document.getElementById('test-info')!.remove()
 createRoot(document.getElementById('root')!).render(<RegisterWorkspace><div style={{height:'100dvh',overflow:'auto',padding:16}}>
 <button onClick={()=>location.assign('/?kurulum=1')} style={{padding:12}}>← Kuruluma dön</button>
 <UpdatePractice/></div></RegisterWorkspace>)
}else if(stage){
 document.getElementById('test-info')!.remove()
 document.documentElement.style.setProperty('--app-h','100dvh')
 createRoot(document.getElementById('root')!).render(<RegisterWorkspace><CustomerSample value={stage}/></RegisterWorkspace>)
}else{
shellNav.go=href=>{
 const target=new URL(href,location.origin)
 if(['/satis','/satis/paket','/m/kurye'].includes(target.pathname)) location.assign('/'+target.search+'#'+target.pathname)
 else alert('Bu bölüm yalnızca tam test sunucusunda kullanılabilir.')
}
if(location.hostname==='kasa.invalid') document.getElementById('install')!.hidden=true
const setup=new URLSearchParams(location.search).get('kurulum')==='1'
const setupButton=document.getElementById('setup')!
setupButton.hidden=setup
setupButton.onclick=()=>location.assign('/?kurulum=1')
const search=location.search
const path = location.hash.slice(1) || location.pathname.replace(/\/$/,'')
if(!setup)history.replaceState(null,'', ['/satis','/satis/paket','/m/kurye'].includes(path)?path+search:'/satis')
localStorage.setItem('ik.pos.terminal','demo-terminal')
sessionStorage.setItem('ik.demo.pin','1234')
if (!sessionStorage.getItem('rc6-started')) {
  writeStaffSession(session)
  sessionStorage.setItem('rc6-started','yes')
}
document.getElementById('reset')!.onclick=()=>{
  if (confirm('Bu sekmedeki örnek siparişler, ayarlar ve test listesi sıfırlansın mı?')) {
    resetWizard()
    sessionStorage.removeItem('rc6-state')
    sessionStorage.removeItem('rc6-started')
    sessionStorage.removeItem('rc8-options')
    sessionStorage.removeItem('practice-device-v1')
    sessionStorage.removeItem('checklist-v1')
    location.replace(setup?'/?kurulum=1':'/')
  }
}
document.addEventListener('click',e=>{
  const a=(e.target as Element).closest('a')
  if (!a||e.defaultPrevented||a.hash.startsWith('#ornek-takip/')) return
  e.preventDefault()
  if(['/satis','/satis/paket','/m/kurye'].includes(a.pathname)) location.assign('/#'+a.pathname)
  else alert('Bu bölüm yalnızca tam test sunucusunda kullanılabilir.')
})
window.addEventListener('hashchange',()=> { if (location.hash.startsWith('#/')) location.reload() })
createRoot(document.getElementById('root')!).render(setup?<Wizard/>:<BrowserRouter><RegisterWorkspace><DemoModules/><PosScreen fetchImpl={fetchDemo} idbFactory={null}/></RegisterWorkspace></BrowserRouter>)

}
