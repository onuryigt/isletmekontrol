import { Alert, Box, Button, Paper, Stack, Typography } from '@mui/material'
import { useMemo, useState } from 'react'
import { useClock } from '../src/pages/pos/deviceScreen'
import { fetchDemo } from './simulation'

interface Line {
  id: string; quantity: number; name: string; note?: string
  sent?: boolean; served?: boolean; ready?: boolean; sentAt?: string
}
interface Entry {
  id: string; number: number; orderType: string; lines: Line[]; status: string
  tableName?: string; version?: number; ticketNote?: string; note?: string
  kitchenDue?: string; openedAt?: string; promisedAt?: string
}
interface Card {
  entry: Entry; lines: Line[]; ready: boolean; delivery: boolean; start: number
}

function queue(state: { tickets: Entry[]; orders: Entry[] }, now: number) {
  const cards: Card[] = []
  for (const entry of state.tickets) {
    if (entry.status !== 'OPEN') continue
    for (const ready of [false, true]) {
      const lines = entry.lines.filter(line => line.sent && !line.served && !!line.ready === ready)
      if (!lines.length) continue
      const start = Math.min(...lines.map(l => Date.parse(l.sentAt || entry.openedAt || '') || now))
      cards.push({ entry, lines, start, ready, delivery: false })
    }
  }
  for (const entry of state.orders) {
    const ready = entry.status === 'READY'
    const start = Date.parse(entry.kitchenDue || '') || now
    if (!ready && (entry.status !== 'ACCEPTED' || start > now)) continue
    cards.push({ entry, lines: entry.lines, start, ready, delivery: true })
  }
  return cards.sort((a, b) => a.start - b.start)
}

export function DemoKitchen() {
  const now = useClock()
  const raw = sessionStorage.getItem('rc6-state')
  const state = useMemo(() => raw ? JSON.parse(raw) : { tickets: [], orders: [] }, [raw])
  const cards = queue(state, now)
  const [ready, select] = useState(false)
  const [busy, block] = useState(false)
  const [error, fail] = useState('')
  const [notice, tell] = useState('')
  const list = cards.filter(c => c.ready === ready)
  async function mark({ entry, delivery, lines, ready }: Card) {
    if (busy) return
    block(true); fail(''); tell('')
    try {
      const path = delivery ? 'terminal/delivery/orders/' + entry.id : 'tickets/' + entry.id + '/commands'
      const body = delivery ? { action: 'prepared' } : {
        type: ready ? 'MARK_SERVED' : 'KITCHEN_READY', clientOpId: crypto.randomUUID(),
        version: entry.version, lineIds: lines.map(l => l.id),
      }
      const response = await fetchDemo('/api/pos/' + path, { method: 'POST', body: JSON.stringify(body) })
      if (!response.ok) throw new Error((await response.json()).message)
      tell('#' + entry.number + (ready ? ' servis edildi.' : ' hazır.'))
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Sipariş güncellenemedi.')
    } finally { block(false) }
  }
  return <Box sx={{ p: { xs: 1.5, sm: 3 }, overflow: 'auto', '& button': { minHeight: 48 } }}>
    <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" mb={2}>
      <Typography component="h1" variant="h5" mr={2}>Mutfak</Typography>
      {[false, true].map(v => <Button key={String(v)} aria-pressed={v === ready} variant={v === ready ? 'contained' : 'text'}
        onClick={() => { select(v); tell('') }}>{v ? 'Hazır' : 'Hazırlanacak'} ({cards.filter(c => c.ready === v).length})</Button>)}
    </Stack>
    {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {notice && <Alert severity="success" sx={{ mb: 2 }} onClose={() => tell('')}>{notice}</Alert>}
    {!list.length && <Typography color="text.secondary">{ready ? 'Teslim bekleyen sipariş yok.' : 'Kasadan mutfağa gönderilen ürünler ve onaylanan paket siparişleri burada görünür.'}</Typography>}
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'repeat(auto-fill,minmax(min(100%,300px),1fr))', alignItems: 'start' }}>
      {list.map(card => {
        const { entry: e, delivery, start, lines } = card
        const late = !ready && delivery && Date.parse(e.promisedAt || '') < now
        const note = e.ticketNote || e.note
        return <Paper variant="outlined" key={String(delivery) + e.id + ready} sx={{ p: 2, overflowWrap: 'anywhere' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <Typography component="h2" variant="h6">#{e.number} · {e.tableName || (delivery ? e.orderType === 'DELIVERY' ? 'Paket' : 'Gel-al' : 'Kasa')}</Typography>
            {!ready && <Typography color={late ? 'error.main' : 'text.secondary'}>{late && 'Gecikti · '}{Math.max(0, Math.floor((now - start) / 60000))} dk</Typography>}
          </Stack>
          {note && <Typography color="warning.main">Sipariş notu · {note}</Typography>}
          {lines.map(l => <Box key={l.id} sx={{ py: 1.5, borderTop: 1, borderColor: 'divider', mt: 1 }}>
            <Typography fontWeight={700}>{l.quantity} × {l.name}</Typography>
            {l.note && <Typography color="warning.main">{l.note}</Typography>}
          </Box>)}
          {ready && delivery ? <Typography color="primary">Teslimata paket servis ekranından devam edin.</Typography>
            : <Button fullWidth variant="contained" disabled={busy} onClick={() => mark(card)}>{ready ? 'Servis edildi' : 'Hazır işaretle'}</Button>}
        </Paper>
      })}
    </Box>
  </Box>
}
