import {expect,it,vi,beforeEach} from 'vitest'
import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {WizardChannels,resetChannels,channelsReady} from './WizardChannels'
import {fetchDemo,installPilot,resetPilot} from './simulation'
import {pilotItems} from './pilotMenu'

const click=(name:string)=>fireEvent.click(screen.getByRole('button',{name}))
const save='Kaydet ve devam et'
const test='Örnek siparişleri dene'
const board=async()=>(await fetchDemo('/api/pos/terminal/delivery')).json()
beforeEach(resetChannels)
it('kanallar ayrı eşlenir, tekrar tek sipariş açar, kurye seçimi pakete yansır',async()=>{
  const next=vi.fn()
  render(<WizardChannels done={false} onDone={next}/>)
  const choice=await screen.findByLabelText('Getir Yemek ürün eşlemesi') as HTMLSelectElement
  const correct=choice.value
  fireEvent.change(choice,{target:{value:''}})
  fireEvent.click(screen.getByLabelText('Kendi kuryeme atama yap'))
  click(test)
  expect(await screen.findByText(/^Eşleme yanlış/)).toBeVisible()
  click(save)
  expect(next).not.toHaveBeenCalled()
  expect((await board()).orders).toHaveLength(3)
  fireEvent.change(choice,{target:{value:correct}})
  click(test)
  await screen.findByText(/4 \/ 4 kanal denemesi geçti/)
  click(test)
  await waitFor(()=>expect(screen.getByText(save)).toBeEnabled())
  expect((await board()).orders).toHaveLength(4)
  expect(channelsReady()).toBe(false)
  click(save)
  await waitFor(()=>expect(next).toHaveBeenCalledOnce())
  expect(channelsReady()).toBe(true)
  expect((await board()).branch.assign).toBe(true)
  fireEvent.click(screen.getByLabelText('Getir Yemek'))
  expect(channelsReady()).toBe(false)
  expect(screen.queryByLabelText('Getir Yemek ürün eşlemesi')).toBeNull()
  resetChannels()
  expect(channelsReady()).toBe(false)
})
it('işletme tüm platformları kapatabilir',async()=>{
  const next=vi.fn()
  render(<WizardChannels done={false} onDone={next}/>)
  for (const name of ['Getir Yemek','Yemeksepeti','Trendyol Yemek','Migros Yemek']) fireEvent.click(await screen.findByLabelText(name))
  expect(screen.queryByText(test)).toBeNull()
  click(save)
  await waitFor(()=>expect(next).toHaveBeenCalledOnce())
  expect(channelsReady()).toBe(true)
})
it('pide menüsü etkinse yeni fiyatlar kullanılır ve sonraki değişiklikte kontrol yenilenir',async()=>{
  const rows=pilotItems.map(i=>({price:i.price+125,taxRateBp:1000}))
  expect(installPilot(rows)).toBe(true)
  const next=vi.fn()
  render(<WizardChannels done={false} onDone={next}/>)
  expect(await screen.findByLabelText('Migros Yemek ürün eşlemesi')).toHaveValue(pilotItems[2].id)
  click(test)
  await screen.findByText(/4 \/ 4 kanal denemesi geçti/)
  click(save)
  await waitFor(()=>expect(next).toHaveBeenCalledOnce())
  expect(channelsReady()).toBe(true)
  expect((await board()).orders.find((o:{channel:string})=>o.channel==='GETIR')).toMatchObject({total:rows[1].price,collected:true})
  expect(installPilot(rows.map(r=>({...r,price:r.price+100})))).toBe(true)
  expect(channelsReady()).toBe(false)
  resetPilot()
})
