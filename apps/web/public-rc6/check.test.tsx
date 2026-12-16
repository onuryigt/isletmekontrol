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
      fireEvent.click(await screen.findByRole('button',{name:/^Ekle ·/}))
      fireEvent.click(await screen.findByText('Yeni müşteri'))
      for(const [label,value] of [['Ad','Örnek'],['Telefon','05550000000'],['Adres','Deneme Sokak 5']])
        fireEvent.change(screen.getByLabelText(label),{target:{value}})
      fireEvent.click(await screen.findByText('Kaydet'))
      fireEvent.click(await screen.findByText('Bu adrese gönder'))
      fireEvent.click(await screen.findByRole('button',{name:/^Siparişi aç/}))
      fireEvent.change(await screen.findByLabelText(/Hazırlama süresi/),{target:{value:'15'}})
      fireEvent.click(screen.getByText('Onayla'))
      await screen.findByText('Hazır')
    }
  }
})
