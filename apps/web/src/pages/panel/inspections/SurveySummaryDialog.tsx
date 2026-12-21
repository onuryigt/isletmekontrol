/**
 * Günlük anket sonuçları (üstünlük turu, u-personel): tarih başına yanıt
 * sayısı ve "evet" yüzdesi, vardiyası olup doldurmayan sayısı; en çok "hayır"
 * alan sorular; kişi başına dönem yüzdesi ve son yanıtlar.
 */
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { t } from '../../../i18n';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import type { Form, InspectionBranch } from '../../../lib/inspections';
import { useAccountQuery } from '../../../lib/queries';

export interface SurveySummary {
  form: { id: string; name: string };
  from: string;
  to: string;
  /** `weightedYesPct`: soru ağırlığıyla evet yüzdesi (kapatma turu, P19); `yesPct` düz. */
  totals: { responses: number; yesPct: number | null; weightedYesPct?: number | null };
  days: { day: string; responses: number; yesPct: number | null; weightedYesPct?: number | null; noCount: number; shiftPeople: number; missing: number }[];
  questions: { questionId: string; text: string; weight?: number; yes: number; no: number; yesPct: number | null }[];
  people: { membershipId: string; personName: string; responses: number; yesPct: number | null; weightedYesPct?: number | null }[];
  responses: { day: string; personName: string; branchName: string; yesCount: number; total: number; no: string[]; createdAt: string }[];
}

const pctText = (v: number | null) => (v == null ? '–' : `%${v.toLocaleString('tr-TR')}`);
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', weekday: 'short' });
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** Varsayılan dönem: son 14 gün (bugün dahil). */
export function defaultRange(now = Date.now()) {
  return { from: iso(now - 13 * 86_400_000), to: iso(now) };
}

export function surveySummaryPath(p: { formId: string; from: string; to: string; branchId?: string }) {
  const q = new URLSearchParams({ formId: p.formId, from: p.from, to: p.to, ...(p.branchId ? { branchId: p.branchId } : {}) });
  return `/inspection-surveys/summary?${q.toString()}`;
}

export function SurveySummaryDialog({ form, branches, onClose }: { form: Pick<Form, 'id' | 'name'>; branches: InspectionBranch[]; onClose(): void }) {
  const [range, setRange] = useState(defaultRange);
  const [branchId, setBranchId] = useState('');
  const path = surveySummaryPath({ formId: form.id, ...range, branchId: branchId || undefined });
  const q = useAccountQuery<SurveySummary>('survey-summary', path, true, [path]);
  const s = q.data;
  const days = (s?.days ?? []).filter((d) => d.responses > 0 || d.shiftPeople > 0).reverse();
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" aria-labelledby="survey-summary-title">
      <DialogTitle id="survey-summary-title">Anket sonuçları: {form.name}</DialogTitle>
      <DialogContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ my: 1 }}>
          <TextField size="small" type="date" label="Başlangıç" value={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" type="date" label="Bitiş" value={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} slotProps={{ inputLabel: { shrink: true } }} />
          {branches.length > 1 && (
            <TextField size="small" select label="Şube" value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">Tüm şubeler</MenuItem>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
        <ErrorAlert error={q.error} />
        {q.isPending ? (
          <Loading />
        ) : !s ? null : s.totals.responses === 0 ? (
          <EmptyState title="Bu dönemde yanıt yok" text="Personel anketi telefonundaki ana ekrandan, vardiya başında doldurur." />
        ) : (
          <Stack spacing={2}>
            <Alert severity="info">
              {t('{n} yanıt · ağırlıklı evet {w} · düz evet {d}', { n: s.totals.responses, w: pctText(s.totals.weightedYesPct ?? null), d: pctText(s.totals.yesPct) })}
              <Typography variant="caption" component="div" color="text.secondary">
                {t('Ağırlıklı yüzde soru bankasındaki ağırlığı kullanır: ağırlığı yüksek sorunun "Evet"i daha çok sayılır. Düz yüzdede her soru eşittir.')}
              </Typography>
            </Alert>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Tarih başına
              </Typography>
              <ResponsiveTable
                label="Tarih başına anket özeti"
                rows={days}
                rowKey={(d) => d.day}
                card={(d) => ({
                  title: dayText(d.day),
                  amount: pctText(d.weightedYesPct ?? null),
                  amountLabel: t('Ağırlıklı evet'),
                  tone: d.missing ? 'warning' : undefined,
                  fields: [
                    { label: t('Düz evet'), value: pctText(d.yesPct) },
                    { label: 'Yanıt', value: d.responses },
                    { label: '"Hayır"', value: d.noCount },
                    { label: 'Vardiyası olup doldurmayan', value: d.missing },
                  ],
                })}
              >
                <Table size="small" aria-label="Tarih başına anket özeti">
                  <TableHead>
                    <TableRow>
                      <TableCell>Tarih</TableCell>
                      <TableCell align="right">Yanıt</TableCell>
                      <TableCell align="right">{t('Ağırlıklı evet')}</TableCell>
                      <TableCell align="right">{t('Düz evet')}</TableCell>
                      <TableCell align="right">"Hayır"</TableCell>
                      <TableCell align="right">Vardiyası olup doldurmayan</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {days.map((d) => (
                      <TableRow key={d.day}>
                        <TableCell>{dayText(d.day)}</TableCell>
                        <TableCell align="right">{d.responses}</TableCell>
                        <TableCell align="right">{pctText(d.weightedYesPct ?? null)}</TableCell>
                        <TableCell align="right">{pctText(d.yesPct)}</TableCell>
                        <TableCell align="right">{d.noCount}</TableCell>
                        <TableCell align="right">{d.missing ? <Chip size="small" color="warning" label={d.missing} /> : 0}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ResponsiveTable>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Sorular (en çok "hayır" alan önce)
              </Typography>
              <Table size="small" aria-label="Soru başına anket özeti">
                <TableHead>
                  <TableRow>
                    <TableCell>Soru</TableCell>
                    <TableCell align="right">{t('Ağırlık')}</TableCell>
                    <TableCell align="right">Evet</TableCell>
                    <TableCell align="right">"Hayır"</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {s.questions.map((x) => (
                    <TableRow key={x.questionId}>
                      <TableCell>{x.text}</TableCell>
                      <TableCell align="right">{x.weight ?? 1}</TableCell>
                      <TableCell align="right">{pctText(x.yesPct)}</TableCell>
                      <TableCell align="right">{x.no}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                Kişiler
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {s.people.map((p) => (
                  <Chip
                    key={p.membershipId}
                    variant="outlined"
                    label={t('{ad}: {n} gün, ağırlıklı evet {w}, düz evet {d}', { ad: p.personName, n: p.responses, w: pctText(p.weightedYesPct ?? null), d: pctText(p.yesPct) })}
                  />
                ))}
              </Stack>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                "Hayır" içeren son yanıtlar
              </Typography>
              {s.responses.filter((r) => r.no.length).length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Bütün yanıtlar "Evet".
                </Typography>
              ) : (
                <Stack spacing={0.5}>
                  {s.responses
                    .filter((r) => r.no.length)
                    .slice(0, 30)
                    .map((r, i) => (
                      <Typography key={`${r.day}-${r.personName}-${i}`} variant="body2">
                        {dayText(r.day)} · {r.personName}
                        {r.branchName ? ` (${r.branchName})` : ''}: {r.no.join(', ')}
                      </Typography>
                    ))}
                </Stack>
              )}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
    </Dialog>
  );
}
