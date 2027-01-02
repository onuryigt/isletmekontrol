/**
 * Vergi takvimi: dönemsel KDV, muhtasar ve prim hizmet, SGK, Ba-Bs, geçici
 * vergi gibi yükümlülüklerin vadeleri. Yıl için takvim üretilir; kayıtlar ay
 * ay listelenir, tamamlandı işaretlenir, tahmini tutar hazineye gider olarak
 * yansır. Telefon takvimine eklemek için .ics dosyası indirilir.
 */
import AddIcon from '@mui/icons-material/Add';
import EventIcon from '@mui/icons-material/Event';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Grid,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { FilterRow, StatTile, StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { financeQs, kurusOf, tlInput } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { groupByMonth, TAX_STATE_BADGE, TAX_STATE_LABEL, type TaxCalendar, type TaxEntry, type TaxKind, TREASURY_INVALIDATE, useTaxCalendar } from '../../../lib/treasury';
import { DayField, MoneyField, todayKey } from './common';
import { BusinessSelect, NUM, ReasonDialog, useLedgerBranches } from './ledgerCommon';
import { t } from '../../../i18n';

function GenerateDialog(props: { businessId: string; year: number; kinds: TaxCalendar['kinds']; onClose(): void }) {
  const choices = props.kinds.filter((k) => k.kind !== 'CUSTOM');
  const [picked, setPicked] = useState<TaxKind[]>(() => choices.filter((k) => ['KDV', 'MUHSGK', 'SGK', 'BABS'].includes(k.kind)).map((k) => k.kind));
  const [result, setResult] = useState<{ created: number; existing: number } | null>(null);
  const gen = useAccountMutation((api, body: object) => api.post<{ created: number; existing: number }>('/finance/tax-calendar/generate', body), TREASURY_INVALIDATE);
  return (
    <Dialog open onClose={gen.isPending ? undefined : props.onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('{yil} için takvim üret', { yil: props.year })}</DialogTitle>
      <DialogContent>
        {result ? (
          <Alert severity="success" role="status">
            {t('{n} kayıt eklendi', { n: result.created })}{result.existing ? t('; {n} dönem zaten takvimdeydi, yeniden eklenmedi', { n: result.existing }) : ''}.
          </Alert>
        ) : (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {t('Seçtiğiniz yükümlülüklerin bütün dönemleri yasal son günleriyle eklenir. Hafta sonu ya da resmî tatile denk gelen vade sonraki iş gününe kaydırılır. Var olan dönem ikinci kez eklenmez.')}
            </Typography>
            <FormGroup aria-label={t('Yükümlülükler')}>
              {choices.map((k) => (
                <FormControlLabel
                  key={k.kind}
                  sx={{ alignItems: 'flex-start', mb: 1 }}
                  control={<Checkbox checked={picked.includes(k.kind)} onChange={(e) => setPicked((x) => (e.target.checked ? [...x, k.kind] : x.filter((y) => y !== k.kind)))} sx={{ pt: 0.25 }} />}
                  label={
                    <Box>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {k.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {k.description}
                      </Typography>
                    </Box>
                  }
                />
              ))}
            </FormGroup>
            <ErrorAlert error={gen.error} />
          </>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={props.onClose}>
            {t('Kapat')}
          </Button>
        ) : (
          <>
            <Button onClick={props.onClose} disabled={gen.isPending}>{t('Vazgeç')}</Button>
            <Button variant="contained" disabled={picked.length === 0 || gen.isPending} onClick={() => gen.mutate({ businessId: props.businessId, year: props.year, kinds: picked }, { onSuccess: setResult })}>
              {t('Takvimi üret')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

function EntryDialog(props: { businessId: string; entry: TaxEntry | null; onClose(): void }) {
  const e = props.entry;
  const [title, setTitle] = useState(e?.title ?? '');
  const [dueDate, setDueDate] = useState(e?.dueDate ?? todayKey());
  const [amount, setAmount] = useState(e?.amount !== null && e?.amount !== undefined ? tlInput(e.amount) : '');
  const [note, setNote] = useState(e?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation(
    (api, body: object) => (e ? api.patch<TaxEntry>(`/finance/tax-calendar/${e.id}`, body) : api.post<TaxEntry>('/finance/tax-calendar', { businessId: props.businessId, ...body })),
    TREASURY_INVALIDATE,
  );
  const submit = () => {
    const kurus = amount.trim() ? kurusOf(amount) : null;
    if (!e && !title.trim()) return setError(t('Başlık yazın (ör. Emlak vergisi 1. taksit).'));
    if (!dueDate) return setError(t('Vade tarihini seçin.'));
    if (amount.trim() && kurus === null) return setError(t('Tutarı TL olarak yazın.'));
    setError(null);
    save.mutate(e ? { dueDate, amount: kurus, note: note.trim() || null } : { title: title.trim(), dueDate, amount: kurus ?? undefined }, { onSuccess: props.onClose });
  };
  return (
    <Dialog open onClose={save.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{e ? e.title : t('Özel kayıt ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {!e && <TextField size="small" label={t('Başlık')} value={title} onChange={(x) => setTitle(x.target.value)} required autoFocus slotProps={{ htmlInput: { maxLength: 120 } }} />}
          <DayField label={t('Vade')} value={dueDate} onChange={setDueDate} required />
          {e && e.originalDueDate !== e.dueDate && (
            <Typography variant="caption" color="text.secondary">
              {t('Yasal son gün {tarih}; {neden} nedeniyle kaydırıldı.', { tarih: fmtDate(e.originalDueDate), neden: e.shiftReason ?? t('tatil') })}
            </Typography>
          )}
          <MoneyField label={t('Tahmini tutar')} value={amount} onChange={setAmount} helperText={t('Hazine görünümünde vadesinde gider olarak yer alır.')} />
          {e && <TextField size="small" label={t('Not')} value={note} onChange={(x) => setNote(x.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />}
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DoneDialog(props: { entry: TaxEntry; onClose(): void }) {
  const [paid, setPaid] = useState(props.entry.amount !== null ? tlInput(props.entry.amount) : '');
  const [note, setNote] = useState('');
  const done = useAccountMutation((api, body: object) => api.post<TaxEntry>(`/finance/tax-calendar/${props.entry.id}/done`, body), TREASURY_INVALIDATE);
  const kurus = paid.trim() ? kurusOf(paid) : null;
  const bad = !!paid.trim() && kurus === null;
  return (
    <Dialog open onClose={done.isPending ? undefined : props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{t('Tamamlandı olarak işaretle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Typography variant="body2">
            {props.entry.title} · {t('vade {tarih}', { tarih: fmtDate(props.entry.dueDate) })}
          </Typography>
          <MoneyField label={t('Ödenen tutar (isteğe bağlı)')} value={paid} onChange={setPaid} error={bad} helperText={bad ? t('Tutarı TL olarak yazın.') : t('Beyanname ödemesizse boş bırakın.')} />
          <TextField size="small" label={t('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('ör. Tahakkuk fişi no')} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <ErrorAlert error={done.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose} disabled={done.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={bad || done.isPending} onClick={() => done.mutate({ paidAmount: kurus ?? undefined, note: note.trim() || undefined }, { onSuccess: props.onClose })}>
          {t('Tamamlandı')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function EntryCard(props: { e: TaxEntry; onDone(): void; onEdit(): void; onReopen(): void; onDelete(): void }) {
  const { e } = props;
  const overdue = e.state === 'OVERDUE';
  return (
    <Card
      variant="outlined"
      component="li"
      sx={{ listStyle: 'none', bgcolor: overdue ? 'error.light' : e.state === 'SOON' ? 'warning.light' : undefined }}
      aria-label={t('{title}, vade {tarih}, {durum}', { title: e.title, tarih: fmtDate(e.dueDate), durum: t(TAX_STATE_LABEL[e.state]) })}
    >
      <CardContent sx={{ py: 1.25, '&:last-child': { pb: 1.25 } }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
              {e.title}
            </Typography>
            <Typography variant="caption" color="text.secondary" component="div">
              {e.kindLabel}
              {e.periodLabel ? ` · ${e.periodLabel}` : ''} · {t('vade {tarih}', { tarih: fmtDate(e.dueDate) })}
              {e.originalDueDate !== e.dueDate ? ` (${t('yasal {tarih}', { tarih: fmtDate(e.originalDueDate) })}${e.shiftReason ? `, ${e.shiftReason}` : ''})` : ''}
            </Typography>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5 }} useFlexGap flexWrap="wrap">
              <StatusBadge status={TAX_STATE_BADGE[e.state]} label={t(TAX_STATE_LABEL[e.state])} />
              {e.status === 'OPEN' && (
                <Typography variant="caption" color={overdue ? 'error.main' : 'text.secondary'}>
                  {e.daysLeft === 0 ? t('Bugün son gün') : e.daysLeft < 0 ? t('{n} gün gecikti', { n: -e.daysLeft }) : t('{n} gün kaldı', { n: e.daysLeft })}
                </Typography>
              )}
              {e.status === 'DONE' && e.doneByName && (
                <Typography variant="caption" color="text.secondary">
                  {e.doneByName}
                  {e.doneAt ? `, ${fmtDateTime(e.doneAt)}` : ''}
                </Typography>
              )}
            </Stack>
            {e.note && (
              <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                “{e.note}”
              </Typography>
            )}
          </Box>
          <Box sx={{ textAlign: { sm: 'right' }, flexShrink: 0 }}>
            <Typography variant="body2" sx={{ ...NUM, fontWeight: 600 }}>
              {e.status === 'DONE' && e.paidAmount !== null ? t('Ödenen {tutar}', { tutar: fmtMoney(e.paidAmount) }) : e.amount !== null ? t('Tahmini {tutar}', { tutar: fmtMoney(e.amount) }) : t('Tutar yok')}
            </Typography>
            {e.canManage && (
              <Stack direction="row" spacing={0.5} justifyContent={{ sm: 'flex-end' }} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                {e.status === 'OPEN' ? (
                  <>
                    <Button size="small" variant="contained" onClick={props.onDone} aria-label={t('{title}: tamamlandı işaretle', { title: e.title })}>
                      {t('Tamamlandı')}
                    </Button>
                    <Button size="small" onClick={props.onEdit} aria-label={t('{title}: düzenle', { title: e.title })}>
                      {t('Düzenle')}
                    </Button>
                    <Button size="small" color="error" onClick={props.onDelete} aria-label={t('{title}: sil', { title: e.title })}>
                      {t('Sil')}
                    </Button>
                  </>
                ) : (
                  <Button size="small" onClick={props.onReopen} aria-label={t('{title}: yeniden aç', { title: e.title })}>
                    {t('Yeniden aç')}
                  </Button>
                )}
              </Stack>
            )}
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}

export function TaxCalendarPage() {
  const { api } = useSession();
  const scope = useLedgerBranches();
  const businessId = scope.businessId;
  const thisYear = Number(todayKey().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [hideDone, setHideDone] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [editing, setEditing] = useState<TaxEntry | 'new' | null>(null);
  const [doneOf, setDoneOf] = useState<TaxEntry | null>(null);
  const [reopening, setReopening] = useState<TaxEntry | null>(null);
  const [deleting, setDeleting] = useState<TaxEntry | null>(null);
  const [icsError, setIcsError] = useState<unknown>(null);
  const cal = useTaxCalendar(businessId, year);
  const reopen = useAccountMutation((a, v: { id: string; reason: string }) => a.post<TaxEntry>(`/finance/tax-calendar/${v.id}/reopen`, { reason: v.reason }), TREASURY_INVALIDATE);
  const remove = useAccountMutation((a, id: string) => a.delete(`/finance/tax-calendar/${id}`), TREASURY_INVALIDATE);
  const d = cal.data;
  const canManage = scope.businesses.find((b) => b.id === businessId)?.canManageDefinitions ?? false;
  const entries = (d?.entries ?? []).filter((e) => !hideDone || e.status !== 'DONE');
  const months = groupByMonth(entries);

  const downloadIcs = async () => {
    setIcsError(null);
    try {
      const file = await api.download(`/finance/tax-calendar/ics${financeQs({ businessId, year })}`, `vergi-takvimi-${year}.ics`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setIcsError(e);
    }
  };

  return (
    <>
      <PageHeader
        title={t('Vergi takvimi')}
        subtitle={t('Beyanname ve ödeme son günleri tek listede. Vadeye 3 gün ve 1 gün kala bildirim gelir; tahmini tutarlar nakit akışına yansır.')}
        action={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {d && d.entries.length > 0 && (
              <Button variant="outlined" startIcon={<EventIcon />} onClick={() => void downloadIcs()}>
                {t('Takvime ekle (.ics)')}
              </Button>
            )}
            {canManage && businessId && (
              <>
                <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
                  {t('Özel kayıt')}
                </Button>
                <Button variant="contained" onClick={() => setGenerating(true)} disabled={!d}>
                  {t('Takvim üret')}
                </Button>
              </>
            )}
          </Stack>
        }
      />
      <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Süzgeçler')}>
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField select size="small" label={t('Yıl')} value={year} onChange={(e) => setYear(Number(e.target.value))} sx={{ minWidth: 110 }}>
          {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
            <MenuItem key={y} value={y}>
              {y}
            </MenuItem>
          ))}
        </TextField>
        <FormControlLabel control={<Checkbox checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />} label={t('Tamamlananları gizle')} />
      </FilterRow>
      {(scope.scope.isPending || (cal.isPending && !!businessId)) && <Loading />}
      <ErrorAlert error={scope.scope.error ?? cal.error ?? icsError} />
      {scope.scope.data && !businessId && <EmptyState title={t('Erişebildiğiniz işletme yok')} text={t('Vergi takvimi işletme düzeyindedir; yetkili kişiden finans izni isteyin.')} />}

      {d && (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2 }} data-tour="h-vergi-ozet">
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Geciken')} value={String(d.summary.overdue)} trend={d.summary.overdue ? 'bad' : 'neutral'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Yaklaşan')} value={String(d.summary.soon)} note={t('7 gün içinde')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Açık')} value={String(d.summary.open)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Tamamlanan')} value={String(d.summary.done)} />
            </Grid>
          </Grid>
          {d.summary.overdue > 0 && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {t('{n} yükümlülüğün son günü geçti. Gecikme faizi ve ceza riskine karşı muhasebecinizle kontrol edin.', { n: d.summary.overdue })}
            </Alert>
          )}
          {d.entries.length === 0 ? (
            <EmptyState
              icon={<EventIcon />}
              title={t('{year} için takvim boş', { year })}
              text={t('“Takvim üret” ile KDV, muhtasar ve prim hizmet, SGK ve Ba-Bs gibi yükümlülüklerin bütün dönemlerini tek seferde ekleyin. Yasal son gün tatile denk gelirse kaydırılır.')}
              action={
                canManage && (
                  <Button variant="contained" onClick={() => setGenerating(true)}>
                    {t('Takvim üret')}
                  </Button>
                )
              }
            />
          ) : months.length === 0 ? (
            <EmptyState title={t('Gösterilecek kayıt yok')} text={t('Bütün kayıtlar tamamlanmış. “Tamamlananları gizle” işaretini kaldırarak görebilirsiniz.')} />
          ) : (
            <Stack spacing={2.5} data-tour="h-vergi-liste">
              {months.map((m) => (
                <Box key={m.month} component="section" aria-label={m.label}>
                  <Typography variant="subtitle1" component="h2" sx={{ fontWeight: 650, mb: 1 }}>
                    {m.label}
                  </Typography>
                  <Stack component="ul" spacing={1} sx={{ p: 0, m: 0 }}>
                    {m.items.map((e) => (
                      <EntryCard key={e.id} e={e} onDone={() => setDoneOf(e)} onEdit={() => setEditing(e)} onReopen={() => setReopening(e)} onDelete={() => setDeleting(e)} />
                    ))}
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
        </>
      )}

      {generating && d && businessId && <GenerateDialog businessId={businessId} year={year} kinds={d.kinds} onClose={() => setGenerating(false)} />}
      {editing && businessId && <EntryDialog key={editing === 'new' ? 'new' : editing.id} businessId={businessId} entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {doneOf && <DoneDialog entry={doneOf} onClose={() => setDoneOf(null)} />}
      {reopening && (
        <ReasonDialog
          open
          title={t('Kayıt yeniden açılsın mı?')}
          text={t('{title} yeniden açık olur ve hatırlatma alır.', { title: reopening.title })}
          confirmLabel={t('Yeniden aç')}
          busy={reopen.isPending}
          error={reopen.error}
          onConfirm={(reason) => reopen.mutate({ id: reopening.id, reason }, { onSuccess: () => setReopening(null) })}
          onClose={() => {
            reopen.reset();
            setReopening(null);
          }}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title={t('Kayıt silinsin mi?')}
        text={deleting ? t('{title} ({tarih}) takvimden kalkar ve hatırlatma gelmez.', { title: deleting.title, tarih: fmtDate(deleting.dueDate) }) : ''}
        confirmLabel={t('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) })}
        onClose={() => {
          remove.reset();
          setDeleting(null);
        }}
      />
    </>
  );
}
