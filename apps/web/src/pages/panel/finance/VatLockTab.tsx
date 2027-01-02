/**
 * KDV beyanname kilidi ve muhasebe denetim eşikleri (u-muhasebe B5, A8, A15, B13).
 *
 * Beyanname verilen dönem (aylık ya da üç aylık) kilitlenir: o tarihlere
 * fatura girilmez, onaylanmaz, onayı kaldırılmaz; dönemi kapsayan maliyet
 * kapanışı geri açılmaz. Kilit, onay bekleyen belge varken konmaz ve
 * beyannamenin dayandığı KDV toplamlarını saklar. Kaldırma gerekçe ister.
 */
import { Alert, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useEffect, useMemo, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatTile } from '../../../components/ui';
import { CONTROLS_INVALIDATE, type ControlSettings, type DueReminderSend, useControlSettings, useDueReminderSends, useVatLocks, type VatLock, vatPeriodOptions } from '../../../lib/controls';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { LEDGER_INVALIDATE } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessSelect, useLedgerBranches } from './ledgerCommon';
import { t, tx } from '../../../i18n';

const INVALIDATE = [...CONTROLS_INVALIDATE, ...LEDGER_INVALIDATE];

type ControlForm = { priceDeviationPct: string; costJumpPct: string; vatCadence: 'MONTHLY' | 'QUARTERLY'; dueReminderDays: string; dueReminderEmail: boolean; dueReminderSms: boolean };

export function ControlSettingsCard({ businessId }: { businessId: string }) {
  const q = useControlSettings(businessId);
  const [form, setForm] = useState<ControlForm | null>(null);
  useEffect(() => {
    if (q.data) setForm({ priceDeviationPct: String(q.data.priceDeviationPct), costJumpPct: String(q.data.costJumpPct), vatCadence: q.data.vatCadence, dueReminderDays: String(q.data.dueReminderDays), dueReminderEmail: !!q.data.dueReminderEmail, dueReminderSms: !!q.data.dueReminderSms });
  }, [q.data]);
  const save = useAccountMutation((api, body: object) => api.put<ControlSettings>('/finance/control-settings', { businessId, ...body }), INVALIDATE);
  const manage = !!q.data?.canManage;
  const num = (v: string, min: number, max: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) && v.trim() !== '' && n >= min && n <= max ? n : null;
  };
  const parsed = form && { priceDeviationPct: num(form.priceDeviationPct, 1, 500), costJumpPct: num(form.costJumpPct, 1, 500), vatCadence: form.vatCadence, dueReminderDays: num(form.dueReminderDays, 0, 14), dueReminderEmail: form.dueReminderEmail, dueReminderSms: form.dueReminderSms };
  const invalid = !parsed || parsed.priceDeviationPct === null || parsed.costJumpPct === null || parsed.dueReminderDays === null;
  return (
    <SectionCard title={t('Denetim eşikleri')} subtitle={q.data?.updatedByName ? t('Son değiştiren: {kisi}', { kisi: q.data.updatedByName }) + (q.data.updatedAt ? ` · ${fmtDateTime(q.data.updatedAt)}` : '') : t('Varsayılan değerler kullanılıyor')}>
      {q.isPending && <Loading rows={1} />}
      <ErrorAlert error={q.error ?? save.error} />
      {form && parsed && (
        <Stack spacing={2}>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <TextField fullWidth size="small" type="number" label={t('Fiyat sapması eşiği (%)')} error={parsed.priceDeviationPct === null} helperText={t('Alış faturası onayında son alış fiyatından bu kadar sapan kalem için onay istenir (1–500).')} value={form.priceDeviationPct} disabled={!manage} onChange={(e) => setForm({ ...form, priceDeviationPct: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <TextField fullWidth size="small" type="number" label={t('Maliyet artışı eşiği (%)')} error={parsed.costJumpPct === null} helperText={t('Birim maliyeti önceki hesaplamaya göre bu kadar artan ürün işaretlenir (1–500).')} value={form.costJumpPct} disabled={!manage} onChange={(e) => setForm({ ...form, costJumpPct: e.target.value })} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <TextField fullWidth size="small" select label={t('KDV beyanname dönemi')} value={form.vatCadence} disabled={!manage} onChange={(e) => setForm({ ...form, vatCadence: e.target.value as 'MONTHLY' | 'QUARTERLY' })}>
                <MenuItem value="MONTHLY">{t('Aylık')}</MenuItem>
                <MenuItem value="QUARTERLY">{t('Üç aylık')}</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <TextField fullWidth size="small" type="number" label={t('Vade hatırlatması (gün önce)')} error={parsed.dueReminderDays === null} helperText={t('Taksit, ödeme sözü ve alış faturası için bildirim; 0: vade günü (en çok 14).')} value={form.dueReminderDays} disabled={!manage} onChange={(e) => setForm({ ...form, dueReminderDays: e.target.value })} />
            </Grid>
          </Grid>
          <Stack spacing={0.5}>
            <Typography variant="subtitle2">{t('Borçlu cariye vade hatırlatması')}</Typography>
            <Typography variant="body2" color="text.secondary">
              {t('Açıksa, vadesi gelen alacak taksiti ve ödeme sözü için cari kartında e-posta varsa e-posta, telefon varsa SMS de gider. Aynı vade için ikinci kez gitmez; cari kartında kapatılabilir.')}
            </Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <FormControlLabel control={<Switch checked={form.dueReminderEmail} disabled={!manage} onChange={(e) => setForm({ ...form, dueReminderEmail: e.target.checked })} />} label={t('E-postayla gönder')} />
              <FormControlLabel control={<Switch checked={form.dueReminderSms} disabled={!manage} onChange={(e) => setForm({ ...form, dueReminderSms: e.target.checked })} />} label={t('SMS ile gönder')} />
            </Stack>
          </Stack>
          {manage && (
            <Button variant="contained" sx={{ alignSelf: 'flex-start' }} disabled={save.isPending || invalid} onClick={() => save.mutate(parsed)}>
              {t('Kaydet')}
            </Button>
          )}
        </Stack>
      )}
    </SectionCard>
  );
}

const SEND_STATUS: Record<DueReminderSend['status'], { label: string; color: 'default' | 'success' | 'error' }> = {
  PENDING: { label: tx('Gönderiliyor'), color: 'default' },
  SENT: { label: tx('Gönderildi'), color: 'success' },
  FAILED: { label: tx('Gönderilemedi'), color: 'error' },
};

/** k4-muhasebe B13: borçluya giden hatırlatmaların geçmişi (kime, kanal, sonuç). */
export function DueReminderSendsCard({ businessId, partyId }: { businessId: string; partyId?: string }) {
  const q = useDueReminderSends(businessId, partyId);
  const rows = q.data?.items ?? [];
  // k5-finans B13: başarısız ya da takılı gönderimi yetkili kişi yeniden dener.
  const retry = useAccountMutation((api, id: string) => api.post<DueReminderSend>(`/finance/due-reminder-sends/${id}/retry`, {}), INVALIDATE);
  return (
    <SectionCard title={t('Vade hatırlatması gönderim geçmişi')} subtitle={t('Borçlu cariye giden e-posta ve SMS hatırlatmaları')}>
      {q.isPending && <Loading rows={1} />}
      <ErrorAlert error={q.error ?? retry.error} />
      {rows.length > 0 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {t('Gönderilemeyen hatırlatma artan aralıkla en çok {n} kez kendiliğinden denenir; yarıda kalan gönderim 15 dakika sonra yeniden denenir.', { n: rows[0].maxAttempts })}
        </Typography>
      )}
      {q.data && !rows.length && (
        <Typography variant="body2" color="text.secondary">
          {t('Henüz hatırlatma gönderilmedi.')}
        </Typography>
      )}
      {rows.length > 0 && (
        <TableContainer>
          <Table size="small" aria-label={t('Vade hatırlatması gönderim geçmişi')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Tarih')}</TableCell>
                {!partyId && <TableCell>{t('Cari')}</TableCell>}
                <TableCell>{t('Vade')}</TableCell>
                <TableCell>{t('Kanal')}</TableCell>
                <TableCell>{t('Kime')}</TableCell>
                <TableCell align="right">{t('Tutar')}</TableCell>
                <TableCell>{t('Sonuç')}</TableCell>
                <TableCell>{t('Deneme|gönderim')}</TableCell>
                {q.data?.canManage && <TableCell />}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
                  {!partyId && <TableCell>{r.partyName ?? '–'}</TableCell>}
                  <TableCell>{fmtDate(r.dueDate)}</TableCell>
                  <TableCell>{r.channel === 'EMAIL' ? t('E-posta') : t('SMS')}</TableCell>
                  <TableCell>{r.recipient}</TableCell>
                  <TableCell align="right">{fmtMoney(r.amount)}</TableCell>
                  <TableCell>
                    <Chip size="small" label={t(SEND_STATUS[r.status].label)} color={SEND_STATUS[r.status].color} title={r.error ?? undefined} />
                    {r.status === 'FAILED' && r.error && (
                      <Typography variant="caption" color="text.secondary" component="div">
                        {r.error}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.attempts}/{r.maxAttempts}
                    {r.nextRetryAt && r.status === 'FAILED' && (
                      <Typography variant="caption" color="text.secondary" component="div">
                        {t('Sonraki deneme: {zaman}', { zaman: fmtDateTime(r.nextRetryAt) })}
                      </Typography>
                    )}
                  </TableCell>
                  {q.data?.canManage && (
                    <TableCell>
                      {r.canRetry && (
                        <Button size="small" disabled={retry.isPending} onClick={() => retry.mutate(r.id)} aria-label={t('{kime} için yeniden dene', { kime: r.recipient })}>
                          {t('Yeniden dene')}
                        </Button>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </SectionCard>
  );
}

function UnlockDialog({ lock, onClose }: { lock: VatLock; onClose(): void }) {
  const [reason, setReason] = useState('');
  const m = useAccountMutation((api, body: { reason: string }) => api.post(`/finance/vat-locks/${lock.id}/unlock`, body), INVALIDATE);
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t('{donem} kilidi kaldırılsın mı?', { donem: lock.label })}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="warning">{t('Kilit kalkınca bu döneme fatura girilebilir ve onaylar değişebilir. Düzeltme beyannamesi gerekebilir. İşlem denetim kaydına düşer.')}</Alert>
          <TextField size="small" label={t('Gerekçe')} required value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} inputProps={{ maxLength: 300 }} />
          <ErrorAlert error={m.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
        <Button color="error" variant="contained" disabled={reason.trim().length < 5 || m.isPending} onClick={() => m.mutate({ reason: reason.trim() }, { onSuccess: onClose })}>
          {t('Kilidi kaldır')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function VatLockTab() {
  const scope = useLedgerBranches();
  const businessId = scope.businessId;
  const settings = useControlSettings(businessId);
  const cadence = settings.data?.vatCadence ?? 'MONTHLY';
  const options = useMemo(() => vatPeriodOptions(cadence), [cadence]);
  const [period, setPeriod] = useState('');
  const selected = options.some((o) => o.value === period) ? period : (options[0]?.value ?? '');
  const q = useVatLocks(businessId, selected);
  const [note, setNote] = useState('');
  const [unlocking, setUnlocking] = useState<VatLock | null>(null);
  const lock = useAccountMutation((api, body: object) => api.post('/finance/vat-locks', { businessId, ...body }), INVALIDATE);
  const p = q.data?.preview;
  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center">
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField size="small" select label={t('Beyanname dönemi')} value={selected} onChange={(e) => setPeriod(e.target.value)} sx={{ minWidth: 200 }}>
          {options.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      {(scope.scope.isPending || q.isPending) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? q.error} />
      {p && (
        <SectionCard title={`${p.label} · ${fmtDate(p.start)} – ${fmtDate(p.end)}`} subtitle={p.locked ? t('Bu dönem kilitli') : t('Beyanname verildiyse dönemi kilitleyin')}>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Hesaplanan KDV')} value={fmtMoney(p.totals.output)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('İndirilecek KDV')} value={fmtMoney(p.totals.input)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={p.totals.output - p.totals.input >= 0 ? t('Ödenecek KDV') : t('Devreden KDV')} value={fmtMoney(Math.abs(p.totals.output - p.totals.input))} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Onaylı fatura')} value={String(p.totals.invoiceCount)} />
            </Grid>
          </Grid>
          {(!!p.totals.withheldSales || !!p.totals.withheldPurchases) && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {!!p.totals.withheldSales && <div>{t('Satışta tevkif edilen KDV {tutar}: bunu alıcılarınız beyan eder, hesaplanan KDV’den düşüldü.', { tutar: fmtMoney(p.totals.withheldSales) })}</div>}
              {!!p.totals.withheldPurchases && <div>{t('Alışta sizin tevkif ettiğiniz KDV {tutar}: ayrı bir beyannameyle siz yatırırsınız, buradaki ödenecek KDV’ye katılmadı.', { tutar: fmtMoney(p.totals.withheldPurchases) })}</div>}
            </Alert>
          )}
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
            {p.closes.map((c) => (
              <Chip key={c.month} size="small" color={c.closed ? 'success' : 'default'} label={`${c.label}: ${c.closed ? t('maliyet kapanışı yapıldı') : t('kapanış yapılmadı')}`} />
            ))}
          </Stack>
          {p.pendingInvoices > 0 && <Alert severity="warning" sx={{ mb: 2 }}>{t('Dönemde onaylanmamış {n} fatura var. Kilitten önce onaylayın ya da silin.', { n: p.pendingInvoices })}</Alert>}
          {!p.locked && q.data?.canManage && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
              <TextField size="small" label={t('Not (isteğe bağlı)')} placeholder={t('Örn. beyanname tahakkuk no')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 300 }} sx={{ flex: 1 }} />
              <Button variant="contained" disabled={lock.isPending || p.pendingInvoices > 0} onClick={() => lock.mutate({ period: selected, note: note.trim() || null }, { onSuccess: () => setNote('') })}>
                {t('Dönemi kilitle')}
              </Button>
            </Stack>
          )}
          <ErrorAlert error={lock.error} />
        </SectionCard>
      )}
      {q.data && (
        <SectionCard title={t('Kilit geçmişi')}>
          {q.data.locks.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              {t('Henüz kilitlenen beyanname dönemi yok.')}
            </Typography>
          ) : (
            <ResponsiveTable
              label={t('KDV beyanname kilitleri')}
              rows={q.data.locks}
              rowKey={(l) => l.id}
              card={(l) => ({
                label: l.label,
                title: l.label,
                subtitle: `${l.lockedByName} · ${fmtDateTime(l.lockedAt)}${l.note ? ` · ${l.note}` : ''}`,
                badge: <Chip size="small" color={l.unlockedAt ? 'default' : 'success'} label={l.unlockedAt ? t('Kaldırıldı') : t('Kilitli')} />,
                fields: [
                  { label: t('Hesaplanan KDV'), value: fmtMoney(l.outputVat) },
                  { label: t('İndirilecek KDV'), value: fmtMoney(l.inputVat) },
                  ...(l.unlockedAt ? [{ label: t('Kaldırma'), value: `${l.unlockedByName ?? ''} · ${l.unlockReason ?? ''}` }] : []),
                ],
                actions:
                  !l.unlockedAt && q.data?.canManage ? (
                    <Button size="small" color="error" onClick={() => setUnlocking(l)} aria-label={t('{label} kilidini kaldır', { label: l.label })}>
                      {t('Kilidi kaldır')}
                    </Button>
                  ) : undefined,
              })}
            >
              <TableContainer component={Card}>
                <Table size="small" aria-label={t('KDV beyanname kilitleri')}>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('Dönem')}</TableCell>
                      <TableCell align="right">{t('Hesaplanan')}</TableCell>
                      <TableCell align="right">{t('İndirilecek')}</TableCell>
                      <TableCell>{t('Kilitleyen')}</TableCell>
                      <TableCell>{t('Durum')}</TableCell>
                      <TableCell />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {q.data.locks.map((l) => (
                      <TableRow key={l.id}>
                        <TableCell>{l.label}</TableCell>
                        <TableCell align="right">{fmtMoney(l.outputVat)}</TableCell>
                        <TableCell align="right">{fmtMoney(l.inputVat)}</TableCell>
                        <TableCell>
                          {l.lockedByName} · {fmtDateTime(l.lockedAt)}
                          {l.note ? ` · ${l.note}` : ''}
                        </TableCell>
                        <TableCell>{l.unlockedAt ? t('Kaldırıldı: {kisi} · {neden}', { kisi: l.unlockedByName ?? '', neden: l.unlockReason ?? '' }) : t('Kilitli')}</TableCell>
                        <TableCell align="right">
                          {!l.unlockedAt && q.data?.canManage && (
                            <Button size="small" color="error" onClick={() => setUnlocking(l)}>
                              {t('Kilidi kaldır')}
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </ResponsiveTable>
          )}
        </SectionCard>
      )}
      {businessId && <ControlSettingsCard businessId={businessId} />}
      {businessId && <DueReminderSendsCard businessId={businessId} />}
      {unlocking && <UnlockDialog lock={unlocking} onClose={() => setUnlocking(null)} />}
    </Stack>
  );
}
