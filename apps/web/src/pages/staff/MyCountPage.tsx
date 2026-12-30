/**
 * Gün sonu kör sayım, personel ekranı (33. aşama). Personel kasayı ve
 * şablondaki ürünleri sayıp girer; beklenen değeri ve farkı hiç görmez.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Divider,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { FormEvent, useEffect, useMemo, useState } from 'react';

import type { MyCounts } from '../../api/types';
import { EmptyState, ErrorAlert, Loading } from '../../components/common';
import { draftsToEntries, emptyDraft, EntryDraft } from '../../lib/counts';
import { fmtDate, timeOf } from '../../lib/format';
import { useAccountMutation, useAttendanceMe, useMyCounts } from '../../lib/queries';
import { Meter } from '../../components/ui';
import { cashOutTotal, countProgress, missingText, recentCounts } from './myCountInsights';
import { StaffShell } from './StaffShell';
import { currentLocale, t as translate } from '../../i18n';

type Branch = MyCounts['branches'][number];

export function MyCountPage() {
  const my = useMyCounts();
  const branches = (my.data?.branches ?? []).filter(b => b.templates.length > 0);
  const attendance = useAttendanceMe(branches.length > 1);
  const suggested = attendance.data?.open?.branchId ?? attendance.data?.suggestedBranchId;
  const [branchId, setBranchId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [date, setDate] = useState('');
  const [forms, setForms] = useState<Record<string, { drafts: Record<string, EntryDraft>; note: string }>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const branch: Branch | undefined = branches.length === 1 ? branches[0] : branches.find((b) => b.id === (branchId || suggested));
  const template = branch?.templates.find((t) => t.id === templateId) ?? branch?.templates[0];
  const day = date && branch?.dates.includes(date) ? date : branch?.today ?? '';
  const done = template?.counts.find((c) => c.businessDate === day);

  // Taslaklar yalnızca bu ekran açıkken, her şube, şablon ve gün için ayrı tutulur.
  const formKey = `${branch?.id}:${template?.id}:${day}`;
  const { drafts, note } = forms[formKey] ?? { drafts: {}, note: '' };
  function updateForm(patch: {drafts?: Record<string, EntryDraft>; note?: string}) {
    if (!branch || !template) return;
    // Yeni vardiya verisi gelirken devam eden sayım başka şubeye taşınmasın.
    setBranchId(branch.id);
    setTemplateId(template.id);
    setDate(day);
    setForms(all => ({...all, [formKey]: {drafts, note, ...patch}}));
  }
  useEffect(() => { setFormError(null); }, [formKey]);

  const submit = useAccountMutation((api, body: object) => api.post<{ id: string }>('/counts', body), ['counts-mine']);

  const setDraft = (itemId: string, patch: Partial<EntryDraft>) =>
    updateForm({ drafts: { ...drafts, [itemId]: { ...(drafts[itemId] ?? emptyDraft()), ...patch } } });

  const progress = useMemo(() => countProgress(template?.items ?? [], drafts), [template, drafts]);
  const filled = progress.filled;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!branch || !template || done || submit.isPending) return;
    setSent(null);
    const r = draftsToEntries(template.items, drafts);
    if (r.error) {
      setFormError(r.error);
      return;
    }
    setFormError(null);
    submit.mutate(
      { templateId: template.id, branchId: branch.id, businessDate: day, entries: r.entries, note: note.trim() || undefined },
      { onSuccess: () => {
        setSent(translate('{ad} ({gun}) kaydedildi.', { ad: template.name, gun: fmtDate(day) }));
        setForms(all => {
          const next = { ...all };
          delete next[formKey];
          return next;
        });
      } },
    );
  }

  if (my.isPending) {
    return (
      <StaffShell title={translate('Gün sonu sayım')}>
        <Loading />
      </StaffShell>
    );
  }

  return (
    <StaffShell title={translate('Gün sonu sayım')}>
      <ErrorAlert error={my.error} />
      {sent && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {sent}{' '}{translate('Sonucu yöneticiniz görür.')}
        </Alert>
      )}
      {branches.length > 1 && (
        <TextField select fullWidth sx={{ mb: 1.5 }} label={translate('Şube')} value={branch?.id ?? ''} disabled={submit.isPending}
          onChange={(e) => { setBranchId(e.target.value); setTemplateId(''); setDate(''); }}>
          {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.businessName} {b.name}</MenuItem>)}
        </TextField>
      )}
      {!branch && branches.length > 1 ? (
        <Alert severity="info">{translate('Sayım yapacağınız şubeyi seçin.')}</Alert>
      ) : !branch || !template ? (
        <EmptyState title={translate('Sayım tanımlı değil')} text={translate('Çalıştığınız şube için sayım listesi yok. Yöneticiniz tanımlayınca burada görünür.')} />
      ) : (
        <>
          <Stack spacing={1.5} sx={{ mb: 2 }}>
            {branch.templates.length > 1 && (
              <TextField select label={translate('Sayım')} value={template.id} disabled={submit.isPending} onChange={(e) => { setBranchId(branch.id); setTemplateId(e.target.value); }}>
                {branch.templates.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <ToggleButtonGroup exclusive fullWidth size="small" value={day} disabled={submit.isPending} onChange={(_, v) => { if (v) { setBranchId(branch.id); setDate(v); } }} aria-label={translate('Sayım günü')}>
              {branch.dates.map((d, i) => (
                <ToggleButton key={d} value={d}>
                  {i === 0 ? translate('Bugün') : translate('Dün')} · {fmtDate(d)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>

          {done ? (
            <Alert severity="info">
              {done.mine
                ? translate('{sayim} bu gün için sizin tarafınızdan {saat}\'de girildi. Yeniden sayılması gerekirse yöneticiniz önceki sayımı geçersiz sayar.', { sayim: template.name, saat: timeOf(done.submittedAt) })
                : translate('{sayim} bu gün için {kisi} tarafından {saat}\'de girildi. Yeniden sayılması gerekirse yöneticiniz önceki sayımı geçersiz sayar.', { sayim: template.name, kisi: done.countedByName, saat: timeOf(done.submittedAt) })}
            </Alert>
          ) : (
            <Card component="form" onSubmit={onSubmit} noValidate>
              <CardContent>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  {translate('Gördüğünüzü yazın. Olmayan için 0 girin. Beklenen sayıyı sistem tutar, size gösterilmez.')}
                </Typography>
                <Stack spacing={2} divider={<Divider flexItem />}>
                  {template.items.map((item) => {
                    const d = drafts[item.id] ?? emptyDraft();
                    if (item.kind === 'CASH') {
                      return (
                        <Box key={item.id}>
                          <TextField
                            fullWidth
                            label={translate('{name} (TL)', { name: item.name })}
                            value={d.counted}
                            onChange={(e) => setDraft(item.id, { counted: e.target.value })}
                            slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': item.name } }}
                            helperText={translate('Kasadaki nakit toplamı')}
                          />
                          {d.cashOuts.map((c, idx) => (
                            <Stack key={idx} direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
                              <TextField
                                label={translate('Tutar (TL)')}
                                value={c.amount}
                                onChange={(e) => setDraft(item.id, { cashOuts: d.cashOuts.map((x, j) => (j === idx ? { ...x, amount: e.target.value } : x)) })}
                                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                                sx={{ width: 130 }}
                              />
                              <TextField
                                fullWidth
                                label={translate('Ne için')}
                                value={c.note}
                                onChange={(e) => setDraft(item.id, { cashOuts: d.cashOuts.map((x, j) => (j === idx ? { ...x, note: e.target.value } : x)) })}
                              />
                              <IconButton aria-label={translate('Kaldır')} onClick={() => setDraft(item.id, { cashOuts: d.cashOuts.filter((_, j) => j !== idx) })}>
                                <DeleteIcon />
                              </IconButton>
                            </Stack>
                          ))}
                          <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setDraft(item.id, { cashOuts: [...d.cashOuts, { amount: '', note: '' }] })}>
                            {translate('Kasadan çıkan para ekle')}
                          </Button>
                          {cashOutTotal(d) > 0 && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                              {translate('Kasadan çıkan toplam: {tutar} TL', { tutar: cashOutTotal(d).toLocaleString(currentLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) })}
                            </Typography>
                          )}
                        </Box>
                      );
                    }
                    return (
                      <Stack key={item.id} direction="row" spacing={1}>
                        <TextField
                          fullWidth
                          label={item.unit ? `${item.name} (${item.unit})` : item.name}
                          value={d.counted}
                          onChange={(e) => setDraft(item.id, { counted: e.target.value })}
                          slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': item.name } }}
                        />
                        <TextField
                          label={translate('Bugün gelen')}
                          value={d.received}
                          onChange={(e) => setDraft(item.id, { received: e.target.value })}
                          slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': translate('{name} gelen', { name: item.name }) } }}
                          sx={{ width: 130 }}
                        />
                      </Stack>
                    );
                  })}
                </Stack>
                <TextField fullWidth label={translate('Not (isteğe bağlı)')} value={note} onChange={(e) => updateForm({note:e.target.value})} multiline minRows={2} sx={{ mt: 2 }} />
                {formError && (
                  <Alert severity="warning" sx={{ mt: 2 }}>
                    {formError}
                  </Alert>
                )}
                <Box sx={{ mt: 2 }}>
                  <Meter value={progress.filled} max={Math.max(1, progress.total)} label={translate('Sayım ilerlemesi')} height={6} />
                  <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                    {translate('{toplam} kalemden {girilen} tanesi girildi.', { toplam: progress.total, girilen: progress.filled })}{missingText(progress.missing) ? ` ${missingText(progress.missing)}.` : ''}
                  </Typography>
                </Box>
                <Box sx={{ mt: 1 }}>
                  <ErrorAlert error={submit.error} />
                </Box>
                <Button type="submit" fullWidth variant="contained" size="large" sx={{ mt: 1 }} disabled={submit.isPending}>
                  {translate('Sayımı gönder ({girilen}/{toplam})', { girilen: filled, toplam: template.items.length })}
                </Button>
              </CardContent>
            </Card>
          )}
          <RecentCounts template={template} />
        </>
      )}
    </StaffShell>
  );
}

/** Bu sayım listesinde son girilen sayımlar: gün, kim, saat. Sonuç (fark) gösterilmez. */
function RecentCounts({ template }: { template: Branch['templates'][number] }) {
  const list = recentCounts(template);
  if (list.length === 0) return null;
  return (
    <Box component="section" aria-label={translate('Son sayımlar')} sx={{ mt: 3 }}>
      <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mb: 1 }}>
        {translate('Son sayımlar')}
      </Typography>
      <Stack spacing={0.5}>
        {list.map((c) => (
          <Stack key={c.id} direction="row" justifyContent="space-between">
            <Typography variant="body2">{fmtDate(c.businessDate)}</Typography>
            <Typography variant="body2" color="text.secondary">
              {c.mine ? translate('Siz') : c.countedByName} · {timeOf(c.submittedAt)}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
