/**
 * Vardiya haftasının üstünde personel maliyeti hedefi: plan hedefin üstündeyse
 * ne kadar ve hangi günler, hedef yoksa yazma düğmesi. Yalnız ücretleri ve
 * ciroyu birlikte gören kişiye görünür; planı değiştirmez.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import type { ShiftWeekSummary } from '../../api/types';
import { ErrorAlert } from '../../components/common';
import { t } from '../../i18n';
import { dayKey, fmtLongDay, fmtMoney, fmtNumber, fmtPct } from '../../lib/format';
import { laborTargetWeek } from '../../lib/laborTarget';
import { useAccountMutation } from '../../lib/queries';

const touch = { minHeight: 44 };
const SHOWN_DAYS = 3;

function TargetDialog({ summary, onClose }: { summary: ShiftWeekSummary; onClose(): void }) {
  const current = summary.laborTargetPct ?? null;
  const [value, setValue] = useState(current === null ? '' : String(current));
  const [invalid, setInvalid] = useState(false);
  const save = useAccountMutation((api, targetPct: number | null) => api.put('/shifts/labor-target', { branchId: summary.branchId, targetPct }), ['shifts']);
  const submit = () => {
    const n = Number(value.trim());
    if (!/^\d{1,2}$/.test(value.trim()) || n < 1) return setInvalid(true);
    if (n === current) return onClose();
    save.mutate(n, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Personel maliyeti hedefi')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">{t('Planlanan personel maliyeti, beklenen cironun en çok yüzde kaçı olsun? Hedef bu şubenin bütün haftaları için geçerlidir.')}</Typography>
        <TextField
          autoFocus
          fullWidth
          sx={{ mt: 2 }}
          label={t('En çok')}
          value={value}
          onChange={(e) => { setValue(e.target.value); setInvalid(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
          disabled={save.isPending}
          error={invalid}
          helperText={invalid ? t('1 ile 99 arasında tam sayı yazın.') : summary.totals.ratio === null ? undefined : t('Bu haftanın planı şu an {oran}.', { oran: fmtPct(summary.totals.ratio) })}
          slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 }, input: { endAdornment: <InputAdornment position="end">%</InputAdornment> } }}
        />
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        {current !== null && <Button color="error" onClick={() => save.mutate(null, { onSuccess: onClose })} disabled={save.isPending} sx={{ ...touch, mr: 'auto' }}>{t('Hedefi kaldır')}</Button>}
        <Button onClick={onClose} disabled={save.isPending} sx={touch}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending} sx={touch}>{t('Kaydet')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function LaborTarget({ summary }: { summary: ShiftWeekSummary }) {
  const [editing, setEditing] = useState(false);
  // Eski sunucu alanı hiç göndermez: kaydedilemeyecek hedef sorulmaz.
  if (!summary.costVisible || !summary.salesVisible || summary.laborTargetPct === undefined) return null;
  const w = laborTargetWeek(summary, dayKey(new Date()));
  const money = (k: number) => fmtMoney(k, summary.currency);
  const edit = (
    <Button color="inherit" size="small" onClick={() => setEditing(true)} sx={{ ...touch, ml: -1 }}>{summary.laborTargetPct === null ? t('Maliyet hedefi yaz') : t('Maliyet hedefini değiştir')}</Button>
  );
  return (
    <>
      {w?.over ? (
        <Alert severity="warning" sx={{ mb: 2, '@media print': { display: 'none' } }}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{w.days < 7
              ? t('Planı ve geçmiş satışı olan {n} günde plan personel maliyeti hedefinin üstünde: hedef en çok {hedef}, plan {oran}.', { n: w.days, hedef: fmtPct(w.target), oran: fmtPct(w.ratio) })
              : t('Plan personel maliyeti hedefinin üstünde: hedef en çok {hedef}, plan {oran}.', { hedef: fmtPct(w.target), oran: fmtPct(w.ratio) })}</Typography>
          <Typography variant="body2">
            {t('Beklenen ciroya göre en çok {izin} olmalı, plan {maliyet}.', { izin: money(w.allowed), maliyet: money(w.cost) })}{' '}
            {w.overHours !== null && t('Hedefe inmek için yaklaşık {n} saat azaltın.', { n: fmtNumber(w.overHours) })}
          </Typography>
          {w.overDays.length > 0 && (
            <Typography variant="body2">{t('En çok taşan günler: {gunler}.', { gunler: w.overDays.slice(0, SHOWN_DAYS).map((d) => `${fmtLongDay(`${d.date}T12:00:00`)} ${fmtPct(d.ratio)}`).join(', ') })}</Typography>
          )}
          {edit}
        </Alert>
      ) : (
        <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" sx={{ columnGap: 1, mb: 2, '@media print': { display: 'none' } }}>
          <Typography variant="body2" color="text.secondary">
            {w && summary.missingRates.length > 0
              ? t('{n} kişinin ücreti girilmemiş; plan {oran} görünüyor ama gerçek maliyet daha yüksek. Hedef en çok {hedef}.', { n: summary.missingRates.length, oran: fmtPct(w.ratio), hedef: fmtPct(w.target) })
              : w
              ? t('Plan personel maliyeti hedefinin içinde: hedef en çok {hedef}, plan {oran}.', { hedef: fmtPct(w.target), oran: fmtPct(w.ratio) })
              : summary.laborTargetPct && summary.missingRates.length > 0 && summary.days.every((d) => !d.plannedCost)
                ? t('Planlanan kimsenin ücreti girilmediği için bu hafta hedefle kıyaslanamıyor. Hedef en çok {hedef}.', { hedef: fmtPct(summary.laborTargetPct) })
              : summary.laborTargetPct
                ? t('Personel maliyeti hedefi en çok {hedef}. Plan ya da geçmiş satış olmadığı için bu hafta kıyaslanamıyor.', { hedef: fmtPct(summary.laborTargetPct) })
                : t('Personel maliyetinin cironun en çok yüzde kaçı olacağını yazın, aşan haftayı burada görün.')}
          </Typography>
          {edit}
        </Stack>
      )}
      {editing && <TargetDialog summary={summary} onClose={() => setEditing(false)} />}
    </>
  );
}
