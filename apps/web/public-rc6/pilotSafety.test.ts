import {expect,it} from 'vitest'
import {safeToUpdate} from './pilotSafety'

it('bozuk veri, açık sipariş, ödeme veya basılmamış fiş varken bekler',()=>{
 const safe=(state:string,receipt='{"payment":"idle"}')=>safeToUpdate({
  getItem:(key:string)=>key==='rc6-state'?state:receipt
 } as Storage)
 const closed='{"tickets":[{"status":"PAID"}],"orders":[]}'
 expect(safe('bad')).toBe(false)
 expect(safe('{"tickets":[{"status":"OPEN"}],"orders":[]}')).toBe(false)
 expect(safe('{"tickets":[],"orders":[{"status":"PENDING"}]}')).toBe(false)
 expect(safe(closed,'{"payment":"pending"}')).toBe(false)
 expect(safe(closed,'{"payment":"approved","status":"ready"}')).toBe(false)
 expect(safe(closed,'{"payment":"approved","status":"printed"}')).toBe(true)
 expect(safe(closed)).toBe(true)
})
