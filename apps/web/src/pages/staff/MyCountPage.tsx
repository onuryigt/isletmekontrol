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
import { useAccountMutation, useMyCounts } from '../../lib/queries';
import { Meter } from '../../components/ui';
import { cashOutTotal, countProgress, missingText, recentCounts } from './myCountInsights';
import { StaffShell } from './StaffShell';

type Branch = MyCounts['branches'][number];

export function MyCountPage() {
  const my = useMyCounts();
  const branches = my.data?.branches ?? [];
  const [branchId, setBranchId] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [date, setDate] = useState('');
  const [drafts, setDrafts] = useState<Record<string, EntryDraft>>({});
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const branch: Branch | undefined = branches.find((b) => b.id === branchId) ?? branches[0];
  const template = branch?.templates.find((t) => t.id === templateId) ?? branch?.templates[0];
  const day = date && branch?.dates.includes(date) ? date : branch?.today ?? '';
  const done = template?.counts.find((c) => c.businessDate === day);

  // Şube ya da şablon değişince taslak sıfırlanır.
  const formKey = `${branch?.id}:${template?.id}:${day}`;
  useEffect(() => {
    setDrafts({});
    setNote('');
    setFormError(null);
  }, [formKey]);

  const submit = useAccountMutation((api, body: object) => api.post<{ id: string }>('/counts', body), ['counts-mine']);

  const setDraft = (itemId: string, patch: Partial<EntryDraft>) =>
    setDrafts((d) => ({ ...d, [itemId]: { ...(d[itemId] ?? emptyDraft()), ...patch } }));

  const progress = useMemo(() => countProgress(template?.items ?? [], drafts), [template, drafts]);
  const filled = progress.filled;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!branch || !template) return;
    setSent(null);
    const r = draftsToEntries(template.items, drafts);
    if (r.error) {
      setFormError(r.error);
      return;
    }
    setFormError(null);
    submit.mutate(
      { templateId: template.id, branchId: branch.id, businessDate: day, entries: r.entries, note: note.trim() || undefined },
      { onSuccess: () => setSent(`${template.name} (${fmtDate(day)}) kaydedildi.`) },
    );
  }

  if (my.isPending) {
    return (
      <StaffShell title="Gün sonu sayım">
        <Loading />
      </StaffShell>
    );
  }

  return (
    <StaffShell title="Gün sonu sayım">
      <ErrorAlert error={my.error} />
      {sent && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {sent} Sonucu yöneticiniz görür.
        </Alert>
      )}
      {!branch || !template ? (
        <EmptyState title="Sayım tanımlı değil" text="Çalıştığınız şube için sayım listesi yok. Yöneticiniz tanımlayınca burada görünür." />
      ) : (
        <>
          <Stack spacing={1.5} sx={{ mb: 2 }}>
            {branches.length > 1 && (
              <TextField select label="Şube" value={branch.id} onChange={(e) => setBranchId(e.target.value)}>
                {branches.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.businessName} {b.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {branch.templates.length > 1 && (
              <TextField select label="Sayım" value={template.id} onChange={(e) => setTemplateId(e.target.value)}>
                {branch.templates.map((t) => (
                  <MenuItem key={t.id} value={t.id}>
                    {t.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <ToggleButtonGroup exclusive fullWidth size="small" value={day} onChange={(_, v) => v && setDate(v)} aria-label="Sayım günü">
              {branch.dates.map((d, i) => (
                <ToggleButton key={d} value={d}>
                  {i === 0 ? 'Bugün' : 'Dün'} · {fmtDate(d)}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Stack>

          {done ? (
            <Alert severity="info">
              {template.name} bu gün için {done.mine ? 'sizin tarafınızdan' : `${done.countedByName} tarafından`} {timeOf(done.submittedAt)}'de girildi. Yeniden
              sayılması gerekirse yöneticiniz önceki sayımı geçersiz sayar.
            </Alert>
          ) : (
            <Card component="form" onSubmit={onSubmit} noValidate>
              <CardContent>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Gördüğünüzü yazın. Olmayan için 0 girin. Beklenen sayıyı sistem tutar, size gösterilmez.
                </Typography>
                <Stack spacing={2} divider={<Divider flexItem />}>
                  {template.items.map((item) => {
                    const d = drafts[item.id] ?? emptyDraft();
                    if (item.kind === 'CASH') {
                      return (
                        <Box key={item.id}>
                          <TextField
                            fullWidth
                            label={`${item.name} (TL)`}
                            value={d.counted}
                            onChange={(e) => setDraft(item.id, { counted: e.target.value })}
                            slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': item.name } }}
                            helperText="Kasadaki nakit toplamı"
                          />
                          {d.cashOuts.map((c, idx) => (
                            <Stack key={idx} direction="row" spacing={1} sx={{ mt: 1 }} alignItems="center">
                              <TextField
                                label="Tutar (TL)"
                                value={c.amount}
                                onChange={(e) => setDraft(item.id, { cashOuts: d.cashOuts.map((x, j) => (j === idx ? { ...x, amount: e.target.value } : x)) })}
                                slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                                sx={{ width: 130 }}
                              />
                              <TextField
                                fullWidth
                                label="Ne için"
                                value={c.note}
                                onChange={(e) => setDraft(item.id, { cashOuts: d.cashOuts.map((x, j) => (j === idx ? { ...x, note: e.target.value } : x)) })}
                              />
                              <IconButton aria-label="Kaldır" onClick={() => setDraft(item.id, { cashOuts: d.cashOuts.filter((_, j) => j !== idx) })}>
                                <DeleteIcon />
                              </IconButton>
                            </Stack>
                          ))}
                          <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => setDraft(item.id, { cashOuts: [...d.cashOuts, { amount: '', note: '' }] })}>
                            Kasadan çıkan para ekle
                          </Button>
                          {cashOutTotal(d) > 0 && (
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                              Kasadan çıkan toplam: {cashOutTotal(d).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL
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
                          label="Bugün gelen"
                          value={d.received}
                          onChange={(e) => setDraft(item.id, { received: e.target.value })}
                          slotProps={{ htmlInput: { inputMode: 'decimal', 'aria-label': `${item.name} gelen` } }}
                          sx={{ width: 130 }}
                        />
                      </Stack>
                    );
                  })}
                </Stack>
                <TextField fullWidth label="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} sx={{ mt: 2 }} />
                {formError && (
                  <Alert severity="warning" sx={{ mt: 2 }}>
                    {formError}
                  </Alert>
                )}
                <Box sx={{ mt: 2 }}>
                  <Meter value={progress.filled} max={Math.max(1, progress.total)} label="Sayım ilerlemesi" height={6} />
                  <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
                    {progress.total} kalemden {progress.filled} tanesi girildi.{missingText(progress.missing) ? ` ${missingText(progress.missing)}.` : ''}
                  </Typography>
                </Box>
                <Box sx={{ mt: 1 }}>
                  <ErrorAlert error={submit.error} />
                </Box>
                <Button type="submit" fullWidth variant="contained" size="large" sx={{ mt: 1 }} disabled={submit.isPending}>
                  Sayımı gönder ({filled}/{template.items.length})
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
    <Box component="section" aria-label="Son sayımlar" sx={{ mt: 3 }}>
      <Typography variant="subtitle1" component="h2" fontWeight={700} sx={{ mb: 1 }}>
        Son sayımlar
      </Typography>
      <Stack spacing={0.5}>
        {list.map((c) => (
          <Stack key={c.id} direction="row" justifyContent="space-between">
            <Typography variant="body2">{fmtDate(c.businessDate)}</Typography>
            <Typography variant="body2" color="text.secondary">
              {c.mine ? 'Siz' : c.countedByName} · {timeOf(c.submittedAt)}
            </Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}
