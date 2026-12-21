/**
 * Satın alma ayarları (işletme başına, yalnız işletmenin tamamında stok
 * yönetimi izni olan): onay sınırı, öneri gün sayıları ve fiyat toleransı.
 */
import { Alert, Box, Button, Card, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import type { PurchaseSettings, PurchasingMeta } from '../../../lib/purchasing';
import { kurusOf, MoneyField, tlInput } from '../stock/common';
import { SectionBar, usePurchaseMutation } from './parts';
import type { PurchasingCtx } from './PurchasingPage';

function SettingsForm({ business }: { business: PurchasingMeta['businesses'][number] }) {
  const s = business.settings;
  const [limit, setLimit] = useState(tlInput(s.approvalLimit));
  const [cover, setCover] = useState(String(s.coverDays));
  const [history, setHistory] = useState(String(s.historyDays));
  const [tolerance, setTolerance] = useState(String(s.priceTolerance / 10).replace('.', ','));
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = usePurchaseMutation((api, body: unknown) => api.put<PurchaseSettings>('/purchasing/settings', body));

  const submit = () => {
    setFormError(null);
    setSaved(false);
    const approvalLimit = limit.trim() ? kurusOf(limit) : null;
    if (limit.trim() && approvalLimit === null) return setFormError('Onay sınırı geçersiz.');
    const coverDays = Number(cover);
    if (!Number.isInteger(coverDays) || coverDays < 1 || coverDays > 90) return setFormError('Öneri gün sayısı 1 ile 90 arasında olmalı.');
    const historyDays = Number(history);
    if (!Number.isInteger(historyDays) || historyDays < 7 || historyDays > 180) return setFormError('Tüketim geçmişi 7 ile 180 gün arasında olmalı.');
    const pct = Number(tolerance.replace(',', '.'));
    if (!Number.isFinite(pct) || pct < 0 || pct > 50) return setFormError('Fiyat toleransı %0 ile %50 arasında olmalı.');
    save.mutate({ businessId: business.id, approvalLimit, coverDays, historyDays, priceTolerance: Math.round(pct * 10) }, { onSuccess: () => setSaved(true) });
  };

  return (
    <Card variant="outlined" sx={{ p: 2 }} component="section" aria-label={`${business.name} satın alma ayarları`}>
      <Stack spacing={2}>
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <MoneyField label="Onay sınırı (KDV hariç)" value={limit} onChange={setLimit} placeholder="Sınır yok" helperText="Bu tutarın üstündeki siparişi açan kişi onaylayamaz; ikinci bir yetkili onaylar. Boş: sınır yok." />
          <TextField size="small" label="Fiyat toleransı (%)" value={tolerance} onChange={(e) => setTolerance(e.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} helperText="Faturadaki fiyat sipariş fiyatından bu orandan çok saparsa fiyat farkı sayılır." />
          <TextField size="small" type="number" label="Öneri: kaç günlük ihtiyaç" value={cover} onChange={(e) => setCover(e.target.value)} slotProps={{ htmlInput: { min: 1, max: 90 } }} helperText="Teslim takvimi olmayan tedarikçide bir sonraki teslime kadar geçecek gün." />
          <TextField size="small" type="number" label="Öneri: tüketim geçmişi (gün)" value={history} onChange={(e) => setHistory(e.target.value)} slotProps={{ htmlInput: { min: 7, max: 180 } }} helperText="Günlük ortalama tüketim bu kadar günden hesaplanır." />
        </Box>
        {formError && <Alert severity="warning">{formError}</Alert>}
        {saved && <Alert severity="success">Ayarlar kaydedildi.</Alert>}
        <ErrorAlert error={save.error} />
        <Box>
          <Button variant="contained" onClick={submit} disabled={save.isPending}>
            Ayarları kaydet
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
  if (!manageable.length) return <Alert severity="info">Ayarlar işletmenin tamamını kapsayan stok yönetimi izni ister.</Alert>;
  return (
    <Box>
      <SectionBar title="Ayarlar" />
      {manageable.length > 1 && (
        <TextField select size="small" label="İşletme" value={picked} onChange={(e) => setPicked(e.target.value)} sx={{ minWidth: 200, mb: 2 }}>
          {manageable.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
      )}
      {business && <SettingsForm key={business.id} business={business} />}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        Tedarikçi teslim günleri ve en az sipariş tutarı Tedarikçiler sekmesindeki teslim takviminden düzenlenir.
      </Typography>
    </Box>
  );
}
