/**
 * Personel ürün puanları (POS-5, Kardo /products/staff-points): ürün başına
 * "personel alabilir" ve "kaç puanla" satır içi düzenlenir; kategori ve ad
 * süzgeci adreste. "Kategoriye uygula" önce etkilenecek ürünleri gösterir,
 * sonra yazar. Değişiklik geçmişi ayrı sekmede (kim, ne zaman, önce/sonra).
 */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField, Typography, useMediaQuery } from '@mui/material';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, errorText, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { POS_PATHS, usePosMenu } from '../../../lib/posPanel';
import { type ApplyPreview, pointsOf, STAFF_POINTS_INVALIDATE, type StaffPointItem, type StaffPointLog, useStaffPointItems, useStaffPointLogs } from '../../../lib/posPayments';
import { useAccountMutation } from '../../../lib/queries';
import { BusinessPicker, NoUnits, usePosBusiness } from './common';

const numeric = { fontVariantNumeric: 'tabular-nums' } as const;

export function PosStaffPointsPage() {
  const { units, businessId, setBusinessId } = usePosBusiness();
  const [params, setParams] = useSearchParams();
  const tab = params.get('sekme') === 'gecmis' ? 'gecmis' : 'urunler';
  const categoryId = params.get('kategori') ?? '';
  const q = params.get('ara') ?? '';
  const [search, setSearch] = useState(q);
  const setParam = (key: string, value: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  // Ad araması yazarken adrese gecikmeyle yazılır.
  useEffect(() => {
    const h = window.setTimeout(() => {
      if (search.trim() !== q) setParam('ara', search.trim());
    }, 300);
    return () => window.clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const compact = useMediaQuery('(max-width:599px)');
  const branches = units.branches.filter((b) => b.businessId === businessId);
  const [selected, select] = useState('');
  const branchId = branches.find((b) => b.id === selected)?.id;
  const items = useStaffPointItems(businessId, categoryId, q, branchId);
  const menu = usePosMenu(businessId);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(25);
  useEffect(() => setPage(0), [businessId, categoryId, q, size, branchId]);
  const [applying, setApplying] = useState(false);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const categories = items.data?.categories ?? (menu.data?.categories ?? []).filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name }));
  const rows = items.data?.items ?? [];
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / size) - 1));

  return (
    <>
      <PageHeader
        title="Personel ürün puanları"
        subtitle="Personelin puanıyla ücretsiz alabileceği ürünler ve kaç puan gerektiği. Personel satış ekranında PIN'iyle ya da telefonundan QR ile onaylayarak alır; kalan puanları Personel indirimleri sayfasında."
        action={
          businessId && (
            <Button variant="contained" onClick={() => setApplying(true)} disabled={!categories.length || !!branchId}>
              Kategoriye uygula
            </Button>
          )
        }
      />
      {!businessId ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} useFlexGap flexWrap="wrap">
            <BusinessPicker businesses={units.businesses} value={businessId} onChange={setBusinessId} />
            {(items.data?.branchStaffPoints || branchId) && tab === 'urunler' && <TextField select size="small" label="Puan kapsamı" value={branchId ?? 'all'} onChange={(e) => select(e.target.value)} sx={{ minWidth: 200 }}>
              <MenuItem value="all">İşletme geneli</MenuItem>
              {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
            </TextField>}
          </Stack>
          <Tabs value={tab} onChange={(_, v: string) => setParam('sekme', v === 'urunler' ? '' : v)} aria-label="Personel puanı bölümleri" sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
            <Tab value="urunler" label="Ürünler" id="sp-tab-urunler" aria-controls="sp-panel" />
            <Tab value="gecmis" label="Değişiklik geçmişi" id="sp-tab-gecmis" aria-controls="sp-panel" />
          </Tabs>
          <Box role="tabpanel" id="sp-panel" aria-labelledby={`sp-tab-${tab}`}>
            {tab === 'gecmis' ? (
              <LogTab businessId={businessId} />
            ) : (
              <>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} data-tour="f-personel-puan-suzgec">
                  <TextField select size="small" label="Kategori" value={categories.some((c) => c.id === categoryId) ? categoryId : ''} onChange={(e) => setParam('kategori', e.target.value)} sx={{ minWidth: 220 }}>
                    <MenuItem value="">Bütün kategoriler</MenuItem>
                    {categories.map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {c.name}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField size="small" label="Ürün adı" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 220 }} slotProps={{ htmlInput: { maxLength: 80 } }} />
                </Stack>
                {items.data?.branchStaffPoints && (
                  <Alert severity="info" sx={{ mb: 2 }}>
                    {branchId ? 'Boş bırakırsanız işletme puanı geçer. Personel izni ve kategori işlemleri işletme genelinden düzenlenir.' : 'Şube personel puanı açık. Şubede tanımlanan puan işletme puanının yerine geçer.'}
                  </Alert>
                )}
                <ErrorAlert error={items.error} />
                {items.isPending ? (
                  <Loading label="Ürünler yükleniyor" />
                ) : rows.length === 0 ? (
                  <EmptyState title={q || categoryId ? 'Süzgece uyan ürün yok' : 'Satış kataloğunda ürün yok'} text={q || categoryId ? 'Kategoriyi ya da adı değiştirin.' : 'Ürünler satış kataloğundan gelir.'} />
                ) : (
                  <SectionCard padding={0}>
                    <TableContainer>
                      <Table size="small" aria-label="Personel ürün puanları" sx={compact ? {
                        tableLayout: 'fixed', '& th, & td': { px: 0.5, overflowWrap: 'anywhere' },
                        '& th:nth-of-type(2)': { width: 74 }, '& th:last-child': { width: 96 },
                      } : undefined}>
                        <TableHead>
                          <TableRow>
                            <TableCell>Ürün</TableCell>
                            {!compact && <TableCell>Kategori</TableCell>}
                            {!compact && <TableCell align="right">Satış fiyatı</TableCell>}
                            <TableCell>Personel alabilir</TableCell>
                            <TableCell>{branchId ? 'Şube puanı' : 'Puan'}</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {rows.slice(current * size, (current + 1) * size).map((i) => (
                            <ItemRow key={i.id + (branchId ?? '')} item={i} branchId={branchId} compact={compact} />
                          ))}
                        </TableBody>
                      </Table>
                    </TableContainer>
                    <TablePagination component="div" count={rows.length} page={current} rowsPerPage={size}
                      sx={compact ? {
                        '& .MuiTablePagination-toolbar': { flexWrap: 'wrap', justifyContent: 'center', px: 0.5 },
                        '& .MuiTablePagination-spacer': { display: 'none' },
                        '& .MuiTablePagination-actions': { ml: 0 },
                      } : undefined}
                      rowsPerPageOptions={[10, 25, 50, 100]} labelRowsPerPage="Sayfa başına satır"
                      labelDisplayedRows={({ from, to, count }) => from + '–' + to + ' / ' + count}
                      showFirstButton showLastButton onPageChange={(_, n) => setPage(n)}
                      onRowsPerPageChange={(e) => setSize(Number(e.target.value))}
                      getItemAriaLabel={(key) => ({ first: 'İlk sayfa', previous: 'Önceki sayfa', next: 'Sonraki sayfa', last: 'Son sayfa' })[key]} />
                  </SectionCard>
                )}
              </>
            )}
          </Box>
        </>
      )}
      {applying && businessId && <ApplyDialog businessId={businessId} categories={categories} initialCategory={categoryId} onClose={() => setApplying(false)} />}
    </>
  );
}

/** Satır içi düzenleme: anahtar hemen kaydedilir; puan Enter ya da alandan çıkınca. */
function ItemRow({ item, branchId, compact }: { item: StaffPointItem; branchId?: string; compact: boolean }) {
  const current = branchId ? item.branchPoints ?? null : item.staffPoints;
  const [text, setText] = useState(current === null ? '' : String(current));
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: { branchId?: string; staffAllowed?: boolean; staffPoints?: number | null }) => api.put(`/pos-admin/staff-points/items/${item.id}`, body), STAFF_POINTS_INVALIDATE);
  const hintId = useId();
  useEffect(() => setText(current === null ? '' : String(current)), [current]);
  const commit = () => {
    const v = pointsOf(text);
    if (v === undefined) return setProblem('0 ile 100.000 arasında tam sayı yazın.');
    setProblem(null);
    if (v === current) return;
    setSaved(false);
    save.mutate(branchId ? { branchId, staffPoints: v } : { staffPoints: v }, { onSuccess: () => setSaved(true) });
  };
  return (
    <TableRow>
      <TableCell sx={{ fontWeight: 600 }}>
        {item.name}
        {compact && <Typography display="block" variant="caption">{item.categoryName ?? '–'} · {fmtMoney(item.price)}</Typography>}
      </TableCell>
      {!compact && <TableCell>{item.categoryName ?? '–'}</TableCell>}
      {!compact && <TableCell align="right" sx={numeric}>{fmtMoney(item.price)}</TableCell>}
      <TableCell>
        <Switch
          checked={item.staffAllowed}
          disabled={save.isPending || !!branchId}
          onChange={(e) => {
            setSaved(false);
            save.mutate({ staffAllowed: e.target.checked }, { onSuccess: () => setSaved(true) });
          }}
          slotProps={{ input: { 'aria-label': `${item.name}: personel alabilir` } }}
        />
      </TableCell>
      <TableCell>
        <Stack direction={compact ? 'column' : 'row'} spacing={1} alignItems="center">
          <TextField
            size="small"
            value={text}
            placeholder={branchId && item.staffPoints !== null ? String(item.staffPoints) : '—'}
            onChange={(e) => {
              setText(e.target.value);
              setSaved(false);
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commit();
              } else if (e.key === 'Escape') {
                setText(current === null ? '' : String(current));
                setProblem(null);
              }
            }}
            error={!!problem}
            disabled={save.isPending}
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, 'aria-label': `${item.name} puanı`, 'aria-describedby': hintId } }}
            sx={{ width: compact ? '100%' : 110 }}
          />
          <Typography id={hintId} variant="body2" color={problem || save.error ? 'error' : 'text.secondary'} role={problem || save.error ? 'alert' : undefined} sx={{ fontSize: 12 }}>
            {problem ?? (save.error ? errorText(save.error) : saved ? 'Kaydedildi' : !item.staffAllowed ? 'Personele kapalı' : item.staffPoints === null ? 'Puan yok' : '')}
          </Typography>
        </Stack>
      </TableCell>
    </TableRow>
  );
}

function ApplyDialog({ businessId, categories, initialCategory, onClose }: { businessId: string; categories: { id: string; name: string }[]; initialCategory: string; onClose(): void }) {
  const [categoryId, setCategoryId] = useState(initialCategory || categories[0]?.id || '');
  const [allowed, setAllowed] = useState(true);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<ApplyPreview | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const run = useAccountMutation((api, body: object) => api.post<ApplyPreview & { updated?: number }>('/pos-admin/staff-points/apply-category', body), STAFF_POINTS_INVALIDATE);
  const titleId = useId();
  const body = () => {
    const v = pointsOf(text);
    if (v === undefined) {
      setProblem('Puanı 0 ile 100.000 arasında tam sayı yazın; boş bırakırsanız puan değişmez.');
      return null;
    }
    if (!categoryId) {
      setProblem('Kategori seçin.');
      return null;
    }
    setProblem(null);
    return { businessId, categoryId, staffAllowed: allowed, ...(v !== null ? { staffPoints: v } : {}) };
  };
  const doPreview = () => {
    const b = body();
    if (!b) return;
    setDone(null);
    run.mutate({ ...b, preview: true }, { onSuccess: (r) => setPreview(r) });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const b = body();
    if (!b || !preview) return;
    run.mutate(b, { onSuccess: (r) => setDone(r.updated ?? r.count ?? preview.count) });
  };
  const change = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPreview(null);
  };
  const name = categories.find((c) => c.id === categoryId)?.name ?? '';
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby={titleId}>
      <form onSubmit={submit} noValidate>
        <DialogTitle id={titleId}>Kategoriye uygula</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Seçilen kategorideki bütün ürünlere aynı ayar yazılır. Önce kaç ürünün değişeceğini görün.
          </Typography>
          <Stack spacing={2}>
            <TextField select label="Kategori" value={categoryId} onChange={(e) => change(setCategoryId)(e.target.value)} required>
              {categories.map((c) => (
                <MenuItem key={c.id} value={c.id}>
                  {c.name}
                </MenuItem>
              ))}
            </TextField>
            <FormControlLabel control={<Switch checked={allowed} onChange={(e) => change(setAllowed)(e.target.checked)} />} label="Personel alabilir" />
            <TextField label="Puan" value={text} onChange={(e) => change(setText)(e.target.value)} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6 } }} helperText="Boş bırakılırsa ürünlerin puanı değişmez. Personel alabilir yapılan üründe puan olmalı." />
            {problem && (
              <Alert severity="error" role="alert">
                {problem}
              </Alert>
            )}
            <ErrorAlert error={run.error} />
            {preview && done === null && (
              <Alert severity={preview.count ? 'info' : 'warning'} role="status">
                {preview.count ? `${name} kategorisinde ${preview.count} ürün değişecek${preview.total ? ` (toplam ${preview.total} ürün)` : ''}.` : 'Bu ayarla değişecek ürün yok.'}
                {!!preview.items?.length && (
                  <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                    {preview.items.slice(0, 8).map((i) => (
                      <li key={i.id}>
                        {i.name}: {changeText(i.fromAllowed, i.fromPoints)} → {changeText(i.toAllowed, i.toPoints)}
                      </li>
                    ))}
                    {preview.items.length > 8 && <li>ve {preview.items.length - 8} ürün daha</li>}
                  </Box>
                )}
              </Alert>
            )}
            {done !== null && (
              <Alert severity="success" role="status">
                {done} ürün güncellendi.
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{done !== null ? 'Kapat' : 'Vazgeç'}</Button>
          {done === null && (
            <>
              <Button onClick={doPreview} disabled={run.isPending}>
                Önizle
              </Button>
              <Button type="submit" variant="contained" disabled={run.isPending || !preview || !preview.count}>
                Uygula
              </Button>
            </>
          )}
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** "Alabilir · 50 puan", "Kapalı", "Alabilir · puan yok". */
function changeText(allowed: boolean | null | undefined, points: number | null | undefined): string {
  const parts: string[] = [];
  if (allowed !== null && allowed !== undefined) parts.push(allowed ? 'Alabilir' : 'Kapalı');
  if (points !== undefined) parts.push(points === null ? 'puan yok' : `${points} puan`);
  return parts.join(' · ') || '–';
}

function LogTab({ businessId }: { businessId: string }) {
  const logs = useStaffPointLogs(businessId, true);
  const rows: StaffPointLog[] = logs.data?.items ?? [];
  if (logs.isPending) return <Loading label="Geçmiş yükleniyor" />;
  if (logs.error) return <ErrorAlert error={logs.error} />;
  if (!rows.length) return <EmptyState title="Henüz değişiklik yok" text="Ürün puanı ya da personel izni değişince kim, ne zaman, neyi değiştirdi burada görünür." />;
  return (
    <SectionCard padding={0}>
      <TableContainer>
        <Table size="small" aria-label="Puan değişiklik geçmişi">
          <TableHead>
            <TableRow>
              <TableCell>Zaman</TableCell>
              <TableCell>Kim</TableCell>
              <TableCell>Ürün</TableCell>
              <TableCell>Önce</TableCell>
              <TableCell>Sonra</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</TableCell>
                <TableCell>{r.byName ?? '–'}</TableCell>
                <TableCell>
                  {r.itemName ?? '–'} {r.branchName && <StatusBadge status="info" label={`Şube: ${r.branchName}`} />}
                </TableCell>
                <TableCell>{changeText(r.fromAllowed, r.fromPoints)}</TableCell>
                <TableCell>{changeText(r.toAllowed, r.toPoints)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
        Personelin kalan puanları ve yüklemeler <RouterLink to={POS_PATHS.staffWallets}>Personel indirimleri</RouterLink> sayfasında.
      </Typography>
    </SectionCard>
  );
}
