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
  FormControlLabel,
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
import { ResponsiveTable, useNarrowScreen } from '../../components/ResponsiveTable';
import { StackedTable } from '../../components/table/StackedTable';
import { FormEvent, useMemo, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import type { ApprovalBulkResult, ApprovalItem, ApprovalTab } from '../../api/phase41';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../components/common';
import { StatTile, StatusBadge } from '../../components/ui';
import { fmtDate, fmtDateTime, fmtDay, timeOf } from '../../lib/format';
import { APPROVAL_KEYS, APPROVAL_TAB_SLUG, approvalTabOf, minutesLabel, useApprovals, useApprovalSummary } from '../../lib/phase41';
import { useAccountMutation } from '../../lib/queries';
import { currentLocale, t as translate } from '../../i18n';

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
  if (min < 60) return translate('{n} dk', { n: min });
  if (min < 48 * 60) return min % 60 ? translate('{saat} sa {dakika} dk', { saat: Math.floor(min / 60), dakika: min % 60 }) : translate('{n} sa', { n: Math.floor(min / 60) });
  return translate('{n} gün', { n: Math.floor(min / 1440) });
}

const key = (i: Pick<ApprovalItem, 'tab' | 'id'>) => `${i.tab}:${i.id}`;

const HIDE_XS = { xs: 'none', sm: 'block' } as const;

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
  const phone = useNarrowScreen();
  const decidable = items.filter((i) => i.canDecide && i.bulkable);
  const chosen = decidable.filter((i) => selected.has(key(i)));
  const closing = (list.data?.items ?? []).filter((i) => i.canDecide && i.expiresAt && new Date(i.expiresAt).getTime() - now < 60 * 60_000).length;
  const oldest = (list.data?.items ?? []).filter((i) => i.canDecide).reduce((m, i) => Math.min(m, new Date(i.createdAt).getTime()), now);

  if (summary.isLoading) return <Loading label={translate('Onay kutusu yükleniyor')} />;
  if (summary.error) return <ErrorAlert error={summary.error} onRetry={() => summary.refetch()} />;

  const timeLeft = (i: (typeof items)[number]) => {
    const left = i.expiresAt ? new Date(i.expiresAt).getTime() - now : null;
    return left === null ? null : <StatusBadge status={left < 60 * 60_000 ? 'critical' : 'info'} label={left <= 0 ? translate('Süresi doldu') : translate('{spanText} kaldı', { spanText: spanText(left) })} />;
  };
  const decision = (i: (typeof items)[number]) => i.canDecide ? (
    <>
      <Button size="small" onClick={() => setDeciding({ item: i, decision: 'APPROVED' })} aria-label={`${i.personName}: ${i.tab === 'open-shifts' ? translate('seç') : translate('onayla')}`}>
        {i.tab === 'open-shifts' ? translate('Seç') : translate('Onayla')}
      </Button>
      {i.tab !== 'open-shifts' && (
        <Button size="small" color="error" onClick={() => setDeciding({ item: i, decision: 'REJECTED' })} aria-label={translate('{personName}: reddet', { personName: i.personName })}>
          {translate('Reddet')}
        </Button>
      )}
    </>
  ) : (
    <Typography variant="caption" color="text.secondary">
      {i.tab === 'open-shifts' ? translate('Çakışma var') : translate('Karar veremezsiniz')}
    </Typography>
  );

  const pick = (i: (typeof items)[number], on: boolean) => {
    const next = new Set(selected);
    if (on) next.add(key(i));
    else next.delete(key(i));
    setSelected(next);
  };

  return (
    <Box>
      <PageHeader title={translate('Onay kutusu')} subtitle={translate('İzin, vardiya, fazla mesai, düzeltme ve gün içi talepler tek yerde. Sayaçlar yalnızca sizin karar verebileceğiniz işleri gösterir.')} />
      {tabs.length === 0 ? (
        <EmptyState title={translate('Onay yetkiniz yok')} text={translate('Rolünüzde izin onayı, vardiya yönetimi ya da mesai yönetimi yetkisi bulunmuyor.')} />
      ) : (
        <>
          {/* Telefonda sayılar sekmelerde zaten yazar; istekler hemen görünsün, yalnız süresi dolacaklar uyarılır. */}
          <Grid container spacing={2} sx={{ mb: { xs: closing > 0 ? 2 : 0, sm: 2 } }}>
            <Grid size={{ xs: 6, md: 3 }} sx={{ display: HIDE_XS }}>
              <StatTile label={translate('Yanıt bekleyen')} value={String(summary.data?.total ?? 0)} note={tabs.filter((t) => t.count > 0).map((t) => `${t.label}: ${t.count}`).join(', ') || translate('Bekleyen iş yok')} />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }} sx={closing > 0 ? undefined : { display: HIDE_XS }}>
              <StatTile label={translate('Bir saat içinde süresi dolacak')} value={String(closing)} note={translate('Gün içi talepler ve yaklaşan vardiyalar')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }} sx={{ display: HIDE_XS }}>
              <StatTile label={translate('En eski bekleyen')} value={oldest < now ? spanText(now - oldest) : translate('Yok')} note={oldest < now ? translate('önce açıldı') : translate('Tüm talepler yanıtlandı')} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }} sx={{ display: HIDE_XS }}>
              <StatTile label={translate('Seçili')} value={String(chosen.length)} note={info?.bulkable ? translate('Toplu yanıt için satır seçin') : translate('Toplu yanıt için bir sekme seçin')} />
            </Grid>
          </Grid>

          <Tabs value={tab ?? 'all'} onChange={(_, v) => set('sekme', v === 'all' ? '' : APPROVAL_TAB_SLUG[v as ApprovalTab])} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Onay türleri')} sx={{ mb: 2 }}>
            <Tab value="all" label={translate('Tümü ({n})', { n: summary.data?.total ?? 0 })} />
            {tabs.map((t) => (
              <Tab key={t.key} value={t.key} label={`${t.label} (${t.count})`} />
            ))}
          </Tabs>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }} alignItems={{ sm: 'center' }}>
            <TextField size="small" label={translate('Kişi ya da şube ara')} value={search} onChange={(e) => set('ara', e.target.value)} sx={{ minWidth: 240 }} />
            <Box sx={{ flex: 1 }} />
            {/* Telefonda toplu düğmeler ancak bir talep seçilince çıkar. */}
            {info?.bulkable && (!phone || chosen.length > 0) && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                <Button variant="contained" disabled={chosen.length === 0} onClick={() => setBulk('APPROVED')}>
                  {translate('Seçilenleri onayla')}
                </Button>
                <Button color="error" variant="outlined" disabled={chosen.length === 0} onClick={() => setBulk('REJECTED')}>
                  {translate('Seçilenleri reddet')}
                </Button>
              </Stack>
            )}
          </Stack>
          {tab === 'open-shifts' && (
            <Alert severity="info" sx={{ mb: 2 }}>
              {translate('Açık vardiyada her vardiya için bir kişi seçilir; seçim yapılınca diğer başvurular kendiliğinden kapanır. Bu yüzden toplu yanıt yoktur.')}
            </Alert>
          )}

          {list.isLoading ? (
            <Loading label={translate('Talepler yükleniyor')} />
          ) : list.error ? (
            <ErrorAlert error={list.error} onRetry={() => list.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState title={search ? translate('Aramaya uyan talep yok') : translate('Onay bekleyen iş yok')} text={search ? translate('Aramayı temizleyip tekrar deneyin.') : translate('Yeni talep geldiğinde burada ve menüdeki sayaçta görünür.')} />
          ) : (
            <ResponsiveTable
              label={translate('Onay bekleyen talepler')}
              rows={items}
              rowKey={(i) => key(i)}
              toolbar={info?.bulkable && (
                <FormControlLabel
                  sx={{ mb: 1, ml: 0 }}
                  control={<Checkbox checked={decidable.length > 0 && chosen.length === decidable.length} indeterminate={chosen.length > 0 && chosen.length < decidable.length} onChange={(e) => setSelected(e.target.checked ? new Set(decidable.map(key)) : new Set())} />}
                  label={translate('Tümünü seç')}
                />
              )}
              card={(i) => ({
                label: `${i.personName}, ${i.kindLabel}`,
                title: i.personName,
                subtitle: [i.branchName, i.kindLabel, translate('{sure} önce istendi', { sure: spanText(now - new Date(i.createdAt).getTime()) })].join(' · '),
                badge: (
                  <Stack spacing={0.5} alignItems="flex-start">
                    <Typography variant="body2">{[approvalWhen(i), i.detail].filter(Boolean).join(' · ')}</Typography>
                    {i.note && <Typography variant="body2" color="text.secondary">{i.note}</Typography>}
                    {i.warning && <Typography variant="body2" color="warning.main">{i.warning}</Typography>}
                    {timeLeft(i)}
                  </Stack>
                ),
                select: info?.bulkable ? { checked: selected.has(key(i)), disabled: !i.canDecide, onChange: (on) => pick(i, on), label: translate('{personName} talebini seç', { personName: i.personName }) } : undefined,
                actions: (
                  <>
                    <Button component={RouterLink} to={i.link} size="small" color="inherit" sx={{ marginInlineEnd: 'auto', minHeight: 44 }}>{translate('Ayrıntı')}</Button>
                    {decision(i)}
                  </>
                ),
              })}
            >
            <StackedTable>
              <Table size="small" aria-label={translate('Onay bekleyen talepler')}>
                <TableHead>
                  <TableRow>
                    {info?.bulkable && (
                      <TableCell padding="checkbox">
                        <Checkbox
                          slotProps={{ input: { 'aria-label': translate('Tümünü seç') } }}
                          checked={decidable.length > 0 && chosen.length === decidable.length}
                          indeterminate={chosen.length > 0 && chosen.length < decidable.length}
                          onChange={(e) => setSelected(e.target.checked ? new Set(decidable.map(key)) : new Set())}
                        />
                      </TableCell>
                    )}
                    <TableCell>{translate('Kişi')}</TableCell>
                    <TableCell>{translate('Tür')}</TableCell>
                    <TableCell>{translate('İstek')}</TableCell>
                    <TableCell>{translate('Not')}</TableCell>
                    <TableCell>{translate('Bekliyor')}</TableCell>
                    <TableCell align="right">{translate('Karar')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {items.map((i) => {
                    return (
                      <TableRow key={key(i)} hover>
                        {info?.bulkable && (
                          <TableCell padding="checkbox">
                            <Checkbox
                              slotProps={{ input: { 'aria-label': translate('{personName} talebini seç', { personName: i.personName }) } }}
                              disabled={!i.canDecide}
                              checked={selected.has(key(i))}
                              onChange={(e) => pick(i, e.target.checked)}
                            />
                          </TableCell>
                        )}
                        <TableCell sx={{ minWidth: 140 }}>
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
                        <TableCell sx={{ minWidth: 200 }}>
                          <Typography variant="body2">{[approvalWhen(i), i.detail].filter(Boolean).join(' · ')}</Typography>
                          {i.warning && (
                            <Typography variant="caption" color="warning.main" display="block">
                              {i.warning}
                            </Typography>
                          )}
                          <Link component={RouterLink} to={i.link} variant="caption">
                            {translate('Ayrıntı')}
                          </Link>
                        </TableCell>
                        <TableCell sx={{ minWidth: 160, maxWidth: 260 }}>
                          <Typography variant="body2" color={i.note ? 'text.primary' : 'text.secondary'}>
                            {i.note ?? translate('Not yok')}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" title={fmtDateTime(i.createdAt)}>
                            {spanText(now - new Date(i.createdAt).getTime())}
                          </Typography>
                          {timeLeft(i)}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {decision(i)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                {translate('{n} talep listeleniyor, {karar} tanesinde karar sizde.', { n: items.length, karar: items.filter((i) => i.canDecide).length })}
              </Typography>
            </StackedTable>
            </ResponsiveTable>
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
  const noteRequired = (!approve && (NOTE_ON_REJECT.includes(item.tab) || !!item.rejectReasonRequired)) || (changed && item.tab === 'overtime');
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
  const title = item.tab === 'open-shifts' ? translate('Bu başvuruyu seç') : approve ? translate('Talebi onayla') : translate('Talebi reddet');
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="xs" fullWidth>
      <form onSubmit={submit}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={m.error} />
          <Typography sx={{ mb: 1 }}>
            <strong>{item.personName}</strong>, {item.kindLabel.toLocaleLowerCase(currentLocale())}: {[approvalWhen(item), item.detail].filter(Boolean).join(' · ')}
          </Typography>
          {item.note && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              {translate('Not: {not}', { not: item.note })}
            </Typography>
          )}
          {item.warning && (
            <Alert severity="warning" sx={{ mb: 1 }}>
              {item.warning}
            </Alert>
          )}
          {item.tab === 'open-shifts' && <Alert severity="info">{translate('Seçince vardiya bu kişiye yazılır ve diğer başvurular kapanır.')}</Alert>}
          {item.tab === 'corrections' && approve && <Alert severity="info">{translate('Onaylayınca giriş-çıkış kaydı istenen saatlerle güncellenir ve düzeltme geçmişine işlenir.')}</Alert>}
          {adjustable && (
            <TextField
              margin="normal"
              fullWidth
              type="number"
              label={translate('Onaylanan süre (dk)')}
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              slotProps={{ htmlInput: { min: 1, max: 960 } }}
              helperText={changed ? translate('İstenen süre {minutesLabel}; farklı süre onaylıyorsunuz.', { minutesLabel: minutesLabel(item.minutes ?? 0) }) : translate('İstenen süreyi değiştirebilirsiniz.')}
              required
            />
          )}
          <TextField
            margin="normal"
            fullWidth
            multiline
            minRows={2}
            label={noteRequired ? translate('Karar notu (zorunlu)') : translate('Karar notu')}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 300 } }}
            required={noteRequired}
            helperText={translate('Çalışana bildirimle iletilir.')}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={m.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" color={approve ? 'primary' : 'error'} disabled={m.isPending || (noteRequired && note.trim().length < 3)}>
            {item.tab === 'open-shifts' ? translate('Seç ve vardiyayı yaz') : approve ? translate('Onayla') : translate('Reddet')}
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
  const noteRequired = !approve && (NOTE_ON_REJECT.includes(tab) || items.some((i) => i.rejectReasonRequired));
  const m = useAccountMutation((api) => api.post<ApprovalBulkResult>('/approvals/bulk', { tab, ids: items.map((i) => i.id), decision, note: note.trim() || undefined }), APPROVAL_KEYS);
  const name = (id: string) => items.find((i) => i.id === id)?.personName ?? '';
  return (
    <Dialog open onClose={m.isPending ? undefined : () => onClose(!!result)} maxWidth="sm" fullWidth>
      <DialogTitle>{approve ? translate('{n} talebi onayla', { n: items.length }) : translate('{n} talebi reddet', { n: items.length })}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={m.error} />
        {result ? (
          <>
            <Alert severity={result.failed ? 'warning' : 'success'} sx={{ mb: 1 }}>
              {result.failed ? translate('{n} talep sonuçlandı, {atlanan} talep atlandı.', { n: result.done, atlanan: result.failed }) : translate('{n} talep sonuçlandı.', { n: result.done })}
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
              {items.length > 8 ? ` ${translate('ve {n} kişi daha', { n: items.length - 8 })}` : ''}. {translate('Her talep ayrı işlenir; biri sonuçlanamazsa diğerleri etkilenmez. Bu işlem geri alınamaz.')}
            </Typography>
            <TextField
              margin="normal"
              fullWidth
              multiline
              minRows={2}
              label={noteRequired ? translate('Karar notu (zorunlu)') : translate('Karar notu')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              slotProps={{ htmlInput: { maxLength: 300 } }}
              required={noteRequired}
              helperText={translate('Aynı not tüm taleplere yazılır.')}
            />
          </>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button onClick={() => onClose(true)}>{translate('Kapat')}</Button>
        ) : (
          <>
            <Button onClick={() => onClose(false)} disabled={m.isPending}>{translate('Vazgeç')}</Button>
            <Button variant="contained" color={approve ? 'primary' : 'error'} disabled={m.isPending || (noteRequired && note.trim().length < 3)} onClick={() => m.mutate(undefined, { onSuccess: (r) => setResult(r) })}>
              {approve ? translate('Hepsini onayla') : translate('Hepsini reddet')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
