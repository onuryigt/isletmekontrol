/**
 * Satın alma ayarları (işletme başına, yalnız işletmenin tamamında stok
 * yönetimi izni olan): onay sınırı, öneri gün sayıları, fiyat toleransı,
 * karne uyarı eşiği ve stok girişinde fiyat sapması eşiği.
 */
import { Alert, Box, Button, Card, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import type { PurchaseSettings, PurchasingMeta } from '../../../lib/purchasing';
import { kurusOf, MoneyField, tlInput } from '../stock/common';
import { SectionBar, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';
import { t } from '../../../i18n';

function SettingsForm({ business }: { business: PurchasingMeta['businesses'][number] }) {
  const s = business.settings;
  const [limit, setLimit] = useState(tlInput(s.approvalLimit));
  const [cover, setCover] = useState(String(s.coverDays));
  const [history, setHistory] = useState(String(s.historyDays));
  const [tolerance, setTolerance] = useState(String(s.priceTolerance / 10).replace('.', ','));
  const [scoreAlert, setScoreAlert] = useState(s.scoreAlert ? String(s.scoreAlert) : '');
  const [entryAlert, setEntryAlert] = useState(s.entryPriceAlert === undefined ? '20' : s.entryPriceAlert === null ? '' : String(s.entryPriceAlert));
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = usePurchaseMutation((api, body: unknown) => api.put<PurchaseSettings>('/purchasing/settings', body));

  const submit = () => {
    setFormError(null);
    setSaved(false);
    const approvalLimit = limit.trim() ? kurusOf(limit) : null;
    if (limit.trim() && approvalLimit === null) return setFormError(t('Onay sınırı geçersiz.'));
    const coverDays = Number(cover);
    if (!Number.isInteger(coverDays) || coverDays < 1 || coverDays > 90) return setFormError(t('Öneri gün sayısı 1 ile 90 arasında olmalı.'));
    const historyDays = Number(history);
    if (!Number.isInteger(historyDays) || historyDays < 7 || historyDays > 180) return setFormError(t('Tüketim geçmişi 7 ile 180 gün arasında olmalı.'));
    const pct = Number(tolerance.replace(',', '.'));
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) return setFormError(t('Fiyat toleransı %0 ile %50 arasında olmalı.'));
    const score = scoreAlert.trim() ? Number(scoreAlert) : null;
    if (score !== null && (!Number.isInteger(score) || score < 1 || score > 100)) return setFormError(t('Karne uyarı eşiği 1 ile 100 arasında bir puan olmalı.'));
    const entry = entryAlert.trim() ? Number(entryAlert) : null;
    if (entry !== null && (!Number.isInteger(entry) || entry < 1 || entry > 500)) return setFormError(t('Giriş fiyatı sapma eşiği %1 ile %500 arasında olmalı.'));
    save.mutate({ businessId: business.id, approvalLimit, coverDays, historyDays, priceTolerance: Math.round(pct * 10), scoreAlert: score, entryPriceAlert: entry }, { onSuccess: () => setSaved(true) });
  };

  return (
    <Card variant="outlined" sx={{ p: 2 }} component="section" aria-label={t('{name} satın alma ayarları', { name: business.name })}>
      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <MoneyField label={t('Onay sınırı (KDV hariç)')} value={limit} onChange={setLimit} placeholder={t('Sınır yok')} helperText={t('Bu tutarın üstündeki siparişi açan kişi onaylayamaz; ikinci bir yetkili onaylar. Boş: sınır yok.')} />
          <TextField size="small" label={t('Fiyat toleransı (%)')} value={tolerance} onChange={(e) => setTolerance(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} helperText={t('Faturadaki fiyat sipariş fiyatından bu orandan çok saparsa fiyat farkı sayılır.')} />
          <TextField size="small" type="number" label={t('Öneri: kaç günlük ihtiyaç')} value={cover} onChange={(e) => setCover(e.target.value)} slotProps={{ htmlInput: { min: 1, max: 90 } }} helperText={t('Teslim takvimi olmayan tedarikçide bir sonraki teslime kadar geçecek gün.')} />
          <TextField size="small" type="number" label={t('Öneri: tüketim geçmişi (gün)')} value={history} onChange={(e) => setHistory(e.target.value)} slotProps={{ htmlInput: { min: 7, max: 180 } }} helperText={t('Günlük ortalama tüketim bu kadar günden hesaplanır.')} />
          <TextField size="small" type="number" label={t('Karne uyarı eşiği (puan)')} value={scoreAlert} onChange={(e) => setScoreAlert(e.target.value)} placeholder={t('Kapalı')} slotProps={{ htmlInput: { min: 1, max: 100 } }} helperText={t('Tedarikçinin son 90 günlük puanı bu eşiğin altına inince stok yöneticilerine bildirim gider. Boş: kapalı.')} />
          <TextField size="small" type="number" label={t('Girişte fiyat sapması (%)')} value={entryAlert} onChange={(e) => setEntryAlert(e.target.value)} placeholder={t('Kapalı')} slotProps={{ htmlInput: { min: 1, max: 500 } }} helperText={t('Stok girişinde fiyat son alış fiyatından bu oranda ya da daha çok saparsa kayıttan önce onay istenir. Boş: kapalı.')} />
        </Box>
        {formError && <Alert severity="warning">{formError}</Alert>}
        {saved && <Alert severity="success">{t('Ayarlar kaydedildi.')}</Alert>}
        <ErrorAlert error={save.error} />
        <Box>
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            {t('Ayarları kaydet')}
          </Button>
        </Box>
      </Stack>
    </Card>
  );
}

export function SettingsTab({ ctx }: { ctx: PurchasingCtx }) {
  const manageable = ctx.meta.businesses.filter((b) => b.canManage);
  const [picked, setPicked] = useState(ctx.businessId && manageable.some((b) => b.id === ctx.businessId) ? ctx.businessId : (manageable[0]?.id ?? ''));
  const business = manageable.find((b) => b.id === picked);
  if (!manageable.length) return <Alert severity="info">{t('Ayarlar işletmenin tamamını kapsayan stok yönetimi izni ister.')}</Alert>;
  return (
    <Box>
      <SectionBar title={t('Ayarlar')} />
      {manageable.length > 1 && (
        <TextField select size="small" label={t('İşletme')} value={picked} onChange={(e) => setPicked(e.target.value)} sx={{ minWidth: 200, mb: 2 }}>
          {manageable.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {business && <SettingsForm key={business.id} business={business} />}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        {t('Tedarikçi teslim günleri ve en az sipariş tutarı Tedarikçiler sekmesindeki teslim takviminden düzenlenir.')}
      </Typography>
    </Box>
  );
}
