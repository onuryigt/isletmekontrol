import {expect,test} from 'vitest'
import {readStage,trackingLink} from './demoTracking'
import {fetchDemo} from './simulation'

async function call(path:string, body?:object){
 const r=await fetchDemo('/api/pos/terminal/delivery'+path,body?{method:'POST',body:JSON.stringify(body)}:{})
 return {ok:r.ok,...await r.json()}
}
test('aynı arama tek bildirim bırakır ve müşteri veya paket açmaz',async()=>{
 await call('/demo-call',{});await call('/demo-call',{})
 const inbox=await call('/inbox')
 expect(inbox.calls).toHaveLength(1)
 expect((await call('')).orders).toHaveLength(0)
 expect(JSON.parse(sessionStorage.getItem('rc6-state')!).customers).toEqual([])
})
test('dış kurye ret ve belirsiz sonucu korur, aynı paket iki kez teslim edilmez',async()=>{
 const {id}=await call('/demo-courier',{})
 expect((await call('/demo-courier',{})).id).toBe(id)
 const act=(action:string)=>call('/orders/'+id,{action})
 const reply=(result:string)=>call('/demo-request',{id,result})
 expect((await act('prepared')).status).toBe('READY')
 const no=await reply('REJECTED')
 expect((await act('handover')).ok).toBe(false)
 const wait=await reply('PENDING')
 expect(wait.requestId).not.toEqual(no.requestId)
 expect((await act('handover')).ok).toBe(false)
 expect((await reply('ACCEPTED')).requestId).toEqual(wait.requestId)
 expect((await reply('ACCEPTED')).ok).toBe(false)
 expect((await act('handover')).status).toBe('HANDOVER')
 expect((await act('deliver')).collected).toBe(true)
 expect((await act('deliver')).ok).toBe(false)
})
test('örnek takip kodunda kişi, tutar ve sipariş numarası bulunmaz',()=>{
 expect(trackingLink('HANDOVER')).toBe(location.origin+'/#ornek-takip/ON_WAY')
 expect(readStage('#ornek-takip/ON_WAY')).toBe('ON_WAY')
 expect(readStage('#ornek-takip/UNKNOWN')).toBeNull()
})
