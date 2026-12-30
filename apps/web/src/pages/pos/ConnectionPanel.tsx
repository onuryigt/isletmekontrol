import { type Say, useLanguage } from './terminalLanguage';
import { CASH_DECISION_NOTICE } from './offline/rebase';
/**
 * POS-10a: Bağlantı paneli (göstergeye dokununca). Durum ve nedeni, son
 * bağlantı zamanı, kuyruktaki işlemler (adisyon, işlem, kim, ne zaman, durum),
 * çakışmalar, PIN bekleyenler, eşitleme günlüğü, "Şimdi gönder", kesikken
 * açık/kapalı işlemler ve yönetici için "Çevrimdışını dene".
 */
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import BlockIcon from '@mui/icons-material/Block';
import SendIcon from '@mui/icons-material/Send';
import { Alert, Box, Button, Chip, Divider, Drawer, FormControlLabel, IconButton, Stack, Switch, Typography } from '@mui/material';
import { useId, useMemo, useState } from 'react';

import { errorText } from '../../components/common';
import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { CONN_LABEL, REASON_ENGLISH } from './ConnectionIndicator';
import { posPhrase } from '../../lib/posPhrases';
import { useOffline } from './offline/OfflineContext';
import type { OutboxEntry, OutboxState } from './offline/outbox';
import type { PrintStatus } from './offline/printQueue';

const stateLabel = (state: OutboxState, tr: Say) => ({ queued: tr('Kuyrukta', 'Queued'), sending: tr('Gönderiliyor', 'Sending'), conflict: tr('Çakışma', 'Conflict'), auth: tr('PIN bekliyor', 'Awaiting PIN') })[state];
const printState = (status: PrintStatus, tr: Say) => ({ waiting: tr('Bekliyor', 'Waiting'), sent: tr('Gönderildi', 'Sent'), printed: tr('Basıldı', 'Printed'), failed: tr('Hata', 'Error'), none: tr('Yazdırma yok', 'No printing') })[status];

/** Kesikken açık / kapalı işlemler (docs/pos-cevrimdisi.md §8). */
export const offlineOpen = (tr: Say) => [
  tr('Ürün ekleme (seçenek, porsiyon, set menü, not), adet, kalem notu, taslak kalemi silme', 'Adding items (options, portions, set menus, notes), quantities, item notes, removing draft items'),
  tr('Hızlı satış adisyonu ve masa açma (kişi sayısı, müşteri adı): geçici numara Ç-1, Ç-2 …', 'Quick sale tickets and opening tables (guests, customer name): temporary numbers Ç-1, Ç-2 …'),
  tr('Adisyonu bekletme, başka açık adisyona geçme (son bilinen hal)', 'Putting a ticket on hold and switching to another open ticket (last known state)'),
  tr('Hesap isteme, müşteri, kişi sayısı, adisyon notu', 'Requesting the bill, customer, number of guests, ticket note'),
  tr('PIN ile giriş ve kilit (bu cihazda daha önce girmiş personel)', 'Signing in with PIN and locking (staff who used this device before)'),
  tr('Nakit ödeme ve adisyon kapama (tutarla; kısmi nakit dahil): para üstü cihazda, ödeme kuyruğa yazılır, adisyon "Kapandı (kuyrukta)" (işletme ayarı kapalıysa yok)', 'Cash payment and closing the ticket (by amount, partial cash included): change is calculated here, the payment is queued and the ticket shows “Closed (queued)” (unless the business turned this off)'),
  tr('Kart "sonra eşle": bağımsız cihazdan çekilen kart (işletme ayarı açıksa; yönetici panelde eşler)', 'Card “match later”: card charged on a separate device (if the business allows it; a manager matches it in the panel)'),
];
export const offlineClosed = (tr: Say) => [
  tr('Kart / terminal, yemek kartı, mobil ödeme; hesap bölme ve kalem bazlı ödeme; ödeme silme / düzeltme, iade, yeniden açma', 'Card / terminal, meal card, mobile payment; splitting the bill and paying by item; deleting or correcting payments, refunds, reopening'),
  tr('Bekleyen kart ödemeleri, cari hesaplar, sadakat ve personel puanıyla ödeme, ödenmez', 'Pending card payments, accounts, loyalty and staff points, unpaid'),
  tr('İkram, iptal / zayi, indirim, fiyat değiştirme, servis ücreti, adisyon iptali', 'Complimentary, void / waste, discounts, price changes, service charge, voiding a ticket'),
  tr('Masa taşıma / birleştirme, ürün taşıma, garson atama, devralma', 'Moving / merging tables, moving items, assigning a waiter, taking over'),
  tr('Tükendi işaretleme, masa temizleme', 'Marking items sold out, cleaning tables'),
  tr('Mutfağa gönderme, marş, yeniden basma, servis edildi, hesap fişi, çağrı numarası', 'Sending to the kitchen, fire, reprinting, marking as served, bill slip, call number'),
  tr('Kampanya / kupon, silmeyi ya da taşımayı geri alma, uzaktan onay talebi', 'Campaigns / coupons, undoing a removal or a move, remote approval requests'),
  tr('Paket servis ve platform siparişleri', 'Delivery and platform orders'),
  tr('Eşlemeyi kaldırma', 'Unpairing the device'),
];

const probeLabel = (value: boolean | null | undefined, tr: Say) => value == null ? tr('Bekleniyor', 'Waiting') : value ? tr('Erişiliyor', 'Reachable') : tr('Erişilemiyor', 'Unreachable');

export function ConnectionPanel() {
  const { t: tr } = useLanguage();
  const off = useOffline();
  const ds = useDs();
  const titleId = useId();
  const { rt, conn, entries, conflicts, auth, log } = off;
  const groups = useMemo(() => {
    const m = new Map<string, OutboxEntry[]>();
    for (const e of entries) m.set(e.ticketId, [...(m.get(e.ticketId) ?? []), e]);
    return [...m.entries()];
  }, [entries]);
  const recent = useMemo(() => [...log].reverse().slice(0, 40), [log]);
  const stateText = conn.testMode ? tr('Çevrimdışı (deneme)', 'Offline test') : tr(CONN_LABEL[conn.state], { online: 'Online', offline: 'Offline', weak: 'Weak connection' }[conn.state]);
  const persistent = rt.db.persistent;

  return (
    <Drawer anchor="right" open={off.panelOpen} onClose={off.closePanel} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 480 }, bgcolor: ds.bg }, 'aria-labelledby': titleId } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id={titleId} component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          {tr('Bağlantı', 'Connection')}
        </Typography>
        <IconButton aria-label={tr('Kapat', 'Close')} onClick={off.closePanel} sx={{ width: 48, height: 48 }}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ p: 2, overflow: 'auto', display: 'grid', gap: 2 }}>
        <Box component="section" aria-label={tr('Durum', 'Status')} sx={{ p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
          <Typography fontWeight={700} sx={{ fontSize: 18, color: conn.state === 'online' ? ds.good : conn.state === 'weak' ? ds.warn : ds.crit }}>
            {stateText}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {tr(conn.reason, REASON_ENGLISH[conn.reason] ?? conn.reason)}
          </Typography>
          <Typography variant="body2">
            {tr('İnternet (site)', 'Internet (site)')} · {probeLabel(conn.internet, tr)} / {tr('Bulut', 'Cloud')} · {probeLabel(conn.cloud, tr)}
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            {conn.state === 'offline' ? `${tr('Kesinti başlangıcı', 'Offline since')}: ${timeOf(new Date(conn.since))}.` : `${tr('Bu durumun başlangıcı', 'In this state since')}: ${timeOf(new Date(conn.since))}.`}
            {conn.state === 'offline' && conn.lastOnlineAt ? ` ${tr('Son bağlantı', 'Last connection')}: ${timeOf(new Date(conn.lastOnlineAt))}.` : ''}
          </Typography>
          {conn.state !== 'online' && (
            <Typography variant="body2" sx={{ mt: 0.5, color: ds.ink2 }}>
              {tr('Satış sürüyor; işlemler cihazda kuyruğa yazılıyor ve bağlantı gelince sırayla gönderiliyor. Stok ve "tükendi" bilgisi eski olabilir.', 'Sales continue; operations are queued on this device and sent in order when the connection is back. Stock and sold-out information may be out of date.')}
            </Typography>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
            <Button variant="contained" startIcon={<SendIcon />} onClick={() => rt.syncNow()} disabled={!entries.length} sx={{ minHeight: 48 }}>
              {tr('Şimdi gönder', 'Send now')}
            </Button>
            {conflicts.length > 0 && (
              <Button variant="outlined" color="error" onClick={off.openConflicts} sx={{ minHeight: 48 }}>
                {tr('Çakışmaları aç', 'Open conflicts')} ({conflicts.length})
              </Button>
            )}
          </Stack>
        </Box>

        {!persistent && (
          <Alert severity="warning">{tr('Bu tarayıcı cihazda kalıcı depo vermiyor: sayfa kapanırsa kuyruktaki işlemler kaybolur. Bağlantı gelene kadar bu sekmeyi kapatmayın.', 'This browser has no permanent storage: queued operations are lost if the page closes. Do not close this tab until the connection is back.')}</Alert>
        )}

        {off.canTest && (
          <Box component="section" aria-label={tr('Çevrimdışı deneme', 'Offline test')} sx={{ p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
            <FormControlLabel
              control={<Switch checked={conn.testMode} onChange={(e) => rt.setTestMode(e.target.checked)} />}
              label={<Typography fontWeight={600}>{tr('Çevrimdışını dene', 'Try offline mode')}</Typography>}
              sx={{ minHeight: 48, m: 0 }}
            />
            <Typography variant="body2" color="text.secondary">
              {tr('İstekler yapay olarak kesilir; ekran gerçek bir kesintideki gibi çalışır. Bitirince kuyruk gönderilir ve rapor sunucuya yazılır.', 'Requests are blocked on purpose; the screen works as in a real outage. When you finish, the queue is sent and a report is saved on the server.')}
            </Typography>
          </Box>
        )}

        {auth.length > 0 && (
          <Box component="section" aria-label={tr('PIN bekleyenler', 'Awaiting PIN')}>
            <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
              {tr('PIN bekleyen işlemler', 'Operations awaiting PIN')}
            </Typography>
            {auth.map((a) => (
              <Stack key={a.membershipId} direction="row" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                <Typography sx={{ flex: 1 }}>
                  {a.staffName}: {tr('{n} işlem', '{n} operations', { n: a.count })}
                </Typography>
                <Button variant="outlined" onClick={() => off.askAuth(a.membershipId)} sx={{ minHeight: 44 }}>
                  {tr('PIN gir', 'Enter PIN')}
                </Button>
              </Stack>
            ))}
          </Box>
        )}

        <Box component="section" aria-label={tr('Kuyruk', 'Queue')}>
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            {tr('Kuyruk', 'Queue')} ({entries.length})
          </Typography>
          {!entries.length ? (
            <Typography variant="body2" color="text.secondary">
              {tr('Kuyrukta bekleyen işlem yok.', 'No operations in the queue.')}
            </Typography>
          ) : (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
              {groups.map(([ticketId, list]) => (
                <Box component="li" key={ticketId} sx={{ p: 1.25, borderRadius: '10px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
                  <Typography fontWeight={700}>{posPhrase(rt.ticketName(ticketId), tr)}</Typography>
                  <Box component="ul" aria-label={tr('{ticket} kuyruğu', 'Queue of {ticket}', { ticket: posPhrase(rt.ticketName(ticketId), tr) })} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                    {list.map((e) => (
                      <Box component="li" key={e.seq} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, borderTop: `1px solid ${ds.line}` }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600}>
                            {posPhrase(rt.describe(e), tr)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {e.staffName} · {timeOf(e.createdAt)}
                            {e.attempts ? ` · ${tr('{n}. deneme', 'attempt {n}', { n: e.attempts })}` : ''}
                            {e.state === 'conflict' && e.conflict ? ` · ${e.conflict.code === 'POS_CASH_DECISION_REQUIRED' ? tr(CASH_DECISION_NOTICE.tr, CASH_DECISION_NOTICE.en) : posPhrase(e.conflict.message, tr)}` : ''}
                          </Typography>
                        </Box>
                        <Chip size="small" label={stateLabel(e.state, tr)} color={e.state === 'conflict' ? 'error' : e.state === 'auth' ? 'warning' : 'default'} variant={e.state === 'queued' ? 'outlined' : 'filled'} />
                      </Box>
                    ))}
                  </Box>
                </Box>
              ))}
            </Box>
          )}
        </Box>

        {off.kitchen.length > 0 && (
          <Box component="section" aria-label={tr('Mutfağa gönderilmeyi bekleyenler', 'Waiting to be sent to the kitchen')}>
            <Typography component="h3" fontWeight={700} sx={{ mb: 0.5 }}>
              {tr('Mutfağa gönderilmeyi bekleyenler', 'Waiting to be sent to the kitchen')}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {tr('Bu adisyonlara kesikken ürün eklendi; mutfağa henüz gitmedi.', 'Items were added to these tickets offline; they have not reached the kitchen yet.')}
            </Typography>
            {off.kitchen.map((id) => (
              <KitchenRow key={id} ticketId={id} />
            ))}
          </Box>
        )}

        <Box component="section" aria-label={tr('Yazdırma kuyruğu', 'Print queue')}>
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            {tr('Yazdırma kuyruğu', 'Print queue')} ({off.prints.length})
          </Typography>
          {!off.prints.length ? (
            <Typography variant="body2" color="text.secondary">
              {tr('Çevrimdışı yapılıp yazdırması beklenen işlem yok.', 'Nothing done offline is waiting to print.')}
            </Typography>
          ) : (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.5 }}>
              {off.prints.map((j) => (
                <Box component="li" key={j.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1, borderRadius: '10px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" fontWeight={600}>
                      {j.kind === 'KITCHEN' ? tr('Mutfak fişi', 'Kitchen slip') : tr('Fiş ve mutfak', 'Receipt and kitchen')}: {j.label}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {timeOf(j.createdAt)}
                      {j.status === 'waiting' ? ` · ${tr('bağlantı gelince sunucuya gider', 'sent to the server when the connection is back')}` : j.status === 'none' ? ` · ${tr('yazıcı tanımlı değil ya da ayar kapalı', 'no printer is set or printing is off')}` : ''}
                      {j.error ? ` · ${j.error}` : ''}
                    </Typography>
                  </Box>
                  <Chip size="small" label={printState(j.status, tr)} color={j.status === 'failed' ? 'error' : j.status === 'printed' ? 'success' : 'default'} variant={j.status === 'waiting' ? 'outlined' : 'filled'} />
                  {j.status === 'failed' && (
                    <Button size="small" variant="outlined" onClick={() => void rt.prints.retry(j.id, rt.printDriver)} disabled={off.offline} sx={{ minHeight: 40 }}>
                      {tr('Yeniden dene', 'Try again')}
                    </Button>
                  )}
                </Box>
              ))}
            </Box>
          )}
        </Box>

        <Box component="section" aria-label={tr('Kesikken açık ve kapalı işlemler', 'Available and unavailable offline')}>
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            {tr('Kesikken açık / kapalı', 'Available / unavailable offline')}
          </Typography>
          <Box component="ul" aria-label={tr('Kesikken açık', 'Available offline')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {offlineOpen(tr).map((t) => (
              <Box component="li" key={t} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
                <CheckIcon sx={{ fontSize: 18, color: ds.good, mt: '2px' }} aria-hidden />
                <Typography variant="body2">
                  <Box component="span" sx={{ fontWeight: 700 }}>
                    {tr('Açık', 'Available')}:{' '}
                  </Box>
                  {t}
                </Typography>
              </Box>
            ))}
          </Box>
          <Box component="ul" aria-label={tr('Kesikken kapalı', 'Unavailable offline')} sx={{ listStyle: 'none', m: 0, p: 0, mt: 0.5 }}>
            {offlineClosed(tr).map((t) => (
              <Box component="li" key={t} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
                <BlockIcon sx={{ fontSize: 18, color: ds.crit, mt: '2px' }} aria-hidden />
                <Typography variant="body2">
                  <Box component="span" sx={{ fontWeight: 700 }}>
                    {tr('İnternet gerekli', 'Internet required')}:{' '}
                  </Box>
                  {t}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>

        <Divider />
        <Box component="section" aria-label={tr('Eşitleme günlüğü', 'Sync log')}>
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            {tr('Eşitleme günlüğü', 'Sync log')}
          </Typography>
          {!recent.length ? (
            <Typography variant="body2" color="text.secondary">
              {tr('Henüz kayıt yok.', 'No records yet.')}
            </Typography>
          ) : (
            <Box component="ol" reversed sx={{ m: 0, pl: 0, listStyle: 'none' }}>
              {recent.map((l, i) => (
                <Box component="li" key={`${l.at}-${i}`} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
                  <Typography variant="caption" sx={{ color: ds.ink3, fontVariantNumeric: 'tabular-nums', flex: 'none', minWidth: 40 }}>
                    {timeOf(l.at)}
                  </Typography>
                  <Typography variant="body2">{l.text}</Typography>
                </Box>
              ))}
            </Box>
          )}
        </Box>
      </Box>
    </Drawer>
  );
}

/** POS-10b: kesikte eklenen ürünleri mutfağa gönder ya da gönderme (kayda geçer). */
function KitchenRow({ ticketId }: { ticketId: string }) {
  const off = useOffline();
  const { rt } = off;
  const { t: tr } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Box sx={{ py: 0.5 }}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Typography sx={{ flex: 1 }} fontWeight={600}>
          {posPhrase(rt.ticketName(ticketId), tr)}
        </Typography>
        <Button
          variant="contained"
          disabled={busy || off.offline}
          onClick={() => {
            setBusy(true);
            setError(null);
            rt.sendKitchen(ticketId).catch((e) => setError(posPhrase(errorText(e), tr))).finally(() => setBusy(false));
          }}
          sx={{ minHeight: 44 }}
        >
          {tr('Mutfağa gönder', 'Send to kitchen')}
        </Button>
        <Button disabled={busy} onClick={() => rt.skipKitchen(ticketId)} sx={{ minHeight: 44 }}>
          {tr('Gönderme', 'Do not send')}
        </Button>
      </Stack>
      {error && (
        <Alert severity="error" sx={{ mt: 0.5 }}>
          {error}
        </Alert>
      )}
    </Box>
  );
}
