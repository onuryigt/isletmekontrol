import {test,expect,vi} from 'vitest'
import {fireEvent,render,screen} from '@testing-library/react'
import {TrialGuide,trialTasks} from './TrialGuide'
test('kayıt ve insan kontrolü birbirine karışmaz',()=>{
 const go=vi.fn()
 const {unmount}=render(<TrialGuide go={go}/>)
 fireEvent.click(screen.getAllByText('Kontrol ettim')[0])
 fireEvent.click(screen.getByText('Mutfağa git'))
 expect(go).toHaveBeenCalledWith('kitchen')
 unmount()
 render(<TrialGuide go={go}/>)
 expect(screen.getByText('1 / 6 kontrol tamamlandı')).toBeVisible()
 expect(sessionStorage.getItem('checklist-v1')).toBe('{"notes":true}')
})
test('başarısız veya iptal edilmiş ödemeyi ikinci ödeme saymaz',()=>{
 const tasks=trialTasks({tickets:[{lines:[{note:'Açık olsun'}],status:'PAID',payments:[{status:'SUCCESS'},{status:'VOIDED'}]}]})
 expect(tasks[0].done).toBe(true)
 expect(tasks[2].done).toBe(false)
})
