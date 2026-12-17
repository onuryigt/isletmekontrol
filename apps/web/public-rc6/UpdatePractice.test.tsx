import {render,screen,fireEvent} from '@testing-library/react'
import {expect,it,vi} from 'vitest'
import {UpdatePractice} from './UpdatePractice'

const button=(name:string|RegExp)=>screen.getByRole('button',{name})
const tap=(name:string|RegExp)=>fireEvent.click(button(name))
const apply='Güncellemeyi uygula'
const verify='Açılışı doğrula'

it('ödeme ve duraklatma aşılmadan sırayla pilot, yüzde on ve tüm kasalar doğrulanır',()=>{
  const network=vi.spyOn(globalThis,'fetch')
  try {
    render(<UpdatePractice/>)
    expect(button(/Tümü/)).toBeDisabled()
    tap(/Pilot/)
    tap('Duraklat')
    expect(button(apply)).toBeDisabled()
    tap('Dağıtıma devam et')
    tap(apply)
    tap(verify)
    expect(screen.getByText('1 / 20 doğrulandı')).toBeVisible()
    tap(/%10/)
    expect(button(apply)).toBeDisabled()
    tap('Örnek ödemeyi tamamla')
    tap(apply)
    tap(verify)
    expect(screen.getByText('2 / 20 doğrulandı')).toBeVisible()
    tap(/Tümü/)
    tap(apply)
    tap('Açılış hatasını dene')
    expect(screen.getByText(/18 kasa 1.0 sürümüne döndü/)).toBeVisible()
    expect(screen.getByText('2 / 20 doğrulandı')).toBeVisible()
    tap('Düzeltip yeniden hazırla')
    tap(apply)
    tap(verify)
    expect(screen.getByText('20 / 20 doğrulandı')).toBeVisible()
    tap('Provayı tekrarla')
    expect(screen.getByText('0 / 20 doğrulandı')).toBeVisible()
    expect(network).not.toHaveBeenCalled()
  } finally { network.mockRestore() }
})

it('özellik anahtarı sürümü etkilemez ve sayfa kapanınca prova saklanmaz',()=>{
  const view=render(<UpdatePractice/>)
  fireEvent.click(screen.getByText('Kasalarda kuyruk durumunu göster'))
  expect(screen.getByText('Karaali · Bekleyen işlem yok')).toBeVisible()
  tap('Paketi hazırla')
  tap(apply)
  tap('Açılış hatasını dene')
  expect(screen.getByText('1.0 · Geri alındı')).toBeVisible()
  expect(screen.getByText('Karaali · Bekleyen işlem yok')).toBeVisible()
  view.unmount()
  render(<UpdatePractice/>)
  expect(screen.queryByText('Karaali · Bekleyen işlem yok')).toBeNull()
  expect(button(/Pilot/)).toBeEnabled()
})
