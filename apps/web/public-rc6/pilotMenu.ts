// Sentetik örnekler. Tarihsel tutarlar, menüde sonradan değiştirilen fiyattan bağımsızdır.
export const pilotItems = [
  { id: '9ba5a589-3c56-4779-a93a-d20000000001', name: 'Kıymalı pide', price: 22000 },
  { id: '9ba5a589-3c56-4779-a93a-d20000000002', name: 'Kaşarlı pide', price: 24550 },
  { id: '9ba5a589-3c56-4779-a93a-d20000000003', name: 'Yayık ayranı', price: 4000 },
]
export const taxChoices = [0,100,1000,2000]
export const receipts = [
  { no: '101', label: 'Nakit', amount: 26000 },
  { no: '102', label: 'Kart', amount: 24550 },
  { no: '103', label: 'İade', amount: -4000 },
]
export const dayNet = receipts.reduce((sum,r) => sum+r.amount,0)
export const expectedNet = 46550
const phone = '5550000009'
const clientRows = [
  {phone,name:'Örnek Misafir',label:'Ev',address:'Örnek Sokak 1'},
  {phone,name:'Örnek Misafir',label:'İş',address:'Deneme Caddesi 2'},
  {phone,name:'Örnek Misafir',label:'Ev',address:'Örnek Sokak 1'},
]
const unique = new Map(clientRows.map(c => [c.address,c]))
export const duplicateCount = clientRows.length-unique.size
export const pilotCustomer = {
  id:'9ba5a589-3c56-4779-a93a-d20000000004',phone,name:clientRows[0].name,kind:'Bireysel',
  addresses:[...unique.values()].map((r,i)=>({...r,id:'9ba5a589-3c56-4779-a93a-d2000000000'+(i+5)}))
}
export type PilotPrice = {price:number,taxRateBp:number}
export function validMenu(rows: unknown): rows is PilotPrice[] {
  return Array.isArray(rows) && rows.length === pilotItems.length && rows.every(r =>
    Number.isSafeInteger(r?.price) && r.price>0 && r.price<=100000000 && taxChoices.includes(r.taxRateBp))
}
export function moneyOf(input: string) {
  const value=input.trim()
  if (!/^\d{1,7}([,.]\d{1,2})?$/.test(value)) return 0
  const price=Math.round(Number(value.replace(',','.'))*100)
  return price<=100000000 ? price : 0
}
