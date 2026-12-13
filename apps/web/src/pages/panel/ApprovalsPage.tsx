import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  Link,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { ApprovalBulkResult, ApprovalItem, ApprovalTab } from '../../api/phase41';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatTile, StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtDay, timeOf } from '../../lib/format';
import { APPROVAL_KEYS, APPROVAL_TAB_SLUG, approvalTabOf, minutesLabel, useApprovals, useApprovalSummary } from '../../lib/phase41';
import { useAccountMutation } from '../../lib/queries';

type Decision = 'APPROVED' | 'REJECTED';

/** Reddederken (ve süreyi değiştirirken) not zorunlu olan türler. */
const NOTE_ON_REJECT: ApprovalTab[] = ['overtime', 'corrections'];
/** Onaylanan sürenin düzeltilebildiği türler. */
const ADJUSTABLE: ApprovalTab[] = ['overtime', 'operational'];

/** İsteğin zamanı: saat aralığı ya da gün aralığı. */
export function approvalWhen(i: Pick<ApprovalItem, 'startsAt' | 'endsAt' | 'date' | 'endDate'>): string {
  if (i.startsAt) return `${fmtDay(i.startsAt)} ${timeOf(i.startsAt)}${i.endsAt ? `–${timeOf(i.endsAt)}` : ''}`;
  if (i.date) return i.endDate && i.endDate !== i.date ? `${fmtDate(i.date)} – ${fmtDate(i.endDate)}` : fmtDate(i.date);
  return '';
}

/** Ne kadardır bekliyor / ne kadar süre kaldı. */
export function spanText(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} dk`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} sa${min % 60 ? ` ${min % 60} dk` : ''}`;
  return `${Math.floor(min / 1440)} gün`;
}

const key = (i: Pick<ApprovalItem, 'tab' | 'id'>) => `${i.tab}:${i.id}`;

export function ApprovalsPage() {
  const [params, setParams] = useSearchParams();
  const tab = approvalTabOf(params.get('sekme'));
  const search = params.get('ara') ?? '';
  const summary = useApprovalSummary();
  const list = useApprovals(tab ?? undefined, !summary.data || !tab || !!summary.data.tabs.find((t) => t.key === tab)?.available);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deciding, setDeciding] = useState<{ item: ApprovalItem; decision: Decision } | null>(null);
  const [bulk, setBulk] = useState<Decision | null>(null);
  const [now] = useState(() => Date.now());

  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
    setSelected(new Set());
  };

  const tabs = (summary.data?.tabs ?? []).filter((t) => t.available);
  const info = tab ? tabs.find((t) => t.key === tab) : null;
  const items = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr');
    const all = list.data?.items ?? [];
    return q ? all.filter((i) => `${i.personName} ${i.branchName} ${i.kindLabel}`.toLocaleLowerCase('tr').includes(q)) : all;
  }, [list.data, search]);
  const decidable = items.filter((i) => i.canDecide && i.bulkable);
  const chosen = decidable.filter((i) => selected.has(key(i)));
  const closing = (list.data?.items ?? []).filter((i) => i.canDecide && i.expiresAt && new Date(i.expiresAt).getTime() - now < 60 * 60_000).length;
  const oldest = (list.data?.items ?? []).filter((i) => i.canDecide).reduce((m, i) => Math.min(m, new Date(i.createdAt).getTime()), now);

  if (summary.isLoading) return <Loading label="Onay kutusu yükleniyor" />;
  if (summary.error) return <ErrorAlert error={summary.error} onRetry={() => summary.refetch()} />;

  return (
    <Box>
      <PageHeader title="Onay kutusu" subtitle="İzin, vardiya, fazla mesai, düzeltme ve gün içi talepler tek yerde. Sayaçlar yalnızca sizin karar verebileceğiniz işleri gösterir." />
      {tabs.length === 0 ? (
        <EmptyState title="Onay yetkiniz yok" text="Rolünüzde izin onayı, vardiya yönetimi ya da mesai yönetimi yetkisi bulunmuyor." />
      ) : (
        <>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Yanıt bekleyen" value={String(summary.data?.total ?? 0)} note={tabs.filter((t) => t.count > 0).map((t) => `${t.label}: ${t.count}`).join(', ') || 'Bekleyen iş yok'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Bir saat içinde süresi dolacak" value={String(closing)} note="Gün içi talepler ve yaklaşan vardiyalar" />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="En eski bekleyen" value={oldest < now ? spanText(now - oldest) : 'Yok'} note={oldest < now ? 'önce açıldı' : 'Tüm talepler yanıtlandı'} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label="Seçili" value={String(chosen.length)} note={info?.bulkable ? 'Toplu yanıt için satır seçin' : 'Toplu yanıt için bir sekme seçin'} />
            </Grid>
          </Grid>

          <Tabs value={tab ?? 'all'} onChange={(_, v) => set('sekme', v === 'all' ? '' : APPROVAL_TAB_SLUG[v as ApprovalTab])} variant="scrollable" allowScrollButtonsMobile aria-label="Onay türleri" sx={{ mb: 2 }}>
            <Tab value="all" label={`Tümü (${summary.data?.total ?? 0})`} />
            {tabs.map((t) => (
              <Tab key={t.key} value={t.key} label={`${t.label} (${t.count})`} />
            ))}
          </Tabs>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }} alignItems={{ sm: 'center' }}>
            <TextField size="small" label="Kişi ya da şube ara" value={search} onChange={(e) => set('ara', e.target.value)} sx={{ minWidth: 240 }} />
            <Box sx={{ flex: 1 }} />
            {info?.bulkable && (
              <>
                <Button variant="contained" disabled={chosen.length === 0} onClick={() => setBulk('APPROVED')}>
                  Seçilenleri onayla
                </Button>
                <Button color="error" variant="outlined" disabled={chosen.length === 0} onClick={() => setBulk('REJECTED')}>
                  Seçilenleri reddet
                </Button>
              </>
            )}
          </Stack>
          {tab === 'open-shifts' && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Açık vardiyada her vardiya için bir kişi seçilir; seçim yapılınca diğer başvurular kendiliğinden kapanır. Bu yüzden toplu yanıt yoktur.
            </Alert>
          )}

          {list.isLoading ? (
            <Loading label="Talepler yükleniyor" />
          ) : list.error ? (
            <ErrorAlert error={list.error} onRetry={() => list.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState title={search ? 'Aramaya uyan talep yok' : 'Onay bekleyen iş yok'} text={search ? 'Aramayı temizleyip tekrar deneyin.' : 'Yeni talep geldiğinde burada ve menüdeki sayaçta görünür.'} />
          ) : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label="Onay bekleyen talepler">
                <TableHead>
                  <TableRow>
                    {info?.bulkable && (
                      <TableCell padding="checkbox">
                        <Checkbox
                          slotProps={{ input: { 'aria-label': 'Tümünü seç' } }}
                          checked={decidable.length > 0 && chosen.length === decidable.length}
                          indeterminate={chosen.length > 0 && chosen.length < decidable.length}
                          onChange={(e) => setSelected(e.target.checked ? new Set(decidable.map(key)) : new Set())}
                        />
                      </TableCell>
                    )}
                    <TableCell>Kişi</TableCell>
                    <TableCell>Tür</TableCell>
                    <TableCell>İstek</TableCell>
                    <TableCell>Not</TableCell>
                    <TableCell>Bekliyor</TableCell>
                    <TableCell align="right">Karar</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((i) => {
                    const left = i.expiresAt ? new Date(i.expiresAt).getTime() - now : null;
                    return (
                      <TableRow key={key(i)} hover>
                        {info?.bulkable && (
                          <TableCell padding="checkbox">
                            <Checkbox
                              slotProps={{ input: { 'aria-label': `${i.personName} talebini seç` } }}
                              disabled={!i.canDecide}
                              checked={selected.has(key(i))}
                              onChange={(e) => {
                                const next = new Set(selected);
                                if (e.target.checked) next.add(key(i));
                                else next.delete(key(i));
                                setSelected(next);
                              }}
                            />
                          </TableCell>
                        )}
                        <TableCell>
                          <Typography variant="body2" fontWeight={600}>
                            {i.personName}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {i.branchName}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip size="small" label={i.kindLabel} />
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{[approvalWhen(i), i.detail].filter(Boolean).join(' · ')}</Typography>
                          {i.warning && (
                            <Typography variant="caption" color="warning.main" display="block">
                              {i.warning}
                            </Typography>
                          )}
                          <Link component={RouterLink} to={i.link} variant="caption">
                            Ayrıntı
                          </Link>
                        </TableCell>
                        <TableCell sx={{ maxWidth: 260 }}>
                          <Typography variant="body2" color={i.note ? 'text.primary' : 'text.secondary'}>
                            {i.note ?? 'Not yok'}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" title={fmtDateTime(i.createdAt)}>
                            {spanText(now - new Date(i.createdAt).getTime())}
                          </Typography>
                          {left !== null && <StatusBadge status={left < 60 * 60_000 ? 'critical' : 'info'} label={left <= 0 ? 'Süresi doldu' : `${spanText(left)} kaldı`} />}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {i.canDecide ? (
                            <>
                              <Button size="small" onClick={() => setDeciding({ item: i, decision: 'APPROVED' })} aria-label={`${i.personName}: ${i.tab === 'open-shifts' ? 'seç' : 'onayla'}`}>
                                {i.tab === 'open-shifts' ? 'Seç' : 'Onayla'}
                              </Button>
                              {i.tab !== 'open-shifts' && (
                                <Button size="small" color="error" onClick={() => setDeciding({ item: i, decision: 'REJECTED' })} aria-label={`${i.personName}: reddet`}>
                                  Reddet
                                </Button>
                              )}
                            </>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              {i.tab === 'open-shifts' ? 'Çakışma var' : 'Karar veremezsiniz'}
                            </Typography>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                {items.length} talep listeleniyor, {items.filter((i) => i.canDecide).length} tanesinde karar sizde.
              </Typography>
            </Box>
          )}
        </>
      )}
      {deciding && <DecideDialog item={deciding.item} decision={deciding.decision} onClose={() => setDeciding(null)} />}
      {bulk && tab && (
        <BulkDialog
          tab={tab}
          decision={bulk}
          items={chosen}
          onClose={(done) => {
            setBulk(null);
            if (done) setSelected(new Set());
          }}
        />
      )}
    </Box>
  );
}

function DecideDialog({ item, decision, onClose }: { item: ApprovalItem; decision: Decision; onClose(): void }) {
  const approve = decision === 'APPROVED';
  const adjustable = approve && ADJUSTABLE.includes(item.tab) && item.minutes !== null;
  const [minutes, setMinutes] = useState(item.minutes ? String(item.minutes) : '');
  const [note, setNote] = useState('');
  const changed = adjustable && Number(minutes) !== item.minutes;
  const noteRequired = (!approve && NOTE_ON_REJECT.includes(item.tab)) || (changed && item.tab === 'overtime');
  const m = useAccountMutation(
    (api) =>
      api.post('/approvals/decide', {
        tab: item.tab,
        id: item.id,
        decision,
        note: note.trim() || undefined,
        minutes: adjustable && minutes ? Number(minutes) : undefined,
        openShiftId: item.openShiftId ?? undefined,
        allowUnavailable: item.unavailable ? true : undefined,
      }),
    APPROVAL_KEYS,
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    m.mutate(undefined, { onSuccess: onClose });
  };
  const title = item.tab === 'open-shifts' ? 'Bu başvuruyu seç' : approve ? 'Talebi onayla' : 'Talebi reddet';
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={m.error} />
          <Typography sx={{ mb: 1 }}>
            <strong>{item.personName}</strong>, {item.kindLabel.toLocaleLowerCase('tr')}: {[approvalWhen(item), item.detail].filter(Boolean).join(' · ')}
          </Typography>
          {item.note && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Not: {item.note}
            </Typography>
          )}
          {item.warning && (
            <Alert severity="warning" sx={{ mb: 1 }}>
              {item.warning}
            </Alert>
          )}
          {item.tab === 'open-shifts' && <Alert severity="info">Seçince vardiya bu kişiye yazılır ve diğer başvurular kapanır.</Alert>}
          {item.tab === 'corrections' && approve && <Alert severity="info">Onaylayınca giriş-çıkış kaydı istenen saatlerle güncellenir ve düzeltme geçmişine işlenir.</Alert>}
          {adjustable && (
            <TextField
              margin="normal"
              fullWidth
              type="number"
              label="Onaylanan süre (dk)"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              slotProps={{ htmlInput: { min: 1, max: 960 } }}
              helperText={changed ? `İstenen süre ${minutesLabel(item.minutes ?? 0)}; farklı süre onaylıyorsunuz.` : 'İstenen süreyi değiştirebilirsiniz.'}
              required
            />
          )}
          <TextField
            margin="normal"
            fullWidth
            multiline
            minRows={2}
            label={noteRequired ? 'Karar notu (zorunlu)' : 'Karar notu'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }}
            required={noteRequired}
            helperText="Çalışana bildirimle iletilir."
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>Vazgeç</Button>
          <Button type="submit" variant="contained" color={approve ? 'primary' : 'error'} disabled={m.isPending || (noteRequired && note.trim().length < 3)}>
            {item.tab === 'open-shifts' ? 'Seç ve vardiyayı yaz' : approve ? 'Onayla' : 'Reddet'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function BulkDialog({ tab, decision, items, onClose }: { tab: ApprovalTab; decision: Decision; items: ApprovalItem[]; onClose(done: boolean): void }) {
  const approve = decision === 'APPROVED';
  const [note, setNote] = useState('');
  const [result, setResult] = useState<ApprovalBulkResult | null>(null);
  const noteRequired = !approve && NOTE_ON_REJECT.includes(tab);
  const m = useAccountMutation((api) => api.post<ApprovalBulkResult>('/approvals/bulk', { tab, ids: items.map((i) => i.id), decision, note: note.trim() || undefined }), APPROVAL_KEYS);
  const name = (id: string) => items.find((i) => i.id === id)?.personName ?? '';
  return (
    <Dialog open onClose={() => onClose(!!result)} maxWidth="sm" fullWidth>
      <DialogTitle>{approve ? `${items.length} talebi onayla` : `${items.length} talebi reddet`}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={m.error} />
        {result ? (
          <>
            <Alert severity={result.failed ? 'warning' : 'success'} sx={{ mb: 1 }}>
              {result.done} talep sonuçlandı{result.failed ? `, ${result.failed} talep atlandı` : ''}.
            </Alert>
            {result.results
              .filter((r) => !r.ok)
              .map((r) => (
                <Typography key={r.id} variant="body2">
                  {name(r.id)}: {r.message}
                </Typography>
              ))}
          </>
        ) : (
          <>
            <Typography sx={{ mb: 1 }}>
              {items
                .slice(0, 8)
                .map((i) => i.personName)
                .join(', ')}
              {items.length > 8 ? ` ve ${items.length - 8} kişi daha` : ''}. Her talep ayrı işlenir; biri sonuçlanamazsa diğerleri etkilenmez. Bu işlem geri alınamaz.
            </Typography>
            <TextField
              margin="normal"
              fullWidth
              multiline
              minRows={2}
              label={noteRequired ? 'Karar notu (zorunlu)' : 'Karar notu'}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 300 } }}
              required={noteRequired}
              helperText="Aynı not tüm taleplere yazılır."
            />
          </>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button onClick={() => onClose(true)}>Kapat</Button>
        ) : (
          <>
            <Button onClick={() => onClose(false)}>Vazgeç</Button>
            <Button variant="contained" color={approve ? 'primary' : 'error'} disabled={m.isPending || (noteRequired && note.trim().length < 3)} onClick={() => m.mutate(undefined, { onSuccess: (r) => setResult(r) })}>
              {approve ? 'Hepsini onayla' : 'Hepsini reddet'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
