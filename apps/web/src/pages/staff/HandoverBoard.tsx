/**
 * Vardiya devir notu: giden vardiya bitmeyen işleri yazar, gelen devralır.
 * Personel ekranı ile panel aynı parçayı kullanır. Sözleşme: docs/sozlesme/vardiya-devri.md
 */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import SwapIcon from '@mui/icons-material/SyncAlt';
import { Box, Button, Card, Checkbox, Chip, FormControlLabel, IconButton, List, ListItem, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../components/common';
import { QuickTaskButton, QuickTaskDialog, type QuickTaskProps } from '../../components/QuickTask';
import { t } from '../../i18n';
import { fmtDateTime } from '../../lib/format';
import { useAccountMutation, useAccountQuery } from '../../lib/queries';
import { mayHaveSaved, useSafePost } from '../../lib/safePost';
import { useSession } from '../../lib/session';
import { useSharedBranch } from '../../lib/sharedBranch';

export interface Handover {
  id: string;
  note: string | null;
  createdAt: string;
  createdByName: string | null;
  mine: boolean;
  withdrawnAt: string | null;
  withdrawnByName: string | null;
  items: { id: string; text: string; urgent: boolean; doneAt: string | null; doneByName: string | null }[];
  receipts: { name: string | null; at: string }[];
  canReceive: boolean;
  canWithdraw: boolean;
}

export interface HandoverPage {
  branches: { id: string; name: string; businessName: string }[];
  branchId: string | null;
  open: { id: string; text: string; urgent: boolean; since: string; fromName: string | null }[];
  handovers: Handover[];
  nextBefore: string | null;
}

const LIST = 'shift-handovers';
const SUMMARY = 'shift-handovers-summary';
const PATH = '/shift-handovers';
const wrap = { overflowWrap: 'anywhere' } as const;

export const useHandoverSummary = (enabled: boolean) => useAccountQuery<{ open: number; fresh: number; branchId: string | null }>(SUMMARY, `${PATH}/summary`, enabled);

const Urgent = () => <Chip size="small" color="error" variant="outlined" label={t('Acil')} />;
const SectionTitle = ({ children }: { children: string }) => (
  <Typography component="h2" variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>{children}</Typography>
);

/** Sayfa açıkken başka şubenin bildirimine dokunulunca o şube açılır. */
export function HandoverBoard(props: { wide?: boolean }) {
  const [params] = useSearchParams();
  return <Board key={params.get('sube') ?? ''} {...props} />;
}

function Board({ wide = false }: { wide?: boolean }) {
  const { api, accountId } = useSession();
  // Şube listesi ayrı durur: iş işaretlenince yeniden istenmez.
  const known = useAccountQuery<HandoverPage>('shift-handover-branches', PATH);
  const branches = known.data?.branches;
  const [chosen, setChosen] = useSharedBranch(branches);
  const branchId = chosen || known.data?.branchId || '';
  const list = useInfiniteQuery({
    queryKey: [LIST, accountId, 'list', branchId],
    queryFn: ({ pageParam }) => api.get<HandoverPage>(`${PATH}?${new URLSearchParams({ branchId, ...(pageParam ? { before: pageParam } : {}) })}`),
    initialPageParam: '',
    getNextPageParam: (p) => p.nextBefore ?? undefined,
    enabled: !!accountId && !!branchId && !!branches,
  });
  const done = useAccountMutation((x, v: { id: string; done: boolean }) => x.post(`${PATH}/items/${v.id}/done`, { done: v.done }), [LIST, SUMMARY]);
  const [writing, setWriting] = useState(false);
  const [task, setTask] = useState<QuickTaskProps | null>(null);
  const taskOf = (i: HandoverPage['open'][number]): QuickTaskProps => ({
    branchId, title: i.text, about: i.text, urgent: i.urgent,
    description: t('Devir notundan: {bilgi}', { bilgi: [i.fromName, fmtDateTime(i.since)].filter(Boolean).join(' · ') }),
    after: { label: t('Devir listesinden düşür'), run: () => done.mutateAsync({ id: i.id, done: true }) },
  });
  const manyBusinesses = new Set(branches?.map((b) => b.businessName)).size > 1;

  if (known.error && !known.data) return <ErrorAlert error={known.error} onRetry={() => void known.refetch()} />;
  if (!branches) return <Loading />;
  if (!branches.length) return <EmptyState icon={<SwapIcon />} title={t('Çalıştığınız bir şube yok')} text={t('Yöneticiniz sizi bir şubeye ekleyince devir notlarını burada görürsünüz.')} />;

  const open = list.data?.pages[0].open ?? [];
  const rows = list.data?.pages.flatMap((p) => p.handovers) ?? [];
  return (
    <Stack spacing={2}>
      {task && <QuickTaskDialog {...task} onClose={() => setTask(null)} />}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
        {branches.length > 1 && (
          <TextField select label={t('Şube')} value={branchId} onChange={(e) => { setChosen(e.target.value); setWriting(false); }} sx={{ width: { xs: '100%', sm: 320 }, minWidth: 0 }}>
            {branches.map((b) => <MenuItem key={b.id} value={b.id}>{manyBusinesses ? `${b.businessName} · ${b.name}` : b.name}</MenuItem>)}
          </TextField>
        )}
        {!writing && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setWriting(true)} sx={{ minHeight: 44, flexShrink: 0 }}>{t('Devir notu yaz')}</Button>}
      </Stack>
      {writing && <HandoverForm key={branchId} branchId={branchId} onClose={() => setWriting(false)} />}
      <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
      <ErrorAlert error={done.error} />
      {list.isPending ? <Loading /> : list.data && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: wide ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)' }, alignItems: 'start' }}>
          <Box component="section">
            <SectionTitle>{open.length ? t('Bitmeyen işler ({n})', { n: open.length }) : t('Bitmeyen işler')}</SectionTitle>
            <Card>
              {open.length === 0 ? (
                <Typography color="text.secondary" sx={{ p: 2 }}>{t('Önceki vardiyalardan kalan iş yok.')}</Typography>
              ) : (
                <List disablePadding>
                  {open.map((i) => (
                    <ListItem key={i.id} divider sx={{ alignItems: 'flex-start', gap: 1, px: 1 }}>
                      <Checkbox
                        checked={done.isPending && done.variables?.id === i.id}
                        disabled={done.isPending}
                        onChange={() => done.mutate({ id: i.id, done: true })}
                        slotProps={{ input: { 'aria-label': t('Bitti: {is}', { is: i.text }) } }}
                        sx={{ minWidth: 44, minHeight: 44 }}
                      />
                      <Box sx={{ flex: 1, minWidth: 0, py: 1.25 }}>
                        <Typography sx={wrap}>{i.text}</Typography>
                        <Typography variant="body2" color="text.secondary">{[i.fromName, fmtDateTime(i.since)].filter(Boolean).join(' · ')}</Typography>
                        <QuickTaskButton {...taskOf(i)} onOpen={() => setTask(taskOf(i))} />
                      </Box>
                      {i.urgent && <Box sx={{ py: 1.25 }}><Urgent /></Box>}
                    </ListItem>
                  ))}
                </List>
              )}
            </Card>
          </Box>
          <Box component="section">
            <SectionTitle>{t('Devirler')}</SectionTitle>
            {rows.length === 0 ? (
              <EmptyState icon={<SwapIcon />} title={t('Henüz devir notu yok')} text={t('Vardiyanız biterken yarım kalan işleri yazın; sıradaki vardiya burada görür.')} />
            ) : (
              <Stack spacing={1.5}>
                {rows.map((h) => <HandoverCard key={h.id} row={h} onReopen={(id) => done.mutate({ id, done: false })} busy={done.isPending} />)}
                {list.hasNextPage && <Button onClick={() => void list.fetchNextPage()} disabled={list.isFetchingNextPage} sx={{ minHeight: 44 }}>{t('Daha eski devirler')}</Button>}
              </Stack>
            )}
          </Box>
        </Box>
      )}
    </Stack>
  );
}

function HandoverCard({ row, onReopen, busy }: { row: Handover; onReopen(id: string): void; busy: boolean }) {
  const [asking, setAsking] = useState(false);
  const receive = useAccountMutation((x) => x.post(`${PATH}/${row.id}/receive`), [LIST, SUMMARY]);
  const withdraw = useAccountMutation((x) => x.post(`${PATH}/${row.id}/withdraw`), [LIST, SUMMARY]);
  return (
    <Card component="article" sx={{ p: 2 }} aria-label={t('{ad}, {zaman}', { ad: row.createdByName ?? t('Ayrılan kişi'), zaman: fmtDateTime(row.createdAt) })}>
      <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap' }} useFlexGap>
        <Typography fontWeight={600} sx={wrap}>{row.createdByName ?? t('Ayrılan kişi')}</Typography>
        <Typography variant="body2" color="text.secondary">{fmtDateTime(row.createdAt)}</Typography>
      </Stack>
      {row.withdrawnAt && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          {row.withdrawnByName ? t('Geri alındı: {ad}, {zaman}', { ad: row.withdrawnByName, zaman: fmtDateTime(row.withdrawnAt) }) : t('Geri alındı')}
        </Typography>
      )}
      {row.note && <Typography sx={{ ...wrap, mt: 1, whiteSpace: 'pre-wrap' }}>{row.note}</Typography>}
      {row.items.length > 0 && (
        <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 1.5 }}>
          {row.items.map((i) => (
            <Stack component="li" key={i.id} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ ...wrap, textDecoration: i.doneAt ? 'line-through' : undefined }}>{i.text}</Typography>
                {i.doneAt && <Typography variant="body2" color="text.secondary">{[t('Bitti'), i.doneByName, fmtDateTime(i.doneAt)].filter(Boolean).join(' · ')}</Typography>}
              </Box>
              {i.urgent && !i.doneAt && <Urgent />}
              {i.doneAt && !row.withdrawnAt && (
                <Button size="small" disabled={busy} onClick={() => onReopen(i.id)} aria-label={t('Yeniden aç: {is}', { is: i.text })} sx={{ minHeight: 44 }}>{t('Yeniden aç')}</Button>
              )}
            </Stack>
          ))}
        </Stack>
      )}
      {!row.withdrawnAt && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, ...wrap }}>
          {row.receipts.length
            ? t('Devralan: {liste}', { liste: row.receipts.map((r) => `${r.name ?? t('Ayrılan kişi')} (${fmtDateTime(r.at)})`).join(', ') })
            : t('Henüz kimse devralmadı.')}
        </Typography>
      )}
      <ErrorAlert error={receive.error} />
      {(row.canReceive || row.canWithdraw) && (
        <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
          {row.canReceive && <Button variant="contained" disabled={receive.isPending} onClick={() => receive.mutate(undefined)} sx={{ minHeight: 44 }}>{t('Okudum, devraldım')}</Button>}
          {row.canWithdraw && <Button color="inherit" onClick={() => setAsking(true)} sx={{ minHeight: 44 }}>{t('Notu geri al')}</Button>}
        </Stack>
      )}
      <ConfirmDialog
        open={asking}
        title={t('Devir notu geri alınsın mı?')}
        text={t('Bitmeyen işleri de listeden düşer. Kayıt geçmişte "geri alındı" olarak kalır.')}
        confirmLabel={t('Notu geri al')}
        danger
        busy={withdraw.isPending}
        error={withdraw.error}
        onConfirm={() => withdraw.mutate(undefined, { onSuccess: () => setAsking(false) })}
        onClose={() => setAsking(false)}
      />
    </Card>
  );
}

const MAX_ITEMS = 30;

function HandoverForm({ branchId, onClose }: { branchId: string; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const safe = useSafePost();
  const [items, setItems] = useState<{ text: string; urgent: boolean }[]>([]);
  const [text, setText] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const pending = text.trim() ? [...items, { text: text.trim(), urgent }] : items;
  const full = items.length >= MAX_ITEMS;

  const add = () => {
    if (!text.trim() || full) return;
    setItems(pending);
    setText('');
    setUrgent(false);
  };
  const refresh = () => Promise.all([LIST, SUMMARY].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await safe.post(api, PATH, { branchId, note: note.trim() || null, items: pending });
      await refresh();
      onClose();
    } catch (err) {
      setError(err);
      if (mayHaveSaved(err)) void refresh();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card component="form" onSubmit={submit} sx={{ p: 2 }} aria-label={t('Devir notu yaz')}>
      <Stack spacing={2}>
        {items.length > 0 && (
          <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {items.map((i, n) => (
              <Stack component="li" key={n} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography sx={{ ...wrap, flex: 1, minWidth: 0 }}>{i.text}</Typography>
                {i.urgent && <Urgent />}
                <IconButton aria-label={t('Çıkar: {is}', { is: i.text })} onClick={() => setItems(items.filter((_, x) => x !== n))} sx={{ width: 44, height: 44 }}><CloseIcon /></IconButton>
              </Stack>
            ))}
          </Stack>
        )}
        <Box>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <TextField
              label={t('Yarım kalan iş')}
              placeholder={t('Örnek: Köfte az kaldı, sabah sipariş ver')}
              value={text}
              disabled={full}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && text.trim()) { e.preventDefault(); add(); } }}
              slotProps={{ htmlInput: { maxLength: 300 } }}
              helperText={full ? t('Bir devirde en çok {n} iş yazılır.', { n: MAX_ITEMS }) : undefined}
              fullWidth
              autoFocus
            />
            <Button variant="outlined" onClick={add} disabled={!text.trim() || full} sx={{ minHeight: 44 }}>{t('Ekle')}</Button>
          </Stack>
          <FormControlLabel control={<Checkbox checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />} label={t('Bu iş acil')} sx={{ minHeight: 44 }} />
        </Box>
        <TextField label={t('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 2000 } }} fullWidth />
        <ErrorAlert error={error} />
        <Stack direction="row" spacing={1}>
          <Button type="submit" variant="contained" disabled={saving || (!pending.length && !note.trim())} sx={{ minHeight: 44 }}>{t('Devret|devir')}</Button>
          <Button color="inherit" onClick={onClose} disabled={saving} sx={{ minHeight: 44 }}>{t('Vazgeç')}</Button>
        </Stack>
      </Stack>
    </Card>
  );
}
