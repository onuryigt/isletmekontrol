/**
 * Günlük anket sonuçları (üstünlük turu, u-personel): tarih başına yanıt
 * sayısı ve "evet" yüzdesi, vardiyası olup doldurmayan sayısı; en çok "hayır"
 * alan sorular; kişi başına dönem yüzdesi ve son yanıtlar.
 */
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading, useSteadyClose } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import type { Form, InspectionBranch } from '../../../lib/inspections';
import { useAccountQuery } from '../../../lib/queries';
import { currentLocale, t as translate } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import { SurveyIssues } from './SurveyIssues';

export interface SurveySummary {
  form: { id: string; name: string };
  from: string;
  to: string;
  /** `weightedYesPct`: soru ağırlığıyla evet yüzdesi (kapatma turu, P19); `yesPct` düz. */
  totals: { responses: number; yesPct: number | null; weightedYesPct?: number | null };
  days: { day: string; responses: number; yesPct: number | null; weightedYesPct?: number | null; noCount: number; shiftPeople: number; missing: number }[];
  questions: { questionId: string; text: string; weight?: number; yes: number; no: number; yesPct: number | null; reasonCount?: number }[];
  people: { membershipId: string; personName: string; responses: number; yesPct: number | null; weightedYesPct?: number | null }[];
  responses: { day: string; personName: string; branchName: string; yesCount: number; total: number; no: string[]; createdAt: string; reasons?: { questionId: string; text: string; yes: boolean; reason: string }[] }[];
}

const pctText = (v: number | null) => (v == null ? '–' : `%${fmtNumber(v)}`);
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(currentLocale(), { day: '2-digit', month: '2-digit', weekday: 'short' });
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
  const explains = !!s?.questions.some((x) => x.reasonCount !== undefined);
  // Gerekçe "Evet"e de yazılabilir; o yanıtlar da burada görünür.
  const noted = (s?.responses ?? []).filter((r) => r.no.length || r.reasons?.length);
  const steady = useSteadyClose(true, onClose);
  return (
    <Dialog open onClose={steady} fullWidth maxWidth="md" aria-labelledby="survey-summary-title">
      <DialogTitle id="survey-summary-title">{translate('Anket sonuçları: {form}', { form: form.name })}</DialogTitle>
      <DialogContent>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ my: 1 }}>
          <TextField size="small" type="date" label={translate('Başlangıç')} value={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} slotProps={{ inputLabel: { shrink: true } }} />
          <TextField size="small" type="date" label={translate('Bitiş')} value={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} slotProps={{ inputLabel: { shrink: true } }} />
          {branches.length > 1 && (
            <TextField size="small" select label={translate('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 180 }}>
              <MenuItem value="">{translate('Tüm şubeler')}</MenuItem>
              {branches.map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.businessName} {b.name}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>
        <SurveyIssues formId={form.id} branchId={branchId} />
        <ErrorAlert error={q.error} />
        {q.isPending ? (
          <Loading />
        ) : !s ? null : s.totals.responses === 0 ? (
          <EmptyState title={translate('Bu dönemde yanıt yok')} text={translate('Personel anketi telefonundaki ana ekrandan, vardiya başında doldurur.')} />
        ) : (
          <Stack spacing={2}>
            <Alert severity="info">
              {translate('{n} yanıt · ağırlıklı evet {w} · düz evet {d}', { n: s.totals.responses, w: pctText(s.totals.weightedYesPct ?? null), d: pctText(s.totals.yesPct) })}
              <Typography variant="caption" component="div" color="text.secondary">
                {translate('Ağırlıklı yüzde soru bankasındaki ağırlığı kullanır: ağırlığı yüksek sorunun "Evet"i daha çok sayılır. Düz yüzdede her soru eşittir.')}
              </Typography>
            </Alert>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Tarih başına')}
              </Typography>
              <ResponsiveTable
                label={translate('Tarih başına anket özeti')}
                rows={days}
                rowKey={(d) => d.day}
                card={(d) => ({
                  title: dayText(d.day),
                  amount: pctText(d.weightedYesPct ?? null),
                  amountLabel: translate('Ağırlıklı evet'),
                  tone: d.missing ? 'warning' : undefined,
                  fields: [
                    { label: translate('Düz evet'), value: pctText(d.yesPct) },
                    { label: translate('Yanıt'), value: d.responses },
                    { label: translate('"Hayır"'), value: d.noCount },
                    { label: translate('Vardiyası olup doldurmayan'), value: d.missing },
                  ],
                })}
              >
                <Table size="small" aria-label={translate('Tarih başına anket özeti')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Tarih')}</TableCell>
                      <TableCell align="right">{translate('Yanıt')}</TableCell>
                      <TableCell align="right">{translate('Ağırlıklı evet')}</TableCell>
                      <TableCell align="right">{translate('Düz evet')}</TableCell>
                      <TableCell align="right">{translate('"Hayır"')}</TableCell>
                      <TableCell align="right">{translate('Vardiyası olup doldurmayan')}</TableCell>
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
                {translate('Sorular (en çok "hayır" alan önce)')}
              </Typography>
              <ResponsiveTable
                label={translate('Soru başına anket özeti')}
                rows={s.questions}
                rowKey={(x) => x.questionId}
                card={(x) => ({
                  title: x.text,
                  amount: pctText(x.yesPct),
                  amountLabel: translate('Evet'),
                  fields: [
                    { label: translate('Ağırlık'), value: x.weight ?? 1 },
                    { label: translate('"Hayır"'), value: x.no },
                    ...(explains ? [{ label: translate('Gerekçe'), value: x.reasonCount ?? 0 }] : []),
                  ],
                })}
              >
                <Table size="small" aria-label={translate('Soru başına anket özeti')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{translate('Soru')}</TableCell>
                      <TableCell align="right">{translate('Ağırlık')}</TableCell>
                      <TableCell align="right">{translate('Evet')}</TableCell>
                      <TableCell align="right">{translate('"Hayır"')}</TableCell>
                      {explains && <TableCell align="right">{translate('Gerekçe')}</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {s.questions.map((x) => (
                      <TableRow key={x.questionId}>
                        <TableCell>{x.text}</TableCell>
                        <TableCell align="right">{x.weight ?? 1}</TableCell>
                        <TableCell align="right">{pctText(x.yesPct)}</TableCell>
                        <TableCell align="right">{x.no}</TableCell>
                        {explains && <TableCell align="right">{x.reasonCount ?? 0}</TableCell>}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </ResponsiveTable>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {translate('Kişiler')}
              </Typography>
              <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                {s.people.map((p) => (
                  <Chip
                    key={p.membershipId}
                    variant="outlined"
                    label={translate('{ad}: {n} gün, ağırlıklı evet {w}, düz evet {d}', { ad: p.personName, n: p.responses, w: pctText(p.weightedYesPct ?? null), d: pctText(p.yesPct) })}
                  />
                ))}
              </Stack>
            </Box>
            <Box>
              <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                {explains ? translate('"Hayır" ya da gerekçe içeren son yanıtlar') : translate('"Hayır" içeren son yanıtlar')}
              </Typography>
              {noted.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {translate('Bütün yanıtlar "Evet".')}
                </Typography>
              ) : (
                <Stack spacing={0.5}>
                  {noted.slice(0, 30).map((r, i) => (
                    <Box key={`${r.day}-${r.personName}-${i}`}>
                      <Typography variant="body2">
                        {dayText(r.day)} · {r.personName}
                        {r.branchName ? ` (${r.branchName})` : ''}: {r.no.length ? r.no.join(', ') : translate('Bütün yanıtlar "Evet".')}
                      </Typography>
                      {!!r.reasons?.length && (
                        <Box component="ul" sx={{ m: 0, pl: 2.5, color: 'text.secondary', typography: 'body2', overflowWrap: 'anywhere' }}>
                          {r.reasons.map((x) => (
                            <li key={x.questionId}>
                              {x.text} ({x.yes ? translate('Evet') : translate('Hayır')}): {x.reason}
                            </li>
                          ))}
                        </Box>
                      )}
                    </Box>
                  ))}
                </Stack>
              )}
            </Box>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}
