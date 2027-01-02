/** Şube talebinin sipariş kuralları: kural penceresi, talep formundaki bilgi ve kurala uymayan satırlar. */
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Radio, RadioGroup, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { WEEKDAY_LONG, WEEKDAYS } from '../../../lib/availability';
import { tlInput } from '../../../lib/finance';
import { fmtDay, fmtMoney } from '../../../lib/format';
import { WEEKDAYS as WEEKDAY_SHORT } from '../../../lib/inspections';
import { useAccountMutation } from '../../../lib/queries';
import { type CatalogOrder, type RequestRule, type RuleBody, type RuleMode, RULES_PATH, useRequestRules, type Violation } from '../../../lib/requestRules';
import { BranchSelect, kurusOf, MoneyField, type StockScope, WarehouseSelect } from './common';

const INVALIDATE = ['stock-request-rules', 'stock-request-catalog', 'stock-request-check'];
const dayNames = (days: number[]) => (days.length ? [...days].sort((a, b) => a - b).map((d) => t(WEEKDAY_LONG[d])).join(', ') : t('Her gün'));

function ruleText(r: Pick<RequestRule, 'weekdays' | 'leadDays' | 'cutoffTime' | 'minAmount' | 'currency'>): string {
  const time = r.cutoffTime ?? t('gün sonu');
  return [
    t('Teslim: {gunler}', { gunler: dayNames(r.weekdays) }),
    r.leadDays ? t('Son sipariş: {n} gün önce, {saat}', { n: r.leadDays, saat: time }) : t('Son sipariş: aynı gün, {saat}', { saat: time }),
    r.minAmount ? t('En az {tutar} (son maliyetle, KDV hariç)', { tutar: fmtMoney(r.minAmount, r.currency) }) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const empty = { supplyWarehouseId: '', branchId: '', mode: 'WARN' as RuleMode, weekdays: [] as number[], leadDays: '1', cutoffTime: '', minAmount: '', note: '' };
const draftOf = (r: RequestRule): typeof empty => ({ supplyWarehouseId: r.supplyWarehouseId, branchId: r.branchId ?? '', mode: r.mode, weekdays: r.weekdays, leadDays: String(r.leadDays), cutoffTime: r.cutoffTime ?? '', minAmount: r.minAmount ? tlInput(r.minAmount) : '', note: r.note ?? '' });

function RuleForm({ scope, rules, initial, onDone }: { scope: StockScope; rules: RequestRule[]; initial: RequestRule | null; onDone(): void }) {
  const warehouses = scope.warehouses.filter((w) => w.canManage);
  const [d, setD] = useState(() => (initial ? draftOf(initial) : { ...empty, supplyWarehouseId: warehouses.length === 1 ? warehouses[0].id : '' }));
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: RuleBody) => api.put(RULES_PATH, body), INVALIDATE);
  const set = (patch: Partial<typeof d>) => setD((x) => ({ ...x, ...patch }));
  const same = (warehouseId: string, branchId: string) => rules.find((r) => r.supplyWarehouseId === warehouseId && (r.branchId ?? '') === branchId);
  const existing = same(d.supplyWarehouseId, d.branchId);
  // Kayıt depo ve şube başına tektir: var olan kural seçilince yazılanların üstüne o gelir, habersiz silinmez.
  const target = (patch: Partial<typeof d>) => {
    const next = { ...d, ...patch };
    const found = same(next.supplyWarehouseId, next.branchId);
    setD(found ? draftOf(found) : next);
  };
  const submit = () => {
    if (!d.supplyWarehouseId) return setError(t('Tedarik deposunu seçin.'));
    const leadDays = /^\d{1,2}$/.test(d.leadDays) ? Number(d.leadDays) : NaN;
    if (!(leadDays <= 30)) return setError(t('Kaç gün önce: 0 ile 30 arasında yazın.'));
    const minAmount = d.minAmount.trim() ? kurusOf(d.minAmount) : null;
    if (d.minAmount.trim() && !minAmount) return setError(t('En düşük tutar geçersiz.'));
    setError(null);
    save.mutate({ supplyWarehouseId: d.supplyWarehouseId, branchId: d.branchId || null, mode: d.mode, weekdays: [...d.weekdays].sort((a, b) => a - b), leadDays, cutoffTime: d.cutoffTime || null, minAmount, note: d.note.trim() || null }, { onSuccess: onDone });
  };
  return (
    <>
      <DialogContent inert={save.isPending}>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <WarehouseSelect label={t('Tedarik deposu')} warehouses={warehouses} value={d.supplyWarehouseId} onChange={(supplyWarehouseId) => target({ supplyWarehouseId })} required fullWidth disabled={!!initial} />
          <BranchSelect branches={scope.branches} value={d.branchId} onChange={(branchId) => target({ branchId })} label={t('Hangi şubeye')} allLabel={t('Bütün şubeler')} fullWidth disabled={!!initial} />
          {!initial && existing && <Alert severity="info">{t('Bu depo ve şube için kural var; onu düzenliyorsunuz.')}</Alert>}
          {d.branchId && <Typography variant="body2" color="text.secondary">{t('Şubeye özel kural, bu şube için genel kuralın tamamının yerine geçer.')}</Typography>}
          <RadioGroup value={d.mode} onChange={(e) => set({ mode: e.target.value as RuleMode })} aria-label={t('Kurala uymayan talep')}>
            <FormControlLabel value="WARN" control={<Radio />} label={t('Uyar, yine de gönderilebilsin')} />
            <FormControlLabel value="BLOCK" control={<Radio />} label={t('Engelle')} />
          </RadioGroup>
          <Box>
            <Typography variant="body2" sx={{ mb: 0.5 }} id="teslim-gunleri">
              {t('Teslim günleri')} · {dayNames(d.weekdays)}
            </Typography>
            <ToggleButtonGroup value={d.weekdays} onChange={(_, v: number[]) => set({ weekdays: v })} aria-labelledby="teslim-gunleri" sx={{ flexWrap: 'wrap' }}>
              {WEEKDAYS.map((n) => (
                <ToggleButton key={n} value={n} aria-label={t(WEEKDAY_LONG[n])} sx={{ minWidth: 44, minHeight: 44, px: 1.25 }}>
                  {t(WEEKDAY_SHORT[n - 1])}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label={t('Teslimden kaç gün önce')} value={d.leadDays} onChange={(e) => set({ leadDays: e.target.value.replace(/\D/g, '') })} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 2 } }} />
            <TextField size="small" type="time" label={t('Son sipariş saati')} value={d.cutoffTime} onChange={(e) => set({ cutoffTime: e.target.value })} fullWidth helperText={t('Talep eden şubenin saatiyle. Boş: gün sonu.')} slotProps={{ inputLabel: { shrink: true } }} />
          </Stack>
          <MoneyField label={t('En düşük tutar (son maliyetle, KDV hariç)')} value={d.minAmount} onChange={(minAmount) => set({ minAmount })} fullWidth />
          <TextField size="small" label={t('Not')} value={d.note} onChange={(e) => set({ note: e.target.value })} slotProps={{ htmlInput: { maxLength: 300 } }} />
          <Typography variant="body2" color="text.secondary">
            {t('Koli katını ürün kartındaki "Talep koli miktarı" alanından yazın; bu kural yoksa o da denetlenmez.')}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onDone} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          {t('Kuralı kaydet')}
        </Button>
      </DialogActions>
    </>
  );
}

export function RequestRulesDialog({ scope, onClose }: { scope: StockScope; onClose(): void }) {
  const list = useRequestRules();
  const [editing, setEditing] = useState<RequestRule | 'new' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const remove = useAccountMutation((api, id: string) => api.delete(`${RULES_PATH}/${id}`), INVALIDATE);
  const rules = list.data?.items ?? [];
  return (
    <Dialog open onClose={remove.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="kural-baslik">
      <DialogTitle id="kural-baslik">{editing === 'new' ? t('Yeni sipariş kuralı') : editing ? t('Sipariş kuralını düzenle') : t('Sipariş kuralları')}</DialogTitle>
      {editing ? (
        <RuleForm scope={scope} rules={rules} initial={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
      ) : (
        <>
          <DialogContent>
            <Stack spacing={1.5}>
              {list.isPending && <Loading rows={2} />}
              <ErrorAlert error={list.error ?? remove.error} />
              {list.data && !rules.length && <EmptyState title={t('Sipariş kuralı yok')} text={t('Kural yokken şubeler her gün, her tutarda talep açar.')} />}
              {rules.map((r) => (
                <Box key={r.id} role="group" aria-label={`${r.supplyWarehouseName}, ${r.branchName ?? t('Bütün şubeler')}`} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" gap={1}>
                    <Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere' }}>
                      {r.supplyBranchName} · {r.supplyWarehouseName} → {r.branchName ?? t('Bütün şubeler')}
                    </Typography>
                    <StatusBadge status={r.mode === 'BLOCK' ? 'critical' : 'behind'} label={r.mode === 'BLOCK' ? t('Engeller') : t('Uyarır')} />
                  </Stack>
                  <Typography variant="body2">{ruleText(r)}</Typography>
                  {r.note && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{r.note}</Typography>}
                  {r.canEdit && (
                    <Stack direction="row" justifyContent="flex-end" flexWrap="wrap" useFlexGap>
                      {removing === r.id ? (
                        <>
                          <Button onClick={() => setRemoving(null)} disabled={remove.isPending}>{t('Vazgeç')}</Button>
                          <Button color="error" disabled={remove.isPending} onClick={() => remove.mutate(r.id, { onSuccess: () => setRemoving(null) })}>{t('Evet, kuralı sil')}</Button>
                        </>
                      ) : (
                        <>
                          <Button color="error" onClick={() => setRemoving(r.id)}>{t('Sil')}</Button>
                          <Button onClick={() => setEditing(r)}>{t('Düzenle')}</Button>
                        </>
                      )}
                    </Stack>
                  )}
                </Box>
              ))}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose} disabled={remove.isPending}>{t('Kapat')}</Button>
            <Button variant="contained" onClick={() => setEditing('new')} disabled={!list.data}>
              {t('Kural ekle')}
            </Button>
          </DialogActions>
        </>
      )}
    </Dialog>
  );
}

function left(ms: number): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(min / 1440);
  const hours = Math.floor((min % 1440) / 60);
  return days ? t('{g} gün {s} saat', { g: days, s: hours }) : hours ? t('{s} saat {d} dk', { s: hours, d: min % 60 }) : t('{d} dk', { d: min });
}

/** Talep formunda kural özeti: yetişilen teslim günleri ve seçilen günün son sipariş saatine kalan süre. */
export function OrderTerms({ order, value, onPick }: { order: CatalogOrder; value: string; onPick(date: string): void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const open = order.days.filter((d) => Date.parse(d.cutoffAt) > now);
  const chosen = open.find((d) => d.date === value) ?? (value ? undefined : open[0]);
  return (
    <Stack spacing={1} sx={{ mt: 2 }} role="group" aria-label={t('Sipariş kuralı')}>
      <Typography variant="body2">{ruleText(order)}</Typography>
      {open.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {open.slice(0, 4).map((d) => (
            <Chip key={d.date} label={fmtDay(`${d.date}T12:00:00`)} variant={d.date === value ? 'filled' : 'outlined'} onClick={() => onPick(d.date)} aria-pressed={d.date === value} sx={{ minHeight: 44, borderRadius: 22, px: 0.5 }} />
          ))}
        </Stack>
      )}
      {chosen && (
        <Typography variant="body2" color="text.secondary" role="timer">
          {t('{gun} teslimi için son siparişe {sure} kaldı.', { gun: fmtDay(`${chosen.date}T12:00:00`), sure: left(Date.parse(chosen.cutoffAt) - now) })}
        </Typography>
      )}
    </Stack>
  );
}

/** Kurala uymayanlar; gün ve koli katı tek dokunuşla düzelir. */
export function Violations({ items, onDate, onQuantity, action }: { items: Violation[]; onDate?(date: string): void; onQuantity?(productId: string, quantity: number): void; action?: ReactNode }) {
  if (!items.length) return null;
  return (
    <Alert severity={items.some((v) => v.blocking) ? 'error' : 'warning'} aria-label={t('Sipariş kuralı uyarıları')}>
      <Stack spacing={1}>
        {items.map((v, i) => (
          <Box key={`${v.code}-${v.productId ?? i}`}>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{v.message}</Typography>
            {v.nextDate && onDate && (
              <Button size="small" color="inherit" sx={{ minHeight: 44 }} onClick={() => onDate(v.nextDate!)}>
                {t('{gun} gününe al', { gun: fmtDay(`${v.nextDate}T12:00:00`) })}
              </Button>
            )}
            {v.code === 'PACK' && v.productId && v.suggestedQuantity !== undefined && onQuantity && (
              <Button size="small" color="inherit" sx={{ minHeight: 44 }} aria-label={t('{urun}: {n} yap', { urun: v.productName ?? '', n: v.suggestedQuantity })} onClick={() => onQuantity(v.productId!, v.suggestedQuantity!)}>
                {t('{n} yap', { n: v.suggestedQuantity })}
              </Button>
            )}
          </Box>
        ))}
        {action}
      </Stack>
    </Alert>
  );
}
