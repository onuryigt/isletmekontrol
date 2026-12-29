/** Platformdaki ürün ve seçenek kodlarını kataloğa bağlama: liste, tek kod ve listeden toplu eşleme. */
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useDeferredValue, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../../api/client';
import { ConfirmDialog, EmptyState, ErrorAlert, Loading } from '../../../../components/common';
import { ResponsiveTable } from '../../../../components/ResponsiveTable';
import { useUrlFilters } from '../../../../components/table/useUrlFilters';
import { filterRowSx, SectionCard } from '../../../../components/ui';
import { t, tx } from '../../../../i18n';
import { connectedRows, dropCode, mapCode, type MappingChange, type MappingKind, type MappingResult, type MappingRow, platformLabel, type PlatformBranch, type PlatformMappings as Mappings, saveMappings, usePlatformMappings } from '../../../../lib/deliveryPlatforms';
import { fmtNumber } from '../../../../lib/format';
import { useAccountMutation } from '../../../../lib/queries';
import { MappingImportDialog } from './MappingImportDialog';

const KIND: Record<MappingKind, string> = { ITEM: tx('Ürün'), OPTION: tx('Seçenek') };
const PAGE = 50;
const low = (s: string) => s.toLocaleLowerCase('tr');
export const MAPPING_KEYS = ['delivery-platform-mappings'];

export function resultText(r: MappingResult) {
  return [
    r.added > 0 && t('Bağlanan kod: {n}', { n: fmtNumber(r.added) }),
    r.moved > 0 && t('Taşınan kod: {n}', { n: fmtNumber(r.moved) }),
    r.removed > 0 && t('Kaldırılan kod: {n}', { n: fmtNumber(r.removed) }),
  ].filter(Boolean).join(' · ') || t('Değişen kod yok.');
}

export function PlatformMappings({ branches }: { branches: PlatformBranch[] }) {
  const rows = connectedRows(branches);
  const places = branches.filter((b) => rows.some((r) => r.branchId === b.branchId));
  const { values: f, set } = useUrlFilters({ sube: { default: places[0]?.branchId ?? '', valid: (v) => places.some((b) => b.branchId === v) }, platform: { default: '' } });
  const platforms = rows.filter((r) => r.branchId === f.sube).map((r) => r.platform);
  const platform = platforms.includes(f.platform) ? f.platform : platforms[0] ?? '';
  if (!places.length) return <EmptyState title={t('Bağlı yemek platformu yok')} text={t('Bir şubede platformu bağlayınca burada görünür.')} />;
  const multi = new Set(places.map((b) => b.businessId)).size > 1;
  return (
    <SectionCard title={t('Ürün ve seçenek eşlemesi')} subtitle={t('Platformdaki kodu kendi ürününüze bağlayın. Bağlanmamış kodla gelen sipariş alınamaz.')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2, ...filterRowSx }}>
        <TextField select size="small" label={t('Şube')} value={f.sube} onChange={(e) => set({ sube: e.target.value, platform: null })}>
          {places.map((b) => (
            <MenuItem key={b.branchId} value={b.branchId}>
              {multi ? `${b.businessName} · ${b.branchName}` : b.branchName}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={t('Platform')} value={platform} onChange={(e) => set({ platform: e.target.value })}>
          {platforms.map((p) => (
            <MenuItem key={p} value={p}>
              {platformLabel(p)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <MappingList key={`${f.sube}:${platform}`} branchId={f.sube} platform={platform} />
    </SectionCard>
  );
}

function MappingList({ branchId, platform }: { branchId: string; platform: string }) {
  const q = usePlatformMappings(branchId, platform);
  const [text, setText] = useState('');
  const needle = low(useDeferredValue(text).trim());
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState<MappingRow | null>(null);
  const [removing, setRemoving] = useState<{ kind: MappingKind; code: string; name?: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const [done, setDone] = useState<MappingResult | null>(null);
  const save = useAccountMutation((api, changes: MappingChange[]) => saveMappings(api, branchId, platform, changes), MAPPING_KEYS);
  if (q.isPending) return <Loading />;
  if (!q.data) {
    return q.error instanceof ApiError && q.error.status === 404 ? <Alert severity="info">{t('Bu ekran sunucu sürümünüzde henüz yok.')}</Alert> : <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  }
  const d: Mappings = q.data;
  const shown = d.items.filter((r) => (!kind || r.kind === kind) && (!status || (status === 'mapped') === r.codes.length > 0) && (!needle || [r.name, r.group ?? '', ...r.codes].some((v) => low(v).includes(needle))));
  const filter = (fn: (v: string) => void) => (e: { target: { value: string } }) => {
    fn(e.target.value);
    setLimit(PAGE);
  };
  const slots = { select: { displayEmpty: true }, inputLabel: { shrink: true } };
  const codes = (r: MappingRow) =>
    r.codes.length ? (
      <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
        {r.codes.map((c) => (
          <Button key={c} size="small" variant="outlined" color="inherit" sx={{ minHeight: 44, textTransform: 'none', overflowWrap: 'anywhere' }} aria-label={t('{ad}: {kod} kodunu kaldır', { ad: r.name, kod: c })} onClick={() => { save.reset(); setRemoving({ kind: r.kind, code: c, name: r.name }); }}>
            <bdi>{c}</bdi>
            <Box component="span" aria-hidden sx={{ marginInlineStart: 1 }}>×</Box>
          </Button>
        ))}
      </Stack>
    ) : (
      <Chip size="small" color="warning" variant="outlined" label={t('Kod yok')} />
    );
  const add = (r: MappingRow) => (
    <Button size="small" sx={{ minHeight: 44, whiteSpace: 'nowrap' }} aria-label={t('{ad}: kod ekle', { ad: r.name })} onClick={() => { save.reset(); setAdding(r); }}>
      {t('Kod ekle')}
    </Button>
  );
  const nameOf = (r: MappingRow) => (r.group ? `${r.group}: ${r.name}` : r.name);
  const finish = (r: MappingResult) => {
    setDone(r);
    setAdding(null);
    setRemoving(null);
    setImporting(false);
  };
  const label = t('Ürün ve seçenek eşlemesi');
  return (
    <>
      {done && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setDone(null)}>
          {resultText(done)}
          {done.added + done.moved + done.removed > 0 && (
            <Box>
              {t('Eşleme değişti, platform bağlantısını yeniden deneyin.')}{' '}
              <Link component={RouterLink} to={`/panel/satis-ekrani/paket/ayarlar?sube=${branchId}`}>{t('Teslimat ayarlarını aç')}</Link>
            </Box>
          )}
        </Alert>
      )}
      {d.stale.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('Ürünü satıştan kalkmış kodlar: {n}. Bu kodla gelen sipariş alınamaz; kodu başka ürüne bağlayın ya da kaldırın.', { n: fmtNumber(d.stale.length) })}
          <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
            {d.stale.map((s) => (
              <Button key={s.kind + s.code} size="small" variant="outlined" color="inherit" sx={{ minHeight: 44, textTransform: 'none' }} aria-label={t('{ad}: {kod} kodunu kaldır', { ad: t(KIND[s.kind]), kod: s.code })} onClick={() => { save.reset(); setRemoving(s); }}>
                {t(KIND[s.kind])}: <bdi>{s.code}</bdi>
              </Button>
            ))}
          </Stack>
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
        <Typography variant="body2" sx={{ flexGrow: 1 }}>
          {t('Bağlı: {n}', { n: fmtNumber(d.counts.mapped) })} · {t('Kodu olmayan: {n}', { n: fmtNumber(d.counts.unmapped) })}
        </Typography>
        <Button variant="contained" sx={{ minHeight: 44 }} onClick={() => setImporting(true)}>
          {t('Listeden eşle')}
        </Button>
      </Stack>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2, ...filterRowSx }}>
        <TextField size="small" label={t('Ürün, seçenek ya da kod ara')} value={text} onChange={filter(setText)} />
        <TextField select size="small" label={t('Durum')} value={status} onChange={filter(setStatus)} slotProps={slots}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          <MenuItem value="unmapped">{t('Kodu olmayanlar')}</MenuItem>
          <MenuItem value="mapped">{t('Bağlı olanlar')}</MenuItem>
        </TextField>
        <TextField select size="small" label={t('Tür')} value={kind} onChange={filter(setKind)} slotProps={slots}>
          <MenuItem value="">{t('Hepsi')}</MenuItem>
          <MenuItem value="ITEM">{t(KIND.ITEM)}</MenuItem>
          <MenuItem value="OPTION">{t(KIND.OPTION)}</MenuItem>
        </TextField>
      </Stack>
      <ResponsiveTable
        label={label}
        rows={shown.slice(0, limit)}
        rowKey={(r) => r.kind + r.id}
        empty={t('Bu süzgece uyan ürün yok')}
        card={(r) => ({ title: r.name, subtitle: r.group ?? t(KIND[r.kind]), fields: [{ label: t('Platform kodu'), value: codes(r) }], actions: add(r) })}
      >
        <TableContainer>
          <Table size="small" aria-label={label}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Ad')}</TableCell>
                <TableCell>{t('Tür')}</TableCell>
                <TableCell>{t('Platform kodu')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.slice(0, limit).map((r) => (
                <TableRow key={r.kind + r.id}>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{nameOf(r)}</TableCell>
                  <TableCell>{t(KIND[r.kind])}</TableCell>
                  <TableCell>{codes(r)}</TableCell>
                  <TableCell align="right">{add(r)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {shown.length > limit && (
        <Button sx={{ mt: 1, minHeight: 44 }} onClick={() => setLimit(limit + PAGE)}>
          {t('Daha fazla göster ({n})', { n: fmtNumber(shown.length - limit) })}
        </Button>
      )}
      {adding && <AddCodeDialog row={adding} all={d.items} busy={save.isPending} error={save.error} onClose={() => setAdding(null)} onSave={(code) => save.mutate([mapCode(code, adding)], { onSuccess: finish })} />}
      <ConfirmDialog
        open={!!removing}
        title={t('Kod kaldırılsın mı?')}
        text={removing ? (removing.name ? t('{kod} kodunun {ad} ile bağı kalkar. Platform bu kodla sipariş gönderirse sipariş alınamaz.', { kod: removing.code, ad: removing.name }) : t('{kod} kodu kaldırılır. Platform bu kodla sipariş gönderirse sipariş alınamaz.', { kod: removing.code })) : ''}
        confirmLabel={t('Kaldır')}
        danger
        busy={save.isPending}
        error={save.error}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && save.mutate([dropCode(removing.code, removing.kind)], { onSuccess: finish })}
      />
      {importing && <MappingImportDialog branchId={branchId} platform={platform} targets={d.items} onClose={() => setImporting(false)} onDone={finish} />}
    </>
  );
}

function AddCodeDialog({ row, all, busy, error, onClose, onSave }: { row: MappingRow; all: MappingRow[]; busy: boolean; error: unknown; onClose(): void; onSave(code: string): void }) {
  const [text, setText] = useState('');
  const code = text.trim();
  const owner = code ? all.find((r) => r.kind === row.kind && r.codes.includes(code)) : undefined;
  const same = owner?.id === row.id;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="xs" fullWidth>
      <Box component="form" onSubmit={(e) => { e.preventDefault(); if (code && !same && !busy) onSave(code); }}>
        <DialogTitle>{t('{ad}: kod ekle', { ad: row.name })}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField autoFocus fullWidth label={t('Platform kodu')} value={text} onChange={(e) => setText(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} helperText={same ? t('Bu kod zaten bağlı.') : t('Platform panelindeki ürün ya da seçenek kodu.')} />
            {owner && !same && <Alert severity="warning">{t('Bu kod şu an {ad} ile bağlı. Kaydederseniz buraya taşınır.', { ad: owner.name })}</Alert>}
            <ErrorAlert error={error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={busy || !code || same}>{t('Kaydet')}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
