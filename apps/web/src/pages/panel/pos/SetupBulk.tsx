/** Birden çok bölüme topluca masa açma ve toplu eklemeleri geri alma. docs/sozlesme/kurulum-sihirbazi-sunucu.md */
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Stack, TextField, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { TableDraft, type DraftArea } from './TableDraft';
import { ApiError } from '../../../api/client';
import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { t, tx } from '../../../i18n';
import { fmtDateTime, fmtNumber } from '../../../lib/format';
import { POS_FLOOR_INVALIDATE, POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

export type BatchKind = 'MENU' | 'TABLES';
interface Batch { id: string; kind: BatchKind; source: string; count: number; createdAt: string; createdByName: string | null; undoneAt: string | null; undoneByName: string | null; canUndo: boolean }
interface Setup { branchId?: string; batches: Batch[]; steps: { key?: string; step?: string; summary?: { suggested?: { name: string; count: number; seats: number }[] | null } }[] }
interface TablesPlan { created: number; areas: { name: string; areaId: string | null; newArea: boolean; existing: number; added: string[] }[] }
type KeepReason = 'OPEN_TICKET' | 'USED' | 'RECIPE' | 'IN_SET' | 'LINKED' | 'EDITED';
interface UndoPlan { kind: BatchKind; removed: { id: string; name: string }[]; kept: { id: string; name: string; reason: KeepReason }[]; groups: { id: string; name: string }[] }

const MAX_AREAS = 20;
const MAX_TABLES = 200;
const KEY = 'pos-setup-batches';
const SOURCE: Record<string, string> = { AI: tx('Menü asistanı'), SAMPLE: tx('Örnek menü'), EXCEL: tx('Excel ile yükleme'), TABLES: tx('Toplu masa ekleme') };
const REASON: Record<KeepReason, string> = {
  OPEN_TICKET: tx('Açık adisyonda'),
  USED: tx('Satışta kullanılmış'),
  RECIPE: tx('Reçetesi var'),
  IN_SET: tx('Menü ürününde ya da seçim grubunda'),
  LINKED: tx('Kampanya, platform ya da başka bir ayar kullanıyor'),
  EDITED: tx('Eklendikten sonra düzenlenmiş'),
};

function useSetup(branchId: string) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: [KEY, accountId, branchId], queryFn: async () => {
    const setup = await api.get<Setup>(`/pos/setup/${branchId}`);
    if (setup.branchId !== undefined && setup.branchId !== branchId) {
      throw new Error(t('Seçili şube doğrulanamadı. Şubeyi yeniden seçin.'));
    }
    return setup;
  }, retry: false, enabled: !!branchId });
}
const missing = (e: unknown) => e instanceof ApiError && e.status === 404;
const Old = () => <Alert severity="info">{t('Bu ekran sunucu sürümünüzde henüz yok.')}</Alert>;
/** Uzun listede ilk adlar ve kalanın sayısı. */
const names = (list: string[], max = 12) => list.slice(0, max).join(', ') + (list.length > max ? ` ${t('ve {n} tane daha', { n: fmtNumber(list.length - max) })}` : '');

interface AreaRow { name: string; count: string; seats: string; prefix: string }
const blank: AreaRow = { name: '', count: '', seats: '4', prefix: '' };
const whole = (v: string, min: number, max: number) => (/^\d{1,3}$/.test(v.trim()) && Number(v) >= min && Number(v) <= max ? Number(v) : null);

export function BulkTablesDialog({ branchId, branchName, areas, onClose, onDone }: { branchId: string; branchName: string; areas: { name: string; tables: number }[]; onClose(): void; onDone(created: number): void }) {
  const setup = useSetup(branchId);
  const [rows, setRows] = useState<AreaRow[] | null>(null);
  const suggested = setup.data?.steps.find((s) => (s.key ?? s.step) === 'TABLES')?.summary?.suggested;
  useEffect(() => {
    if (rows || !setup.data) return;
    const list = areas.length ? areas.slice(0, MAX_AREAS).map((a) => ({ ...blank, name: a.name, count: String(a.tables) })) : (suggested ?? []).map((a) => ({ ...blank, name: a.name, count: String(a.count), seats: String(a.seats) }));
    setRows(list.length ? list : [blank]);
  }, [rows, setup.data, suggested, areas]);
  const low = (s: string) => s.trim().toLocaleLowerCase('tr');
  const have = (r: AreaRow) => areas.find((a) => low(a.name) === low(r.name))?.tables ?? 0;
  const list = rows ?? [];
  const problem = (r: AreaRow, i: number) =>
    !r.name.trim() ? t('Bölüm adını yazın.')
      : list.some((x, k) => k < i && low(x.name) === low(r.name)) ? t('Bu bölüm listede iki kez var.')
        : have(r) > 0 && Number(r.count) === have(r) ? ''
          : whole(r.count, 1, MAX_TABLES) === null ? t('Masa sayısı 1 ile {n} arasında olmalı.', { n: MAX_TABLES })
            : whole(r.seats, 0, 40) === null ? t('Kişi sayısı 0 ile 40 arasında olmalı.') : '';
  // Sayısı artmayan bölüm gönderilmez; sunucu zaten fazlasına dokunmaz.
  const wanted = list.filter((r) => Number(r.count) > have(r));
  const body = (dryRun: boolean) => ({ dryRun, areas: wanted.map((r) => ({ name: r.name.trim(), count: Number(r.count), seats: Number(r.seats), ...(r.prefix.trim() ? { prefix: r.prefix.trim() } : {}) })) });
  const preview = useAccountMutation((api, _: void) => api.post<TablesPlan>(`/pos/setup/${branchId}/tables`, body(true)), []);
  const save = useAccountMutation((api, _: void) => api.post<TablesPlan>(`/pos/setup/${branchId}/tables`, body(false)), [...POS_FLOOR_INVALIDATE, KEY]);
  const plan = preview.data;
  const adding = plan?.areas.reduce((n, a) => n + a.added.length, 0) ?? 0;
  const busy = preview.isPending || save.isPending;
  const edit = (i: number, patch: Partial<AreaRow>) => {
    preview.reset();
    setRows(list.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  };
  const merge = (areas: DraftArea[]) => {
    const next = list.filter(r => r.name.trim() || r.count || r.prefix);
    for (const a of areas) {
      const index = next.findIndex(r => low(r.name) === low(a.name));
      if (index === -1) next.push({ ...blank, name: a.name, count: String(a.count) });
      else next[index] = { ...next[index], count: String(a.count) };
    }
    return next;
  };
  const bad = list.map(problem);
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('{sube}: masaları topluca aç', { sube: branchName })}</DialogTitle>
      <DialogContent>
        {setup.isPending ? <Loading /> : setup.isError ? (missing(setup.error) ? <Old /> : <ErrorAlert error={setup.error} onRetry={() => void setup.refetch()} />) : plan ? (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Typography fontWeight={600}>{adding ? t('Eklenecek masa: {n}', { n: fmtNumber(adding) }) : t('Eklenecek masa yok.')}</Typography>
            {plan.areas.map((a) => (
              <Box key={a.name}>
                <Typography variant="body2" fontWeight={600}>
                  {a.name}{a.newArea ? ` · ${t('yeni bölüm')}` : ''}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {t('Şimdi {n} masa', { n: fmtNumber(a.existing) })} · {a.added.length ? names(a.added) : t('Eklenecek masa yok.')}
                </Typography>
              </Box>
            ))}
            <ErrorAlert error={save.error} />
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('Her bölümde olmasını istediğiniz toplam masa sayısını yazın. Eksik masalar eklenir, var olan masalara dokunulmaz.')}</Typography>
            <TableDraft key={branchId} branchId={branchId} disabled={busy} fits={areas => merge(areas).length <= MAX_AREAS}
              apply={areas => { preview.reset(); setRows(merge(areas)); }} />
            {list.map((r, i) => (
              <Stack key={i} role="group" aria-label={r.name.trim() || t('{n}. bölüm', { n: i + 1 })} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
                <TextField size="small" sx={{ flex: 2 }} label={t('Bölüm adı')} value={r.name} onChange={(e) => edit(i, { name: e.target.value })} error={!!r.name && !!bad[i]} helperText={r.name && bad[i] ? bad[i] : undefined} slotProps={{ htmlInput: { maxLength: 40 } }} />
                <Box sx={{ flex: 3, display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: '1fr 1fr 1fr 44px' } }}>
                  <TextField size="small" fullWidth label={t('Toplam masa')} value={r.count} onChange={(e) => edit(i, { count: e.target.value })} helperText={have(r) ? t('Şimdi {n}', { n: fmtNumber(have(r)) }) : undefined} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
                  <TextField size="small" fullWidth label={t('Masa başına kişi')} value={r.seats} onChange={(e) => edit(i, { seats: e.target.value })} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }} />
                  <TextField size="small" fullWidth label={t('Masa adının başı')} placeholder={t('Masa')} value={r.prefix} onChange={(e) => edit(i, { prefix: e.target.value })} slotProps={{ htmlInput: { maxLength: 12 }, inputLabel: { shrink: true } }} />
                  <IconButton sx={{ width: 44, height: 44, justifySelf: 'end' }} aria-label={t('{ad} satırını çıkar', { ad: r.name.trim() || t('{n}. bölüm', { n: i + 1 }) })} onClick={() => { preview.reset(); setRows(list.filter((_, k) => k !== i)); }}>
                    <CloseIcon fontSize="small" />
                  </IconButton>
                </Box>
              </Stack>
            ))}
            <Button variant="outlined" sx={{ alignSelf: 'flex-start', minHeight: 44 }} disabled={list.length >= MAX_AREAS} onClick={() => { preview.reset(); setRows([...list, blank]); }}>{t('Bölüm ekle')}</Button>
            <ErrorAlert error={preview.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {plan && <Button disabled={busy} onClick={() => { preview.reset(); save.reset(); }}>{t('Geri')}</Button>}
        <Button disabled={busy} onClick={onClose}>{t('Vazgeç')}</Button>
        {setup.data && (plan ? (
          <Button variant="contained" disabled={busy || !adding} onClick={() => save.mutate(undefined, { onSuccess: (r) => onDone(r.created) })}>{t('Masaları ekle')}</Button>
        ) : (
          <Button variant="contained" disabled={busy || !wanted.length || bad.some(Boolean)} onClick={() => preview.mutate()}>{t('Önizle')}</Button>
        ))}
      </DialogActions>
    </Dialog>
  );
}

/** Son toplu eklemeler; geri almadan önce neyin kalkacağı ve neyin neden kalacağı gösterilir. */
export function SetupBatchesDialog({ branchId, kind, onClose }: { branchId: string; kind: BatchKind; onClose(): void }) {
  const setup = useSetup(branchId);
  const [open, setOpen] = useState<Batch | null>(null);
  const [edited, setEdited] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const path = (id: string) => `/pos/setup/${branchId}/batches/${id}/undo`;
  const preview = useAccountMutation((api, v: { id: string; edited: boolean }) => api.post<UndoPlan>(path(v.id), { dryRun: true, includeEdited: v.edited }), []);
  const undo = useAccountMutation((api, v: { id: string; edited: boolean }) => api.post<UndoPlan>(path(v.id), { dryRun: false, includeEdited: v.edited }), [...(kind === 'MENU' ? POS_MENU_INVALIDATE : POS_FLOOR_INVALIDATE), KEY]);
  const busy = preview.isPending || undo.isPending;
  const batches = (setup.data?.batches ?? []).filter((b) => b.kind === kind);
  const ask = (b: Batch, on: boolean) => {
    undo.reset();
    setDone(null);
    setOpen(b);
    setEdited(on);
    preview.mutate({ id: b.id, edited: on });
  };
  const back = () => {
    setOpen(null);
    preview.reset();
    undo.reset();
  };
  const plan = open ? preview.data : undefined;
  const groups = new Map<KeepReason, UndoPlan['kept']>();
  for (const k of plan?.kept ?? []) groups.set(k.reason, [...(groups.get(k.reason) ?? []), k]);
  const title = (b: Batch) => `${t(SOURCE[b.source] ?? b.source)} · ${kind === 'MENU' ? t('Ürün: {n}', { n: fmtNumber(b.count) }) : t('Masa: {n}', { n: fmtNumber(b.count) })}`;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{open ? t('Bu toplu ekleme geri alınsın mı?') : t('Toplu eklemeler')}</DialogTitle>
      <DialogContent>
        {done !== null && <Alert severity="success" sx={{ mb: 2 }}>{t('Geri alındı. Arşive kalkan: {n}', { n: fmtNumber(done) })}</Alert>}
        {setup.isPending ? <Loading /> : setup.isError ? (missing(setup.error) ? <Old /> : <ErrorAlert error={setup.error} onRetry={() => void setup.refetch()} />) : open ? (
          <Stack spacing={1.5}>
            <Typography variant="body2">{title(open)} · {fmtDateTime(open.createdAt)}</Typography>
            {preview.isPending && !plan && <Loading />}
            <ErrorAlert error={preview.error} />
            {plan && (
              <>
                <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                  <strong>{t('Kalkacak: {n}', { n: fmtNumber(plan.removed.length) })}</strong>
                  {plan.removed.length > 0 && ` · ${names(plan.removed.map((r) => r.name))}`}
                </Typography>
                {plan.groups.length > 0 && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{kind === 'MENU' ? t('Boş kalan kategoriler de kalkar: {adlar}', { adlar: names(plan.groups.map((g) => g.name)) }) : t('Boş kalan bölümler de kalkar: {adlar}', { adlar: names(plan.groups.map((g) => g.name)) })}</Typography>}
                {plan.kept.length > 0 && (
                  <Box>
                    <Typography variant="body2" fontWeight={600}>{t('Yerinde kalacak: {n}', { n: fmtNumber(plan.kept.length) })}</Typography>
                    <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5 }}>
                      {[...groups].map(([reason, list]) => (
                        <Typography key={reason} component="li" variant="body2" sx={{ overflowWrap: 'anywhere' }}>
                          {REASON[reason] ? t(REASON[reason]) : reason}: {names(list.map((k) => k.name))}
                        </Typography>
                      ))}
                    </Box>
                  </Box>
                )}
                {(edited || groups.has('EDITED')) && <FormControlLabel control={<Checkbox checked={edited} disabled={busy} onChange={(_, on) => ask(open, on)} />} label={t('Sonradan düzenlenenleri de kaldır')} />}
                <Typography variant="body2" color="text.secondary">
                  {kind === 'MENU' ? t('Ürünler silinmez, arşive kalkar; satış geçmişi durur. İnternete bağlı olmayan kasa varsa önce bağlanmasını bekleyin.') : t('Masalar silinmez, arşive kalkar. İnternete bağlı olmayan kasa varsa önce bağlanmasını bekleyin.')}
                </Typography>
              </>
            )}
            <ErrorAlert error={undo.error} />
          </Stack>
        ) : batches.length === 0 ? (
          <EmptyState title={t('Geri alınacak toplu ekleme yok')} text={kind === 'MENU' ? t('Asistan, örnek menü ya da Excel ile eklenen ürünler burada listelenir.') : t('Topluca açılan masalar burada listelenir.')} />
        ) : (
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {batches.map((b) => (
              <Stack component="li" key={b.id} direction="row" spacing={1} justifyContent="space-between" alignItems="center" sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600}>{title(b)}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {[fmtDateTime(b.createdAt), b.createdByName].filter(Boolean).join(' · ')}
                    {b.undoneAt && ` · ${t('Geri alındı: {ayrinti}', { ayrinti: [fmtDateTime(b.undoneAt), b.undoneByName].filter(Boolean).join(', ') })}`}
                    {!b.undoneAt && !b.canUndo && ` · ${t('Geri almak için işletme düzeyinde yetki gerekir.')}`}
                  </Typography>
                </Box>
                {b.canUndo && <Button sx={{ minHeight: 44, flexShrink: 0 }} aria-label={t('{ad}: geri al', { ad: `${title(b)}, ${fmtDateTime(b.createdAt)}` })} onClick={() => ask(b, false)}>{t('Geri al')}</Button>}
              </Stack>
            ))}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        {open ? (
          <>
            <Button disabled={busy} onClick={back}>{t('Vazgeç')}</Button>
            <Button variant="contained" color="error" disabled={busy || !plan || (!plan.removed.length && !plan.groups.length)} onClick={() => undo.mutate({ id: open.id, edited }, { onSuccess: (r) => { back(); setDone(r.removed.length); } })}>{t('Geri al')}</Button>
          </>
        ) : (
          <Button onClick={onClose}>{t('Kapat')}</Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
