/**
 * Geri çağırmanın takibi: bu malzemeden üretilen partiler, elle aranacak
 * üretimler, bildirim günleri, yapılacaklar ve imha/iade bölmesi.
 * Sözleşme: docs/sozlesme/raf-omru-parti-geri-cagirma.md
 */
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, Checkbox, Chip, FormControlLabel, IconButton, Stack, Switch, TextField, Typography } from '@mui/material';
import { useState } from 'react';

import { ConfirmDialog, ErrorAlert } from '../../../components/common';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, parseQty, qtyInput } from '../../../lib/stock';
import { fmtDay, type Lot } from '../../../lib/stock-lots';
import { t } from '../../../i18n';
import { DayField, QtyField, todayKey } from './common';
import { LOTS_INVALIDATE, type RecallDetailX, type RecallLotX } from './LotsExtras';

export interface ChainLot {
  lotId: string;
  lotNo: string;
  product: { id: string; name: string; unit: string };
  branchName: string | null;
  warehouseName: string | null;
  expiryDate: string | null;
  remaining: number | null;
  visible: boolean;
  transferred: boolean;
  viaLotIds: string[];
  workOrders: { id: string; no: number }[];
  inRecall: boolean;
  otherRecall: boolean;
  canAdd: boolean;
}

export interface ProductionChain {
  lots: ChainLot[];
  untracked: { workOrder: { id: string; no: number }; branchName: string; product: { id: string; name: string; unit: string }; producedQuantity: number }[];
  untrackedPieces?: { cutting: { id: string; no: number }; branchName: string; warehouseName: string; product: { id: string; name: string; unit: string }; quantity: number }[];
}

export interface RecallTask {
  id: string;
  title: string;
  dueOn: string | null;
  done: boolean;
  doneByName: string | null;
  late: boolean;
}

/** Zincirde kaçıncı halka (1: doğrudan bu malzemeden üretilen). */
export function chainLevel(lots: readonly ChainLot[], id: string, seen: ReadonlySet<string> = new Set()): number {
  const lot = lots.find((l) => l.lotId === id);
  if (!lot || seen.has(id)) return 0;
  const next = new Set([...seen, id]);
  return 1 + Math.max(0, ...lot.viaLotIds.map((v) => chainLevel(lots, v, next)));
}

export function RecallChain({ recallId, detail }: { recallId: string; detail: RecallDetailX }) {
  const [ask, setAsk] = useState<ChainLot[] | null>(null);
  const add = useAccountMutation((api, lotIds: string[]) => api.post<RecallDetailX>(`/stock/recalls/${recallId}/lots`, { lotIds }), LOTS_INVALIDATE);
  const chain = detail.productionChain;
  if (!chain) return null;
  const pieces = chain.untrackedPieces ?? [];
  if (!chain.lots.length && !chain.untracked.length && !pieces.length) return null;
  const addable = chain.lots.filter((l) => l.canAdd);
  const nameOf = (id: string) => chain.lots.find((l) => l.lotId === id)?.lotNo ?? detail.lots.find((l) => l.id === id)?.lotNo;
  return (
    <Box component="section" aria-label={t('Bu malzemeden üretilenler')}>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" spacing={1} sx={{ mb: 0.5 }}>
        <Typography variant="subtitle2" sx={{ flex: 1, minWidth: 180 }}>
          {t('Bu malzemeden üretilenler')}
        </Typography>
        {addable.length > 1 && (
          <Button size="small" color="error" variant="outlined" onClick={() => setAsk(addable)}>
            {t('Hepsini kullanımdan çek')}
          </Button>
        )}
      </Stack>
      <Stack spacing={1} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {chain.lots.map((l) => {
          const via = [...new Set(l.viaLotIds.map(nameOf).filter(Boolean))].join(', ');
          return (
            <Card key={l.lotId} component="li" variant="outlined" sx={{ p: 1.5, marginInlineStart: { xs: `${(Math.min(chainLevel(chain.lots, l.lotId), 3) - 1) * 12}px`, sm: `${(Math.min(chainLevel(chain.lots, l.lotId), 5) - 1) * 24}px` } }}>
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Box sx={{ flex: 1, minWidth: 180 }}>
                  <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere' }}>
                    {l.product.name} · {l.lotNo}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {l.visible
                      ? [`${l.branchName} · ${l.warehouseName}`, t('kalan {miktar}', { miktar: `${fmtQty(l.remaining ?? 0)} ${l.product.unit}` }), l.workOrders.length > 0 && t('iş emri {no}', { no: l.workOrders.map((w) => w.no).join(', ') })].filter(Boolean).join(' · ')
                      : t('Göremediğiniz bir şubede')}
                  </Typography>
                  {via && (
                    <Typography variant="caption" color="text.secondary" display="block">
                      {l.transferred ? t('{parti} partisinden transferle gitti', { parti: via }) : t('{parti} partisi kullanıldı', { parti: via })}
                    </Typography>
                  )}
                </Box>
                {l.inRecall && <Chip size="small" color="error" variant="outlined" label={t('Kullanımdan çekildi')} />}
                {l.otherRecall && <Chip size="small" color="warning" variant="outlined" label={t('Başka geri çağırmada')} />}
                {l.canAdd && (
                  <Button size="small" color="error" onClick={() => setAsk([l])} aria-label={t('{parti} partisini kullanımdan çek', { parti: l.lotNo })}>
                    {t('Kullanımdan çek')}
                  </Button>
                )}
              </Stack>
            </Card>
          );
        })}
      </Stack>
      {(chain.untracked.length > 0 || pieces.length > 0) && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          {t('Parti takibi olmadığı için izi süren üretimler var. Bunları elle arayın:')}
          <Box component="ul" sx={{ m: 0, mt: 0.5, paddingInlineStart: 2.5 }}>
            {chain.untracked.map((u) => (
              <li key={u.workOrder.id}>{`${u.product.name} · ${fmtQty(u.producedQuantity)} ${u.product.unit} · ${u.branchName} · ${t('iş emri {no}', { no: u.workOrder.no })}`}</li>
            ))}
            {pieces.map((p) => (
              <li key={`${p.cutting.id}-${p.product.id}`}>{`${p.product.name} · ${fmtQty(p.quantity)} ${p.product.unit} · ${p.branchName} · ${p.warehouseName} · ${t('parçalama {no}', { no: p.cutting.no })}`}</li>
            ))}
          </Box>
        </Alert>
      )}
      {ask && (
        <ConfirmDialog
          open
          danger
          title={t('Üretilen partiler kullanımdan çekilsin mi?')}
          text={t('{partiler} ve transferle giden kopyaları satışta, transferde ve sayım çıkışında kullanılmaz. Geri çağırma kapanınca sonuçlarını seçersiniz.', { partiler: ask.map((l) => `${l.product.name} ${l.lotNo}`).join(', ') })}
          confirmLabel={t('Kullanımdan çek')}
          busy={add.isPending}
          error={add.error}
          onConfirm={() => add.mutate(ask.map((l) => l.lotId), { onSuccess: () => setAsk(null) })}
          onClose={() => {
            add.reset();
            setAsk(null);
          }}
        />
      )}
    </Box>
  );
}

/** Kuruma ve müşterilere bildirim günü, tutanak numarası, fotoğraf isteği. */
export function RecallNotices({ recallId, recall: r }: { recallId: string; recall: RecallDetailX['recall'] }) {
  const [authority, setAuthority] = useState(r.authorityNotifiedOn ?? '');
  const [customers, setCustomers] = useState(r.customersNotifiedOn ?? '');
  const [report, setReport] = useState(r.reportNo ?? '');
  const [photo, setPhoto] = useState(!!r.photoRequired);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.patch<RecallDetailX>(`/stock/recalls/${recallId}`, body), LOTS_INVALIDATE);
  if (!r.canEdit) return null;
  const open = r.status === 'OPEN';
  const changed = {
    ...(authority !== (r.authorityNotifiedOn ?? '') ? { authorityNotifiedOn: authority || null } : {}),
    ...(customers !== (r.customersNotifiedOn ?? '') ? { customersNotifiedOn: customers || null } : {}),
    ...(report.trim() !== (r.reportNo ?? '') ? { reportNo: report.trim() || null } : {}),
    ...(open && photo !== !!r.photoRequired ? { photoRequired: photo } : {}),
  };
  return (
    <Box component="section" aria-label={t('Bildirim ve tutanak')}>
      <Typography variant="subtitle2">{t('Bildirim ve tutanak')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Bildirimi yaptığınız günü kaydedin. Buradan kimseye bildirim gönderilmez.')}
      </Typography>
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' } }}>
        <DayField label={t('Kuruma bildirildi')} value={authority} onChange={setAuthority} max={todayKey()} fullWidth />
        <DayField label={t('Müşterilere bildirildi')} value={customers} onChange={setCustomers} max={todayKey()} fullWidth />
        <TextField size="small" label={t('Tutanak numarası')} value={report} onChange={(e) => setReport(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
      </Box>
      {open && <FormControlLabel sx={{ mt: 0.5 }} control={<Switch checked={photo} onChange={(e) => setPhoto(e.target.checked)} />} label={t('Kapatırken imha ya da iade fotoğrafı istensin')} />}
      <ErrorAlert error={save.error} />
      {Object.keys(changed).length > 0 && (
        <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
          <Button size="small" variant="contained" disabled={save.isPending} onClick={() => save.mutate(changed)}>
            {t('Bildirimi kaydet')}
          </Button>
        </Stack>
      )}
    </Box>
  );
}

export function RecallTasks({ recallId, detail }: { recallId: string; detail: RecallDetailX }) {
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState('');
  const path = `/stock/recalls/${recallId}/tasks`;
  const add = useAccountMutation((api, body: Record<string, unknown>) => api.post(path, body), LOTS_INVALIDATE);
  const change = useAccountMutation((api, v: { id: string; done?: boolean; remove?: boolean }) => (v.remove ? api.delete(`${path}/${v.id}`) : api.patch(`${path}/${v.id}`, { done: v.done })), LOTS_INVALIDATE);
  const tasks = detail.tasks;
  if (!tasks) return null;
  const manage = !!detail.canManageTasks;
  if (!manage && !tasks.length) return null;
  const open = detail.recall.status === 'OPEN';
  return (
    <Box component="section" aria-label={t('Yapılacaklar')}>
      <Typography variant="subtitle2">{t('Yapılacaklar')}</Typography>
      {!tasks.length && (
        <Typography variant="body2" color="text.secondary">
          {t('Örnek: müşterileri ara, iade kargosunu ayarla.')}
        </Typography>
      )}
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {tasks.map((x) => (
          <Box component="li" key={x.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 44 }}>
            <FormControlLabel
              sx={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}
              disabled={!manage || change.isPending}
              control={<Checkbox checked={x.done} onChange={() => change.mutate({ id: x.id, done: !x.done })} slotProps={{ input: { 'aria-label': x.title } }} />}
              label={
                <span>
                  {x.title}
                  {(x.dueOn || x.done) && (
                    <Typography variant="caption" color={x.late ? 'error' : 'text.secondary'} display="block">
                      {x.done ? t('Tamamladı: {kisi}', { kisi: x.doneByName ?? '–' }) : x.late ? t('Günü geçti: {gun}', { gun: fmtDay(x.dueOn) }) : t('Son gün: {gun}', { gun: fmtDay(x.dueOn) })}
                    </Typography>
                  )}
                </span>
              }
            />
            {manage && open && (
              <IconButton aria-label={t('{is} işini sil', { is: x.title })} disabled={change.isPending} onClick={() => change.mutate({ id: x.id, remove: true })}>
                <DeleteOutlineIcon fontSize="small" />
              </IconButton>
            )}
          </Box>
        ))}
      </Box>
      {manage && tasks.length < 50 && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
          <TextField size="small" label={t('Yapılacak iş')} value={title} onChange={(e) => setTitle(e.target.value)} fullWidth slotProps={{ htmlInput: { maxLength: 200 } }} />
          <Box sx={{ minWidth: 160 }}>
            <DayField label={t('Son gün')} value={dueOn} onChange={setDueOn} fullWidth />
          </Box>
          <Button
            variant="outlined"
            disabled={title.trim().length < 2 || add.isPending}
            onClick={() =>
              add.mutate(
                { title: title.trim(), dueOn: dueOn || null },
                {
                  onSuccess: () => {
                    setTitle('');
                    setDueOn('');
                  },
                },
              )
            }
          >
            {t('Ekle')}
          </Button>
        </Stack>
      )}
      <ErrorAlert error={add.error ?? change.error} />
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Kapatmada bölme
// ---------------------------------------------------------------------------

export type SplitDraft = Record<string, { wasted: string; returned: string; released: boolean }>;

const round = (n: number) => Math.round(n * 10000) / 10000;
export const splitLots = (d: RecallDetailX) => d.lots.filter((l) => l.remaining > 0);
/** Başlangıç: kalanın tamamı imha; iade yazdıkça imha azalır. */
export const splitDraft = (d: RecallDetailX): SplitDraft => Object.fromEntries(splitLots(d).map((l) => [l.id, { wasted: qtyInput(l.remaining), returned: '0', released: false }]));

/** Bir kutu değişince öbürü kalanı tamamlar; geçersiz ya da kalanı aşan yazıda dokunulmaz. */
export function splitChange(remaining: number, row: SplitDraft[string], key: 'wasted' | 'returned', text: string): SplitDraft[string] {
  const n = text.trim() ? parseQty(text) : 0;
  const other = key === 'wasted' ? 'returned' : 'wasted';
  return { ...row, [key]: text, ...(n !== null && n <= remaining ? { [other]: qtyInput(round(remaining - n)) } : {}) };
}

/** Sunucuya gidecek satırlar; toplamı tutmayan ilk parti hata olarak döner. */
export function buildSplit(lots: Pick<Lot, 'id' | 'lotNo' | 'remaining'>[], draft: SplitDraft): { split: { lotId: string; wasted: number; returned: number; released?: boolean }[]; error: string | null } {
  const split = [];
  for (const l of lots) {
    const row = draft[l.id];
    if (row?.released) {
      split.push({ lotId: l.id, wasted: 0, returned: 0, released: true });
      continue;
    }
    const wasted = row?.wasted.trim() ? parseQty(row.wasted) : 0;
    const returned = row?.returned.trim() ? parseQty(row.returned) : 0;
    if (wasted === null || returned === null || round(wasted + returned) !== round(l.remaining)) return { split: [], error: t('{parti} partisinde imha ve iade toplamı kalan {miktar} olmalı.', { parti: l.lotNo, miktar: fmtQty(l.remaining) }) };
    split.push({ lotId: l.id, wasted, returned });
  }
  return { split, error: null };
}

export function SplitEditor({ lots, draft, onChange }: { lots: RecallLotX[]; draft: SplitDraft; onChange(d: SplitDraft): void }) {
  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      {lots.map((l) => {
        const row = draft[l.id] ?? { wasted: '', returned: '', released: false };
        const name = `${l.product.name} · ${l.lotNo} · ${l.warehouse.name}`;
        const set = (next: SplitDraft[string]) => onChange({ ...draft, [l.id]: next });
        return (
          <Card key={l.id} variant="outlined" sx={{ p: 1.5 }} role="group" aria-label={name}>
            <Typography variant="body2" sx={{ mb: 1, overflowWrap: 'anywhere' }}>
              {name} · {t('kalan {miktar}', { miktar: `${fmtQty(l.remaining)} ${l.product.unit}` })}
            </Typography>
            {l.produced && <FormControlLabel sx={{ mb: 1.5 }} control={<Checkbox checked={row.released} onChange={(e) => set({ ...row, released: e.target.checked })} />} label={t('Sorunsuz çıktı, kullanıma aç')} />}
            {!row.released && (
              <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: '1fr 1fr' }}>
                <QtyField label={t('İmha edilen')} value={row.wasted} onChange={(v) => set(splitChange(l.remaining, row, 'wasted', v))} unit={l.product.unit} fullWidth />
                <QtyField label={t('İade edilen')} value={row.returned} onChange={(v) => set(splitChange(l.remaining, row, 'returned', v))} unit={l.product.unit} fullWidth />
              </Box>
            )}
          </Card>
        );
      })}
    </Stack>
  );
}
