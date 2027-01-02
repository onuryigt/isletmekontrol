/**
 * Geçmişten şablon üretme: son N haftanın planını analiz eder; kişinin aynı
 * gün aynı saatlerdeki vardiyası haftaların en az yarısında tekrarlanıyorsa
 * şablona alınır. Önce sonucu gösterir, onaylanınca şablonu kaydeder.
 */
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { errorText } from '../../components/common';
import { fmtDate } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';
import { t, tx } from '../../i18n';

const WEEKDAYS = [tx('Pazartesi'), tx('Salı'), tx('Çarşamba'), tx('Perşembe'), tx('Cuma'), tx('Cumartesi'), tx('Pazar')];

export const HISTORY_OPTIONS = [
  { weeks: 4, label: tx('Son 4 hafta') },
  { weeks: 8, label: tx('Son 8 hafta') },
  { weeks: 13, label: tx('Son 3 ay (13 hafta)') },
] as const;

export interface HistoryResult {
  saved: boolean;
  firstWeek: string;
  lastWeek: string;
  weeks: number;
  threshold: number;
  shiftsAnalyzed: number;
  slots: { weekday: number; start: string; end: string; membershipId: string | null; personName: string | null; label: string | null; weeksSeen: number }[];
  template?: { id: string; name: string; shiftCount: number };
}

export function HistoryTemplateDialog({ branchId, onClose }: { branchId: string; onClose(): void }) {
  const [weeks, setWeeks] = useState<number>(4);
  const [name, setName] = useState(t('Düzenli plan'));
  const [preview, setPreview] = useState<HistoryResult | null>(null);
  const [saved, setSaved] = useState<HistoryResult | null>(null);
  const analyze = useAccountMutation((api, body: object) => api.post<HistoryResult>('/shift-templates/from-history', body), []);
  const save = useAccountMutation((api, body: object) => api.post<HistoryResult>('/shift-templates/from-history', body), ['shift-templates']);

  const run = (w = weeks) => {
    setPreview(null);
    analyze.mutate({ branchId, name: name.trim() || 'Düzenli plan', weeks: w, preview: true }, { onSuccess: setPreview });
  };

  return (
    <Dialog open onClose={analyze.isPending || save.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="history-template-title">
      <DialogTitle id="history-template-title">{t('Geçmişten şablon üret')}</DialogTitle>
      <DialogContent>
        {saved ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            {t('"{ad}" şablonu {n} vardiyayla kaydedildi. Vardiya planı sayfasında "Şablondan oluştur" ile bir haftaya uygulayabilirsiniz.', { ad: saved.template?.name ?? '', n: saved.template?.shiftCount ?? 0 })}
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              {t('Seçtiğiniz dönemde bir kişinin aynı gün aynı saatlerdeki vardiyası haftaların en az yarısında tekrarlanıyorsa şablona alınır. Tek seferlik vardiyalar alınmaz.')}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField
                select
                label={t('Dönem')}
                value={weeks}
                onChange={(e) => {
                  setWeeks(Number(e.target.value));
                  if (preview) run(Number(e.target.value));
                }}
                sx={{ minWidth: 200 }}
              >
                {HISTORY_OPTIONS.map((o) => (
                  <MenuItem key={o.weeks} value={o.weeks}>
                    {t(o.label)}
                  </MenuItem>
                ))}
              </TextField>
              <TextField fullWidth label={t('Şablon adı')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
            </Stack>
            {(analyze.error || save.error) && <Alert severity="error">{errorText(analyze.error ?? save.error)}</Alert>}
            {preview && (
              <>
                <Typography variant="body2" role="status">
                  {t('{ilk} – {son} haftaları arasındaki {vardiya} vardiyaya bakıldı; en az {esik} haftada tekrarlanan {satir} satır bulundu.', { ilk: fmtDate(preview.firstWeek), son: fmtDate(preview.lastWeek), vardiya: preview.shiftsAnalyzed, esik: preview.threshold, satir: preview.slots.length })}
                </Typography>
                {preview.slots.length === 0 ? (
                  <Alert severity="info">{t('Bu dönemde düzenli tekrarlanan vardiya yok. Daha uzun bir dönem seçmeyi deneyin.')}</Alert>
                ) : (
                  <TableContainer>
                    <Table size="small" aria-label={t('Şablona alınacak satırlar')}>
                      <TableHead>
                        <TableRow>
                          <TableCell>{t('Gün')}</TableCell>
                          <TableCell>{t('Saat')}</TableCell>
                          <TableCell>{t('Kişi')}</TableCell>
                          <TableCell align="right">{t('Tekrar|sayı')}</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {preview.slots.map((s, i) => (
                          <TableRow key={i}>
                            <TableCell>{t(WEEKDAYS[s.weekday - 1])}</TableCell>
                            <TableCell>
                              {s.start}–{s.end}
                            </TableCell>
                            <TableCell>{s.personName ?? t('Açık')}</TableCell>
                            <TableCell align="right">
                              {t('{gorulen}/{toplam} hafta', { gorulen: s.weeksSeen, toplam: preview.weeks })}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                )}
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {saved ? (
          <Button variant="contained" onClick={onClose}>
            {t('Tamam')}
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={analyze.isPending || save.isPending}>{t('Vazgeç')}</Button>
            <Button onClick={() => run()} disabled={analyze.isPending}>
              {preview ? t('Yeniden analiz et') : t('Analiz et')}
            </Button>
            <Button
              variant="contained"
              disabled={!preview || preview.slots.length === 0 || !name.trim() || save.isPending}
              onClick={() => save.mutate({ branchId, name: name.trim(), weeks }, { onSuccess: setSaved })}
            >
              {t('Şablonu kaydet')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
