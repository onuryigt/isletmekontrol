/**
 * Muhasebeye gitmeyen adisyonlar: gün süzgeci, nedene göre gruplar, biri ya da
 * seçilenler için yeniden gönderme. Kayıt yoksa bölüm hiç çıkmaz.
 */
import { Alert, Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useRef, useState } from 'react';

import { ErrorAlert } from '../../../../components/common';
import { t } from '../../../../i18n';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../../lib/format';
import { useRead, useSave } from '../KitchenPanel';

export type FailedRow = { id: string; ticketId: string; seq: number; kind: string; ticketNumber: number; amount: number; error: string | null; attempts: number; at: string; day: string; triedAt: string };
export type Failed = { days: { day: string; count: number; amount: number }[]; rows: FailedRow[]; count: number; limit: number };

/** Aynı nedenle kalanlar bir arada; en çok kaydı olan neden önce. */
export function byReason(rows: FailedRow[]): { reason: string; rows: FailedRow[] }[] {
  const groups = new Map<string, FailedRow[]>();
  for (const r of rows) groups.set(r.error ?? t('Nedeni bilinmiyor'), [...(groups.get(r.error ?? t('Nedeni bilinmiyor')) ?? []), r]);
  return [...groups].map(([reason, list]) => ({ reason, rows: list })).sort((a, b) => b.rows.length - a.rows.length);
}

const SEND_LIMIT = 100;

export function FailedTransfers({ base }: { base: string }) {
  const [day, setDay] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [result, setResult] = useState<{ sent: number; failed: number } | null>(null);
  const q = useRead<Failed>(`${base}/failed${day ? `?day=${day}` : ''}`);
  const save = useSave();
  // Gün değişirken bölüm kaybolup geri gelmesin: yeni liste gelene kadar önceki durur.
  const seen = useRef(q.data);
  if (q.data) seen.current = q.data;
  const d = q.data ?? seen.current;
  const rows = d?.rows ?? [];
  const chosen = rows.filter((r) => picked.includes(r.id)).slice(0, SEND_LIMIT);
  const toggle = (ids: string[], on: boolean) => setPicked((old) => (on ? [...new Set([...old, ...ids])] : old.filter((x) => !ids.includes(x))));
  const send = (list: FailedRow[]) => {
    setResult(null);
    void save
      .run((api) => api.post<{ sent: number; failed: number }>(`/pos/${base}/resend`, { items: list.map((r) => ({ ticketId: r.ticketId, seq: r.seq })) }), '')
      .then((r) => {
        // Reddedildiyse liste eskimiştir: bu arada gitmiş ya da iptal edilmiş olabilir.
        if (!r) return void q.refetch();
        setPicked([]);
        setResult(r);
      });
  };

  const outcome = (
    <>
      {save.feedback}
      {result && (
        <Alert severity={result.failed ? 'warning' : result.sent ? 'success' : 'info'} onClose={() => setResult(null)}>
          {result.failed ? t('{n} adisyon gönderildi, {kalan} adisyon yine gitmedi.', { n: result.sent, kalan: result.failed }) : result.sent ? t('{n} adisyon gönderildi.', { n: result.sent }) : t('Gönderilecek adisyon kalmamış.')}
        </Alert>
      )}
    </>
  );
  if (q.isError) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  if (!d || (!d.days.length && !day)) return outcome;
  return (
    <Stack spacing={1.5} component="section" aria-label={t('Muhasebeye gitmeyenler')} aria-busy={q.isPending}>
      <Typography variant="subtitle1" component="h3">
        {t('Muhasebeye gitmeyenler')}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        {t('Nedeni düzelttikten sonra yeniden gönderin. Daha önce giden adisyon ikinci kez gitmez.')}
      </Typography>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} alignItems="center">
        <TextField
          select
          size="small"
          label={t('Gün')}
          value={day}
          onChange={(e) => {
            setDay(e.target.value);
            setPicked([]);
          }}
          sx={{ minWidth: 200 }}
          slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
        >
          <MenuItem value="">{t('Bütün günler ({n})', { n: d.days.reduce((n, x) => n + x.count, 0) })}</MenuItem>
          {day && !d.days.some((x) => x.day === day) && <MenuItem value={day}>{fmtDate(day)} (0)</MenuItem>}
          {d.days.map((x) => (
            <MenuItem key={x.day} value={x.day}>
              {fmtDate(x.day)} ({x.count})
            </MenuItem>
          ))}
        </TextField>
        <Button variant="contained" sx={{ minHeight: 44 }} disabled={save.busy || !chosen.length} onClick={() => send(chosen)}>
          {t('Seçilenleri yeniden gönder ({n})', { n: chosen.length })}
        </Button>
      </Stack>
      {outcome}
      {d.count > rows.length && (
        <Typography variant="body2" color="text.secondary">
          {day
            ? t('Bu günün {toplam} adisyonundan en yeni {n} tanesi görünüyor. Bunlar gidince ötekiler gelir.', { toplam: d.count, n: rows.length })
            : t('{toplam} adisyondan en yeni {n} tanesi görünüyor. Ötekiler için gün seçin.', { toplam: d.count, n: rows.length })}
        </Typography>
      )}
      {picked.length > SEND_LIMIT && (
        <Typography variant="body2" color="text.secondary">
          {t('Bir seferde en çok {n} adisyon gönderilir.', { n: SEND_LIMIT })}
        </Typography>
      )}
      {!rows.length && <Typography color="text.secondary">{t('Bu günde gitmeyen adisyon kalmadı.')}</Typography>}
      {byReason(rows).map((g) => {
        const ids = g.rows.map((r) => r.id);
        const on = ids.filter((x) => picked.includes(x)).length;
        return (
          <Box key={g.reason} role="group" aria-label={g.reason} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
            <FormControlLabel
              sx={{ alignItems: 'flex-start', mr: 0 }}
              control={<Checkbox checked={on === ids.length} indeterminate={on > 0 && on < ids.length} onChange={(e) => toggle(ids, e.target.checked)} />}
              label={
                <Typography fontWeight={600} sx={{ pt: 1.25 }}>
                  {g.reason} ({g.rows.length})
                </Typography>
              }
            />
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {g.rows.map((r) => {
                const name = `${t('Adisyon #{no}', { no: r.ticketNumber })}${r.seq ? ` · ${t('iade {n}', { n: r.seq })}` : ''}`;
                return (
                  <Stack key={r.id} component="li" direction="row" alignItems="center" spacing={1} sx={{ borderTop: 1, borderColor: 'divider', py: 0.5 }}>
                    <Checkbox checked={picked.includes(r.id)} onChange={(e) => toggle([r.id], e.target.checked)} slotProps={{ input: { 'aria-label': t('{ad} seç', { ad: name }) } }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" fontWeight={600}>
                        {name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" component="div">
                        {fmtDateTime(r.at)} · {t('{n}. deneme', { n: r.attempts })}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                      {fmtMoney(r.amount)}
                    </Typography>
                    <Button size="small" sx={{ minHeight: 44 }} disabled={save.busy} aria-label={t('{ad}: yeniden gönder', { ad: name })} onClick={() => send([r])}>
                      {t('Gönder')}
                    </Button>
                  </Stack>
                );
              })}
            </Box>
          </Box>
        );
      })}
    </Stack>
  );
}
