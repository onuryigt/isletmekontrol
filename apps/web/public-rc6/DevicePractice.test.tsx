import {test,expect} from 'vitest'
import {render,screen,fireEvent} from '@testing-library/react'
import {DevicePractice,transition,initial} from './DevicePractice'

test('aynı çalışma için yanıt kaybı ve kâğıt hatası çekimi tekrarlatmaz',()=>{
 const wait=transition(initial,'charge')
 expect(transition(wait,'charge')).toBe(wait)
 const ok=transition(wait,'check')
 const paper=transition(ok,'paper')
 expect(transition(paper,'print')).toBe(paper)
 const printed=transition(transition(paper,'replace'),'print')
 expect(transition(printed,'print')).toBe(printed)
 const returned=transition(printed,'refund')
 expect(transition(returned,'refund')).toBe(returned)
 expect(transition(returned,'restart')).toBe(initial)
})
test('bekleyen kart ve fiş durumları menü kapatılsa da korunur',()=>{
 const {unmount}=render(<DevicePractice/>)
 const tap=(t:string)=>fireEvent.click(screen.getByText(t))
 tap('58 mm');tap('Kartla 23 TL dene');unmount()
 render(<DevicePractice/>)
 tap('Ödeme durumunu sorgula');tap('Kâğıt bitmesini dene')
 expect(screen.queryByText('Kartla 23 TL dene')).toBeNull()
 tap('Rulo takıldı');tap('Fişi simüle et');tap('2 TL iade dene')
 expect(screen.getByText(/21 TL net/)).toBeVisible()
})
