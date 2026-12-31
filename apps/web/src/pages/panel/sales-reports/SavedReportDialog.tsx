/** Raporu adıyla kaydetme ve kayıtlı raporu düzenleme penceresi. */
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { type ReportShortcut, useShortcutMutations } from '../../../lib/reportShortcuts';
import type { CatalogEntry } from '../../../lib/salesReports';
import { FIXED, MAX_VIEW_PATH, periodChoices, periodLabel, periodOf, REPORT_DEFAULT, withPeriod } from '../../../lib/savedReports';
import { t } from '../../../i18n';

export function SavedReportDialog({ path, entry, saved, businessDay, chosen, onClose }: {
  /** Kaydedilecek ya da düzenlenen görünümün adresi. */
  path: string;
  entry: Pick<CatalogEntry, 'slug' | 'title' | 'filters'>;
  saved?: ReportShortcut;
  businessDay?: string | null;
  /** Tarihler hazır bir dönemden seçildiyse adı. */
  chosen?: string;
  onClose(): void;
}) {
  const { add, edit, remove } = useShortcutMutations();
  const choices = periodChoices(path, entry, businessDay);
  const [period, setPeriod] = useState(() => {
    const own = periodOf(path, businessDay, !!saved, chosen);
    return choices.length && !choices.some((c) => c.value === own) ? FIXED : own;
  });
  const [typed, setTyped] = useState<string | null>(saved?.title ?? null);
  const rolling = choices.length > 0 && period !== FIXED && period !== REPORT_DEFAULT;
  // Ad yazılmadıysa dönemle birlikte önerilir; aynı raporun iki kaydı karışmaz.
  const title = typed ?? (rolling ? `${entry.title} · ${periodLabel(period)}` : entry.title);
  const target = choices.length ? withPeriod(path, period) : path;
  const tooLong = target.length > MAX_VIEW_PATH;
  const busy = add.isPending || edit.isPending || remove.isPending;
  const save = () => {
    const body = { path: target, title: title.trim() };
    if (saved) edit.mutate({ id: saved.id, ...body }, { onSuccess: onClose });
    else add.mutate(body, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="saved-report-title">
      <form onSubmit={(e) => { e.preventDefault(); if (title.trim() && !tooLong && !busy) save(); }}>
        <DialogTitle id="saved-report-title">{saved ? t('Kayıtlı raporu düzenle') : t('Raporu kaydet')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              autoFocus
              label={t('Rapor adı')}
              value={title}
              onChange={(e) => setTyped(e.target.value)}
              onFocus={(e) => !saved && e.target.select()}
              slotProps={{ htmlInput: { maxLength: 120 } }}
              helperText={t('Süzgeçleri ve seçili sütunlarıyla kaydedilir; Satış raporlarında ve Genel bakışta görünür.')}
            />
            {choices.length > 0 && (
              <TextField
                select
                label={t('Dönem')}
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                helperText={rolling ? t('Her açılışta o günün dönemi gelir.') : period === FIXED ? t('Hep bu tarihler açılır.') : undefined}
              >
                {choices.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
              </TextField>
            )}
            {tooLong && <ErrorAlert error={new Error(t('Bu görünümde çok fazla seçim var, kaydedilemiyor. Seçili ürün ya da sütunları azaltın.'))} />}
            <ErrorAlert error={add.error ?? edit.error ?? remove.error} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ '& .MuiButton-root': { minHeight: 44 } }}>
          {saved && <Button color="error" disabled={busy} onClick={() => remove.mutate(saved.id, { onSuccess: onClose })} sx={{ marginInlineEnd: 'auto' }}>{t('Kaldır')}</Button>}
          <Button disabled={busy} onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy || tooLong || !title.trim()}>{t('Kaydet')}</Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
