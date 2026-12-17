export const labels = {
  RECEIVED: 'Sipariş alındı', PREPARING: 'Hazırlanıyor', READY: 'Hazır',
  ON_WAY: 'Yolda', COMPLETED: 'Teslim edildi', CANCELLED: 'İptal edildi',
}
export type Stage = keyof typeof labels
export function stage(status:string):Stage {
  switch (status) {
    case 'ACCEPTED': return 'PREPARING'
    case 'READY': case 'CALLED': return 'READY'
    case 'HANDOVER': case 'ARRIVED': return 'ON_WAY'
    case 'DELIVERED': return 'COMPLETED'
    case 'REJECTED': case 'FAILED': case 'CANCELLED': return 'CANCELLED'
    default:return 'RECEIVED'
  }
}
// The public sample has no shared database. Only a stage, never a ticket identifier, crosses devices.
export function trackingLink(status:string) {
  return location.origin+'/#ornek-takip/'+stage(status)
}
export function readStage(hash:string):Stage|null {
  const match=/^#ornek-takip\/([A-Z_]+)$/.exec(hash)
  return match && Object.hasOwn(labels,match[1]) ? match[1] as Stage : null
}
