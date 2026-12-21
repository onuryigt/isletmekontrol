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
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { errorText } from '../../components/common';
import { fmtDate } from '../../lib/format';
import { useAccountMutation } from '../../lib/queries';

const WEEKDAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

export const HISTORY_OPTIONS = [
  { weeks: 4, label: 'Son 4 hafta' },
  { weeks: 8, label: 'Son 8 hafta' },
  { weeks: 13, label: 'Son 3 ay (13 hafta)' },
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
  const [name, setName] = useState('Düzenli plan');
  const [preview, setPreview] = useState<HistoryResult | null>(null);
  const [saved, setSaved] = useState<HistoryResult | null>(null);
  const analyze = useAccountMutation((api, body: object) => api.post<HistoryResult>('/shift-templates/from-history', body), []);
  const save = useAccountMutation((api, body: object) => api.post<HistoryResult>('/shift-templates/from-history', body), ['shift-templates']);

  const run = (w = weeks) => {
    setPreview(null);
    analyze.mutate({ branchId, name: name.trim() || 'Düzenli plan', weeks: w, preview: true }, { onSuccess: setPreview });
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="history-template-title">
      <DialogTitle id="history-template-title">Geçmişten şablon üret</DialogTitle>
      <DialogContent>
        {saved ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            "{saved.template?.name}" şablonu {saved.template?.shiftCount} vardiyayla kaydedildi. Vardiya planı sayfasında "Şablondan oluştur" ile bir haftaya uygulayabilirsiniz.
          </Alert>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Seçtiğiniz dönemde bir kişinin aynı gün aynı saatlerdeki vardiyası haftaların en az yarısında tekrarlanıyorsa şablona alınır. Tek seferlik vardiyalar alınmaz.
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField
                select
                label="Dönem"
                value={weeks}
                onChange={(e) => {
                  setWeeks(Number(e.target.value));
                  if (preview) run(Number(e.target.value));
                }}
                sx={{ minWidth: 200 }}
              >
                {HISTORY_OPTIONS.map((o) => (
                  <MenuItem key={o.weeks} value={o.weeks}>
                    {o.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField fullWidth label="Şablon adı" value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 60 } }} />
            </Stack>
            {(analyze.error || save.error) && <Alert severity="error">{errorText(analyze.error ?? save.error)}</Alert>}
            {preview && (
              <>
                <Typography variant="body2" role="status">
                  {fmtDate(preview.firstWeek)} – {fmtDate(preview.lastWeek)} haftaları arasındaki {preview.shiftsAnalyzed} vardiyaya bakıldı; en az {preview.threshold} haftada tekrarlanan{' '}
                  {preview.slots.length} satır bulundu.
                </Typography>
                {preview.slots.length === 0 ? (
                  <Alert severity="info">Bu dönemde düzenli tekrarlanan vardiya yok. Daha uzun bir dönem seçmeyi deneyin.</Alert>
                ) : (
                  <Table size="small" aria-label="Şablona alınacak satırlar">
                    <TableHead>
                      <TableRow>
                        <TableCell>Gün</TableCell>
                        <TableCell>Saat</TableCell>
                        <TableCell>Kişi</TableCell>
                        <TableCell align="right">Tekrar</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {preview.slots.map((s, i) => (
                        <TableRow key={i}>
                          <TableCell>{WEEKDAYS[s.weekday - 1]}</TableCell>
                          <TableCell>
                            {s.start}–{s.end}
                          </TableCell>
                          <TableCell>{s.personName ?? 'Açık'}</TableCell>
                          <TableCell align="right">
                            {s.weeksSeen}/{preview.weeks} hafta
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {saved ? (
          <Button variant="contained" onClick={onClose}>
            Tamam
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Vazgeç</Button>
            <Button onClick={() => run()} disabled={analyze.isPending}>
              {preview ? 'Yeniden analiz et' : 'Analiz et'}
            </Button>
            <Button
              variant="contained"
              disabled={!preview || preview.slots.length === 0 || !name.trim() || save.isPending}
              onClick={() => save.mutate({ branchId, name: name.trim(), weeks }, { onSuccess: setSaved })}
            >
              Şablonu kaydet
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
