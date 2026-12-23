import {render,screen,fireEvent} from '@testing-library/react'
import {test,expect} from 'vitest'
import {BrowserRouter} from 'react-router-dom'
import {PosScreen} from '../src/pages/pos/PosScreenPage'
import {RegisterWorkspace} from '../src/pages/pos/RegisterWorkspace'
import {writeStaffSession,writeTerminalToken} from '../src/lib/posTerminal'
import {fetchDemo,session} from './simulation'
import sample from './sample.json'

test('Kasada kurye ata, kurye ekranında teslim et, vardiyanın kasa bakiyesini doğrula',async()=>{
  const post=async(path:string,body:object)=>{
    const response=await fetchDemo('/api/pos/terminal/delivery/'+path,{method:'POST',body:JSON.stringify(body)})
    expect(response.ok).toBe(true)
    return response.json()
  }
  const c=await post('customer',{name:'Örnek',phone:'05550000004',address:'Deneme Sokak 5'})
  const tea=sample['menu/terminal'].items.find(item=>item.name==='Çay')!
  await post('orders',{orderType:'DELIVERY',paymentChannel:'CASH',customerId:c.id,addressId:c.addresses[0].id,items:[{menuItemId:tea.id,quantity:2}]})
  const open=(path:string)=>{
    history.replaceState(null,'',path)
    writeTerminalToken('demo-terminal')
    writeStaffSession(session)
    return render(<BrowserRouter><RegisterWorkspace><PosScreen fetchImpl={fetchDemo} idbFactory={null}/></RegisterWorkspace></BrowserRouter>)
  }
  const click=async(name:string|RegExp)=>fireEvent.click(await screen.findByRole('button',{name}))
  const register=open('/satis/paket')
  fireEvent.click(await screen.findByText('Teslimat ayarları'))
  fireEvent.click(await screen.findByRole('switch',{name:'Kendi kuryemi ata'}))
  await screen.findByText('Kurye hesabı')
  fireEvent.click(await screen.findByRole('switch',{name:'Hazırlama süresini sor'}))
  await screen.findByRole('switch',{name:'Hazırlama süresini sor',checked:true})
  await click(/#1 · Paket/)
  fireEvent.change(await screen.findByRole('combobox',{name:/Hazırlama süresi/}),{target:{value:'15'}})
  await click('Onayla')
  await click('Hazır')
  expect(await screen.findByRole('button',{name:/Deneme Kasa Sorumlusu · 0 aktif/})).toHaveAttribute('aria-pressed','true')
  await click('Kurye çağır · Deneme Kasa Sorumlusu')
  await click('Kuryeye teslim et')
  await screen.findByRole('button',{name:'Ulaştı'})
  register.unmount()
  open('/m/kurye')
  await click('Ulaştı')
  await screen.findByText('Ulaştı',{selector:'span.tag'})
  await click('Teslim edildi')
  expect(await screen.findByText(/Tahsil edildi/)).toBeVisible()
  expect(await screen.findByText(/0 aktif · bugün 1 paket · ₺70,00 nakit/)).toBeVisible()
  await click('Nakdi devret ve kapat')
  expect(await screen.findByText('Devredilecek nakit · ₺70,00')).toBeVisible()
  await click('Devri onayla')
  expect(await screen.findByRole('button',{name:'Vardiya aç'})).toBeEnabled()
},30000)
