import { expect, test } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DemoKitchen } from './DemoKitchen'
import { fetchDemo } from './simulation'
import sample from './sample.json'

async function send(path: string, body: object) {
  const res = await fetchDemo('/api/pos/' + path, { method: 'POST', body: JSON.stringify(body) })
  expect(res.ok).toBe(true)
  return res.json()
}
const line = { menuItemId: sample['menu/terminal'].items[0].id, quantity: 2, note: 'Şekersiz' }

test('gönderilen kalemler hazır olur ve servis edilince mutfaktan kalkar', async () => {
  const { ticket } = await send('tickets', {})
  const path = 'tickets/' + ticket.id + '/commands'
  await send(path, { type: 'ADD_ITEM', version: 1, ...line })
  await send(path, { type: 'SEND', version: 2 })
  render(<DemoKitchen />)
  expect(screen.getByText('Şekersiz')).toBeVisible()
  fireEvent.click(screen.getByText('Hazır işaretle'))
  fireEvent.click(await screen.findByText('Hazır (1)'))
  fireEvent.click(screen.getByText('Servis edildi'))
  expect(await screen.findByText('Hazır (0)')).toBeVisible()
  expect(JSON.parse(sessionStorage.getItem('rc6-state')!).tickets[0].lines[0].served).toBe(true)
})

test('onay bekleyen paket mutfakta görünmez, onaylı sipariş paket ekranında hazır olur', async () => {
  const path = 'terminal/delivery/orders'
  const create = (note: string) => send(path, { orderType: 'TAKEAWAY', paymentChannel: 'CASH', items: [line], note })
  await create('Bekliyor')
  const { id } = await create('Onaylı')
  await send(path + '/' + id, { action: 'approve' })
  render(<DemoKitchen />)
  expect(screen.queryByText(/Bekliyor/)).toBeNull()
  expect(screen.getByText(/Onaylı/)).toBeVisible()
  fireEvent.click(screen.getByText('Hazır işaretle'))
  expect(await screen.findByText('Hazır (1)')).toBeVisible()
  expect(JSON.parse(sessionStorage.getItem('rc6-state')!).orders[0].status).toBe('READY')
})
