import { Box, Button, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import type { PosTerminal } from '../../../lib/pos';
import { canSell, isBusinessChoiceKey, type PosSettingsAdmin, ROLE_LABEL, SETTING_META, type TerminalProfileAdmin } from '../../../lib/posFloor';
import { POS_PATHS } from '../../../lib/posPanel';
import { effectiveOf, valueText } from './settingsLayers';
import { t } from '../../../i18n';

/** Şube bilgisi kalıtım katmanı değildir. Geçerli değeri ham tercihle karıştırma. */
export function TerminalSummary({ terminal: term, settings: s, profile }: {
  terminal: PosTerminal; settings: PosSettingsAdmin; profile?: TerminalProfileAdmin;
}) {
  const [open, toggle] = useState(false);
  const [query, search] = useState('');
  const [different, filter] = useState(false);
  const current = effectiveOf(s.defaults, s.settings, profile?.settings, term.settings);
  const b = term.summary;
  const state = (v: boolean) => v ? t('Açık|anahtar') : t('Kapalı|anahtar');
  const rows = SETTING_META.filter(m => s.keys.includes(m.key) && !isBusinessChoiceKey(m.key) &&
    (m.key !== 'marketplaceWatch' || canSell(profile?.role ?? term.role ?? 'CASHIER'))).map(({ key, label, group }) => {
    const base = s.effective[key];
    const raw = term.settings?.[key] ?? profile?.settings[key] ?? s.settings[key] ?? s.defaults[key];
    const source = key in (term.settings ?? {}) ? t('Terminal') : key in (profile?.settings ?? {}) ? t('Profil') : key in s.settings ? t('İşletme') : t('Varsayılan');
    return {
      key, label: t(label), group: t(group), source: raw !== current[key] && typeof raw !== 'object' ? t('Akış kuralı') : source,
      value: valueText(key, current[key]), business: valueText(key, base),
      changed: JSON.stringify(base) !== JSON.stringify(current[key]),
    };
  }).filter(r => (!different || r.changed) && [r.label, r.group, r.source, r.value].join(' ').toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')));
  return <>
    <Button aria-expanded={open} sx={{ minHeight: 44 }} onClick={() => toggle(!open)}>{t('Şube ve terminal özeti')}</Button>
    {open && <Stack component="section" aria-label={t('Geçerli ayarlar')} spacing={1} sx={{ overflowWrap: 'anywhere' }}>
      <Typography fontWeight={700}>{term.businessName} / {term.branchName} / {term.name}</Typography>
      {b && <Typography variant="body2">
        {t('Şube · {saatDilimi} · Gün başlangıcı {saat}:00 · QR menü {qr} · Kiosk {kiosk}', { saatDilimi: b.timezone, saat: String(b.cutoff).padStart(2, '0'), qr: state(b.published), kiosk: state(b.kiosk) })}
        <br />{t('Şube yazıcısı · {sube} · Terminal yazıcısı · {terminal}', { sube: b.defaultPrinter ?? t('Seçilmedi'), terminal: b.terminalPrinter ?? t('Şube ayarı') })}
        <br />{t('Yazdırma köprüsü · {kopru} · Ödemede çekmece · {cekmece}', { kopru: b.printBridge ?? t('Otomatik'), cekmece: state(b.paymentDrawer) })}
      </Typography>}
      <Typography variant="body2">{t('POS köprüsü · {kopru}', { kopru: term.bridgeTerminalName ?? t('Seçilmedi') })} · {profile?.name ?? t('Profilsiz')} · {t(ROLE_LABEL[profile?.role ?? 'CASHIER'])}</Typography>
      {s.offline && <Typography variant="body2">{s.offline.enabled
        ? t('İşletme · Çevrimdışı satış · {dk} dk · Nakit {nakit} · Kartı sonra eşle {kart}', { dk: s.offline.maxMinutes, nakit: state(s.offline.allowCash), kart: state(!!s.offline.cardLater) })
        : t('İşletme · Çevrimdışı satış · {durum}', { durum: t('Kapalı|anahtar') })}</Typography>}
      <TextField type="search" size="small" label={t('Özette ara')} value={query} onChange={e => search(e.target.value)} />
      <FormControlLabel label={t('Yalnız işletmeden farklı değerler')} control={<Switch checked={different} onChange={(_, v) => filter(v)} />} />
      <Box component="dl" sx={{ m: 0 }}>
        {rows.map(r => <Box key={r.key} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, borderTop: 1, borderColor: 'divider', py: 1 }}>
          <Typography component="dt" variant="body2">{r.label}</Typography>
          <Typography component="dd" variant="body2" sx={{ m: 0 }}>
            <strong>{r.value || t('Boş')}</strong> · {r.source}
            {r.changed && <Box component="span" sx={{ display: 'block', color: 'text.secondary' }}>{t('İşletme · {deger}', { deger: r.business || t('Boş') })}</Box>}
          </Typography>
        </Box>)}
      </Box>
      {!rows.length && <Typography role="status">{t('Eşleşen ayar yok.')}</Typography>}
      <Button href={POS_PATHS.settings + '?isletme=' + encodeURIComponent(term.businessId)}>{t('Ayarlar ve profiller')}</Button>
    </Stack>}
  </>;
}
