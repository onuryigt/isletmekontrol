import {render,screen,fireEvent,within,waitFor} from '@testing-library/react'
import {test,expect} from 'vitest'
import {BrowserRouter} from 'react-router-dom'
import {PosScreen} from '../src/pages/pos/PosScreenPage'
import {RegisterWorkspace} from '../src/pages/pos/RegisterWorkspace'
import {writeStaffSession,writeTerminalToken} from '../src/lib/posTerminal'
import {fetchDemo,session} from './simulation'
for(const path of ['/satis','/satis/paket'])test(path,async()=>{
  history.replaceState(null,'',path)
  writeTerminalToken('demo-terminal')
  writeStaffSession(session)
  render(<BrowserRouter><RegisterWorkspace><PosScreen fetchImpl={fetchDemo} idbFactory={null}/></RegisterWorkspace></BrowserRouter>)
  {
    if(path==='/satis'){
      fireEvent.click((await screen.findAllByText('Salon'))[0])
      fireEvent.click((await screen.findAllByText('Salon 2'))[0])
      fireEvent.click(await screen.findByRole('button',{name:'Masayı aç'}))
      fireEvent.click((await screen.findAllByText('Latte'))[0])
      await screen.findAllByText(/120,00/)
      fireEvent.click(await screen.findByRole('button',{name:'Nakit ile öde'}))
      const dlg=await screen.findByRole('dialog',{name:'Nakit ile ödeme'})
      fireEvent.change(within(dlg).getByLabelText('Alınan nakit'),{target:{value:'120'}})

      const pay=within(dlg).getByRole('button',{name:/Ödemeyi al/})
      fireEvent.click(pay)
      await waitFor(()=>expect(JSON.parse(sessionStorage.getItem('rc6-state')!).tickets[0].status).toBe('PAID'))
    }else{
      fireEvent.click((await screen.findAllByRole('button',{name:/telefon siparişi/i}))[0])
      fireEvent.click((await screen.findAllByRole('button',{name:/Latte/}))[0])
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('button',{name:/1 × Latte/})).toBeVisible()
      expect(screen.queryByLabelText('Teslim saati')).toBeNull()
      fireEvent.click(await screen.findByText('Yeni müşteri'))
      for(const [label,value] of [['Ad','Örnek'],['Telefon','05550000000'],['Adres','Deneme Sokak 5']])
        fireEvent.change(screen.getByLabelText(label),{target:{value}})
      fireEvent.click(await screen.findByText('Kaydet'))
      // Yazılan adres kaydedilince seçili gelir; ayrıca seçilmez.
      expect(await screen.findByRole('button',{name:'Müşteri değiştir'})).toBeVisible()
      expect(screen.getByText(/Deneme Sokak 5/)).toBeVisible()
      fireEvent.click(await screen.findByRole('button',{name:/^Siparişi aç/}))
      const accept = await screen.findByText('Onayla')
      expect(screen.queryByRole('combobox',{name:/Hazırlama süresi/})).toBeNull()
      expect(screen.queryByText('Kurye hesabı')).toBeNull()
      fireEvent.click(accept)
      fireEvent.click(await screen.findByText('Hazır'))
      fireEvent.click(await screen.findByText('Yola çıkar'))
      fireEvent.click(await screen.findByRole('button',{name:'Teslim edildi'}))
      expect(await screen.findByText(/Tahsil edildi/)).toBeVisible()
    }
  }
})
