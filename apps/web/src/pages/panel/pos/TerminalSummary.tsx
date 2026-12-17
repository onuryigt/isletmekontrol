import { Box, Button, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import type { PosTerminal } from '../../../lib/pos';
import { canSell, type PosSettingsAdmin, ROLE_LABEL, SETTING_META, type TerminalProfileAdmin } from '../../../lib/posFloor';
import { POS_PATHS } from '../../../lib/posPanel';
import { effectiveOf, valueText } from './settingsLayers';

/** Şube bilgisi kalıtım katmanı değildir. Geçerli değeri ham tercihle karıştırma. */
export function TerminalSummary({ terminal: t, settings: s, profile }: {
  terminal: PosTerminal; settings: PosSettingsAdmin; profile?: TerminalProfileAdmin;
}) {
  const [open, toggle] = useState(false);
  const [query, search] = useState('');
  const [different, filter] = useState(false);
  const current = effectiveOf(s.defaults, s.settings, profile?.settings, t.settings);
  const b = t.summary;
  const state = (v: boolean) => v ? 'Açık' : 'Kapalı';
  const rows = SETTING_META.filter(m => s.keys.includes(m.key) &&
    (m.key !== 'marketplaceWatch' || canSell(profile?.role ?? t.role ?? 'CASHIER'))).map(({ key, label, group }) => {
    const base = s.effective[key];
    const raw = t.settings?.[key] ?? profile?.settings[key] ?? s.settings[key] ?? s.defaults[key];
    const source = key in (t.settings ?? {}) ? 'Terminal' : key in (profile?.settings ?? {}) ? 'Profil' : key in s.settings ? 'İşletme' : 'Varsayılan';
    return {
      key, label, group, source: raw !== current[key] && typeof raw !== 'object' ? 'Akış kuralı' : source,
      value: valueText(key, current[key]), business: valueText(key, base),
      changed: JSON.stringify(base) !== JSON.stringify(current[key]),
    };
  }).filter(r => (!different || r.changed) && [r.label, r.group, r.source, r.value].join(' ').toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')));
  return <>
    <Button aria-expanded={open} sx={{ minHeight: 44 }} onClick={() => toggle(!open)}>Şube ve terminal özeti</Button>
    {open && <Stack component="section" aria-label="Geçerli ayarlar" spacing={1} sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight={700}>{t.businessName} / {t.branchName} / {t.name}</Typography>
      {b && <Typography variant="body2">
        Şube · {b.timezone} · Gün başlangıcı {String(b.cutoff).padStart(2, '0')}:00 · QR menü {state(b.published)} · Kiosk {state(b.kiosk)}
        <br />Şube yazıcısı · {b.defaultPrinter ?? 'Seçilmedi'} · Terminal yazıcısı · {b.terminalPrinter ?? 'Şube ayarı'}
        <br />Yazdırma köprüsü · {b.printBridge ?? 'Otomatik'} · Ödemede çekmece · {state(b.paymentDrawer)}
      </Typography>}
      <Typography variant="body2">POS köprüsü · {t.bridgeTerminalName ?? 'Seçilmedi'} · {profile?.name ?? 'Profilsiz'} · {ROLE_LABEL[profile?.role ?? 'CASHIER']}</Typography>
      {s.offline && <Typography variant="body2">İşletme · Çevrimdışı satış · {s.offline.enabled
        ? s.offline.maxMinutes + ' dk · Nakit ' + state(s.offline.allowCash) + ' · Kartı sonra eşle ' + state(!!s.offline.cardLater)
        : 'Kapalı'}</Typography>}
      <TextField type="search" size="small" label="Özette ara" value={query} onChange={e => search(e.target.value)} />
      <FormControlLabel label="Yalnız işletmeden farklı değerler" control={<Switch checked={different} onChange={(_, v) => filter(v)} />} />
      <Box component="dl" sx={{ m: 0 }}>
        {rows.map(r => <Box key={r.key} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, borderTop: 1, borderColor: 'divider', py: 1 }}>
          <Typography component="dt" variant="body2">{r.label}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0 }}>
            <strong>{r.value || 'Boş'}</strong> · {r.source}
            {r.changed && <Box component="span" sx={{ display: 'block', color: 'text.secondary' }}>İşletme · {r.business || 'Boş'}</Box>}
          </Typography>
        </Box>)}
      </Box>
      {!rows.length && <Typography role="status">Eşleşen ayar yok.</Typography>}
      <Button href={POS_PATHS.settings + '?isletme=' + encodeURIComponent(t.businessId)}>Ayarlar ve profiller</Button>
    </Stack>}
  </>;
}
