export function safeToUpdate(storage: Storage) {
  try {
    const state=JSON.parse(storage.getItem('rc6-state')??'{"tickets":[],"orders":[]}')
    const receipt=JSON.parse(storage.getItem('practice-device-v1')??'{"payment":"idle"}')
    return ['idle','refunded'].includes(receipt.payment) || (receipt.payment==='approved'&&receipt.status==='printed')
      ? state.tickets.every((t:{status:string})=>['CLOSED','CANCELLED','PAID','VOIDED'].includes(t.status))
        && state.orders.every((o:{status:string})=>['CANCELLED','FAILED','DELIVERED','REJECTED'].includes(o.status))
      : false
  } catch {return false}
}
