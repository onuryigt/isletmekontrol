import { Alert, Box, Checkbox, FormControlLabel, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import type { Api } from '../../../api/client';
import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import type { PermissionKey } from '../../../lib/permissions';
import { useSession } from '../../../lib/session';
import { BranchPicker, NoUnits, usePosBranch } from './common';
import { useLeaveGuard } from './leaveGuard';
import { dateFormat, t, tx } from '../../../i18n';

export interface BranchProps { branchId: string; businessId: string; dirty?(value: boolean): void }
export function KitchenPanel({ title, subtitle, permission, children }: { title: string; subtitle?: string; /** Şubeler bu izinle seçilir; yoksa kasayı yönetme izni. */ permission?: PermissionKey; children: (p: BranchProps) => ReactNode }) {
  const { accountId } = useSession();
  const { units, branch, setBranchId } = usePosBranch(permission);
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty);
  if (units.query.isPending) return <Loading />;
  if (units.query.error) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  return <>
    <PageHeader title={title} subtitle={subtitle} action={<BranchPicker branches={units.branches} value={branch.id} onChange={v => leave.guard(() => { setDirty(false); setBranchId(v); })} />} />
    <Stack spacing={2} key={accountId + '-' + branch.id}>{children({ branchId: branch.id, businessId: branch.businessId, dirty: setDirty })}</Stack>
    {leave.dialog}
  </>;
}

export function useRead<T>(path: string, interval?: number) {
  const { api, accountId } = useSession();
  return useQuery({ queryKey: ['pos6', accountId, path], enabled: !!path && !!accountId, queryFn: () => api.get<T>('/pos/' + path), refetchInterval: interval });
}
export function useSave() {
  const { api, accountId } = useSession();
  const cache = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [message, setMessage] = useState('');
  async function run<T>(action: (api: Api) => Promise<T>, success: string | ((result: T) => string) = t('Kaydedildi.')) {
    setError(undefined); setMessage(''); setBusy(true);
    try {
      const result = await action(api);
      await cache.invalidateQueries({ queryKey: ['pos6', accountId] });
      setMessage(typeof success === 'function' ? success(result) : success);
      return result;
    } catch (err) { setError(err); }
    finally { setBusy(false); }
  }
  return { busy, run, feedback: <><ErrorAlert error={error} />{message && <Alert severity="success" onClose={() => setMessage('')}>{message}</Alert>}</> };
}
export function Section({ title, children, tour }: { title: string; children: ReactNode; /** Rehber turu çapası (`data-tour`). */ tour?: string }) {
  return <Paper data-tour={tour} variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 }, overflowWrap: 'anywhere' }}>
    <Stack spacing={2}><Typography variant="h6" component="h2">{title}</Typography>{children}</Stack>
  </Paper>;
}
export function Row({ children }: { children: ReactNode }) {
  return <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" spacing={1.5}>{children}</Stack>;
}
export function Pick({ label, value, options, onChange, empty }: { label: string; value: string | null; options: Record<string, string>; onChange: (v: string) => void; empty?: string }) {
  return <TextField size="small" select sx={{ minWidth: 165, maxWidth: '100%' }} label={label} value={value ?? ''} onChange={e => onChange(e.target.value)}>
    {empty && <MenuItem value="">{empty}</MenuItem>}
    {Object.entries(options).map(([k, v]) => <MenuItem key={k} value={k}>{v}</MenuItem>)}
  </TextField>;
}
export function Check({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <FormControlLabel label={label} control={<Checkbox checked={value} onChange={e => onChange(e.target.checked)} />} />;
}
export function Multi({ label, options, value, onChange }: { label: string; options: Record<string, string>; value: string[]; onChange: (v: string[]) => void }) {
  return <Box component="fieldset" sx={{ border: 1, borderColor: 'divider', borderRadius: 1, minWidth: 0 }}>
    <legend>{label}</legend>
    {Object.entries(options).map(([id, name]) => <Check key={id} label={name} value={value.includes(id)} onChange={on => onChange(on ? [...value, id] : value.filter(v => v !== id))} />)}
  </Box>;
}
export function Count({ label, value, onChange, min = 1, max = 240 }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return <TextField size="small" type="number" sx={{ width: 166 }} label={label} value={value || ''} slotProps={{ htmlInput: { min, max } }} onChange={e => onChange(+e.target.value)} />;
}
export function GridList({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return <Box sx={{ overflowX: 'auto' }}><Box component="table" sx={{ width: '100%', textAlign: 'left', borderCollapse: 'collapse', '& td, & th': { p: 1.25, borderBottom: 1, borderColor: 'divider', whiteSpace: 'nowrap' }, '& th': { color: 'text.secondary' } }}>
    <thead><tr>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, k) => <td key={k}>{v}</td>)}</tr>)}</tbody>
  </Box>{!rows.length && <Alert severity="info">{t('Bu seçimde kayıt yok.')}</Alert>}</Box>;
}
export const names = (rows?: { id: string; name: string }[]): Record<string, string> => Object.fromEntries((rows ?? []).map(r => [r.id, r.name]));
const DATE_TIME: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' };
/** Etkin dilin tarih-saat yazımı (Türkçede "21.12.2026 14:05:09"). */
export const date = (v?: string | null) => v ? dateFormat(DATE_TIME).format(new Date(v)) : '—';
export const types: Record<string, string> = { THERMAL: tx('Termal'), LABEL: tx('Etiket|yazıcı'), DOT_MATRIX: tx('Nokta vuruşlu'), KDS: tx('Mutfak ekranı'), PRINTER: tx('Yazıcı') };
export interface Printer {
  id: string; name: string; kind: string; deviceType: string; connection: string; columns: number; copies: number;
  stationId: string | null; host: string | null; port: number | null; usbName: string | null; bridgeTerminalId: string | null;
  isDefault: boolean; backupPrinterId: string | null; lastPrintedAt: string | null; lastErrorAt: string | null;
  lastError: string | null; health: string; archivedAt: string | null; routeCount: number; bridge?: { online: boolean };
}
export interface Station {
  id: string; name: string; kind: string; targetMinutes: number; warnMinutes: number; isDefault: boolean; archived: boolean;
}
export const channels = { QUICK: tx('Hızlı satış'), DINE_IN: tx('Masalı'), TAKEAWAY: tx('Gel-al'), DELIVERY: tx('Paket') };
export const callKinds: Record<string, string> = { WAITER: tx('Garson'), WATER: tx('Su'), BILL: tx('Hesap|mutfak'), OTHER: tx('Diğer') };
