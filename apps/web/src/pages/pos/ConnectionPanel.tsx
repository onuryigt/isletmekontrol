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
import { useId, useMemo } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { timeOf } from '../../lib/format';
import { CONN_LABEL } from './ConnectionIndicator';
import { useOffline } from './offline/OfflineContext';
import type { OutboxEntry, OutboxState } from './offline/outbox';

const STATE_LABEL: Record<OutboxState, string> = { queued: 'Kuyrukta', sending: 'Gönderiliyor', conflict: 'Çakışma', auth: 'PIN bekliyor' };

/** Kesikken açık / kapalı işlemler (docs/pos-cevrimdisi.md §8). */
export const OFFLINE_OPEN = [
  'Ürün ekleme (seçenek, porsiyon, set menü, not), adet, kalem notu, taslak kalemi silme',
  'Hızlı satış adisyonu ve masa açma (kişi sayısı, müşteri adı): geçici numara Ç-1, Ç-2 …',
  'Adisyonu bekletme, başka açık adisyona geçme (son bilinen hal)',
  'Hesap isteme, müşteri, kişi sayısı, adisyon notu',
  'PIN ile giriş ve kilit (bu cihazda daha önce girmiş personel)',
];
export const OFFLINE_CLOSED = [
  'Ödeme ve adisyon kapama (nakit dahil; sonraki sürümde), hesap bölme, ödeme silme / düzeltme, iade, yeniden açma',
  'Bekleyen kart ödemeleri, cari hesaplar, sadakat ve personel puanıyla ödeme',
  'İkram, iptal / zayi, indirim, fiyat değiştirme, servis ücreti, adisyon iptali',
  'Masa taşıma / birleştirme, ürün taşıma, garson atama, devralma',
  'Tükendi işaretleme, masa temizleme',
  'Mutfağa gönderme, marş, yeniden basma, servis edildi, hesap fişi, çağrı numarası',
  'Kampanya / kupon, silmeyi ya da taşımayı geri alma, uzaktan onay talebi',
  'Paket servis ve platform siparişleri',
  'Eşlemeyi kaldırma',
];

export function ConnectionPanel() {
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
  const stateText = conn.testMode ? 'Çevrimdışı (deneme kipi)' : CONN_LABEL[conn.state];
  const persistent = rt.db.persistent;

  return (
    <Drawer anchor="right" open={off.panelOpen} onClose={off.closePanel} slotProps={{ paper: { sx: { width: { xs: '100%', sm: 480 }, bgcolor: ds.bg }, 'aria-labelledby': titleId } as object }}>
      <Stack direction="row" alignItems="center" sx={{ px: 2, py: 1.5, bgcolor: ds.surface, borderBottom: `1px solid ${ds.line}` }}>
        <Typography id={titleId} component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 20, flex: 1 }}>
          Bağlantı
        </Typography>
        <IconButton aria-label="Kapat" onClick={off.closePanel} sx={{ width: 48, height: 48 }}>
          <CloseIcon />
        </IconButton>
      </Stack>
      <Box sx={{ p: 2, overflow: 'auto', display: 'grid', gap: 2 }}>
        <Box component="section" aria-label="Durum" sx={{ p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
          <Typography fontWeight={700} sx={{ fontSize: 18, color: conn.state === 'online' ? ds.good : conn.state === 'weak' ? ds.warn : ds.crit }}>
            {stateText}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {conn.reason}
          </Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>
            {conn.state === 'offline' ? `Kesinti başlangıcı: ${timeOf(new Date(conn.since))}.` : `Bu durumda: ${timeOf(new Date(conn.since))} itibarıyla.`}
            {conn.state === 'offline' && conn.lastOnlineAt ? ` Son bağlantı: ${timeOf(new Date(conn.lastOnlineAt))}.` : ''}
          </Typography>
          {conn.state !== 'online' && (
            <Typography variant="body2" sx={{ mt: 0.5, color: ds.ink2 }}>
              Satış sürüyor; işlemler cihazda kuyruğa yazılıyor ve bağlantı gelince sırayla gönderiliyor. Stok ve "tükendi" bilgisi eski olabilir.
            </Typography>
          )}
          <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
            <Button variant="contained" startIcon={<SendIcon />} onClick={() => rt.syncNow()} disabled={!entries.length} sx={{ minHeight: 48 }}>
              Şimdi gönder
            </Button>
            {conflicts.length > 0 && (
              <Button variant="outlined" color="error" onClick={off.openConflicts} sx={{ minHeight: 48 }}>
                Çakışmaları aç ({conflicts.length})
              </Button>
            )}
          </Stack>
        </Box>

        {!persistent && (
          <Alert severity="warning">Bu tarayıcı cihazda kalıcı depo vermiyor: sayfa kapanırsa kuyruktaki işlemler kaybolur. Bağlantı gelene kadar bu sekmeyi kapatmayın.</Alert>
        )}

        {off.canTest && (
          <Box component="section" aria-label="Çevrimdışı deneme" sx={{ p: 1.5, borderRadius: '12px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
            <FormControlLabel
              control={<Switch checked={conn.testMode} onChange={(e) => rt.setTestMode(e.target.checked)} />}
              label={<Typography fontWeight={600}>Çevrimdışını dene</Typography>}
              sx={{ minHeight: 48, m: 0 }}
            />
            <Typography variant="body2" color="text.secondary">
              İstekler yapay olarak kesilir; ekran gerçek bir kesintideki gibi çalışır. Bitirince kuyruk gönderilir ve rapor sunucuya yazılır.
            </Typography>
          </Box>
        )}

        {auth.length > 0 && (
          <Box component="section" aria-label="PIN bekleyenler">
            <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
              PIN bekleyen işlemler
            </Typography>
            {auth.map((a) => (
              <Stack key={a.membershipId} direction="row" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                <Typography sx={{ flex: 1 }}>
                  {a.staffName}: {a.count} işlem
                </Typography>
                <Button variant="outlined" onClick={() => off.askAuth(a.membershipId)} sx={{ minHeight: 44 }}>
                  PIN gir
                </Button>
              </Stack>
            ))}
          </Box>
        )}

        <Box component="section" aria-label="Kuyruk">
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            Kuyruk ({entries.length})
          </Typography>
          {!entries.length ? (
            <Typography variant="body2" color="text.secondary">
              Kuyrukta bekleyen işlem yok.
            </Typography>
          ) : (
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
              {groups.map(([ticketId, list]) => (
                <Box component="li" key={ticketId} sx={{ p: 1.25, borderRadius: '10px', bgcolor: ds.surface, border: `1px solid ${ds.line}` }}>
                  <Typography fontWeight={700}>{rt.ticketName(ticketId)}</Typography>
                  <Box component="ul" aria-label={`${rt.ticketName(ticketId)} kuyruğu`} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                    {list.map((e) => (
                      <Box component="li" key={e.seq} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, borderTop: `1px solid ${ds.line}` }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography variant="body2" fontWeight={600}>
                            {rt.describe(e)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {e.staffName} · {timeOf(e.createdAt)}
                            {e.attempts ? ` · ${e.attempts}. deneme` : ''}
                            {e.state === 'conflict' && e.conflict ? ` · ${e.conflict.message}` : ''}
                          </Typography>
                        </Box>
                        <Chip size="small" label={STATE_LABEL[e.state]} color={e.state === 'conflict' ? 'error' : e.state === 'auth' ? 'warning' : 'default'} variant={e.state === 'queued' ? 'outlined' : 'filled'} />
                      </Box>
                    ))}
                  </Box>
                </Box>
              ))}
            </Box>
          )}
        </Box>

        <Box component="section" aria-label="Kesikken açık ve kapalı işlemler">
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            Kesikken açık / kapalı
          </Typography>
          <Box component="ul" aria-label="Kesikken açık" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {OFFLINE_OPEN.map((t) => (
              <Box component="li" key={t} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
                <CheckIcon sx={{ fontSize: 18, color: ds.good, mt: '2px' }} aria-hidden />
                <Typography variant="body2">
                  <Box component="span" sx={{ fontWeight: 700 }}>
                    Açık:{' '}
                  </Box>
                  {t}
                </Typography>
              </Box>
            ))}
          </Box>
          <Box component="ul" aria-label="Kesikken kapalı" sx={{ listStyle: 'none', m: 0, p: 0, mt: 0.5 }}>
            {OFFLINE_CLOSED.map((t) => (
              <Box component="li" key={t} sx={{ display: 'flex', gap: 1, py: 0.25 }}>
                <BlockIcon sx={{ fontSize: 18, color: ds.crit, mt: '2px' }} aria-hidden />
                <Typography variant="body2">
                  <Box component="span" sx={{ fontWeight: 700 }}>
                    İnternet gerekli:{' '}
                  </Box>
                  {t}
                </Typography>
              </Box>
            ))}
          </Box>
        </Box>

        <Divider />
        <Box component="section" aria-label="Eşitleme günlüğü">
          <Typography component="h3" fontWeight={700} sx={{ mb: 1 }}>
            Eşitleme günlüğü
          </Typography>
          {!recent.length ? (
            <Typography variant="body2" color="text.secondary">
              Henüz kayıt yok.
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
