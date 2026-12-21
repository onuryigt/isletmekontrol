/**
 * Fatura satırı eşleşmeleri (55. aşama): tedarikçinin faturasındaki satır
 * (ad, barkod ya da ürün kodu) → stok kartı, birim ve çarpan. Eşleşme fatura
 * formunda ve gelen e-Faturada kendiliğinden uygulanır; fatura onaylanınca
 * satır adıyla öğrenilir. Eşleşme silinmez, arşivlenir.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { EBELGE_INVALIDATE, EBELGE_PATHS, type LineMatch, matchSummary, multiplierOf, type UnmatchedLine, useLineMatches, useUnmatchedLines } from '../../../lib/ebelge';
import { fmtDate } from '../../../lib/format';
import { moduleOn } from '../../../lib/modules';
import { canAny } from '../../../lib/permissions';
import { useAccountMutation } from '../../../lib/queries';
import { useAccess } from '../../../lib/session';
import { STOCK_ALL, useProductLookup } from '../../../lib/stock';
import { ProductPicker, unitsOfFamily } from '../stock/common';
import { BusinessSelect, NUM, useLedgerBranches } from './ledgerCommon';

interface MatchDraft {
  id: string | null;
  supplierTaxId: string;
  lineText: string;
  barcode: string;
  supplierCode: string;
  productId: string;
  unitId: string;
  multiplier: string;
}

const emptyDraft: MatchDraft = { id: null, supplierTaxId: '', lineText: '', barcode: '', supplierCode: '', productId: '', unitId: '', multiplier: '1' };

function MatchDialog({ businessId, initial, onClose }: { businessId: string; initial: MatchDraft; onClose(): void }) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const lookup = useProductLookup(businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const card = products.find((p) => p.id === d.productId);
  const unitOpts = card ? unitsOfFamily(units, card.family, card.displayUnitId ?? card.unitId) : [];
  const save = useAccountMutation(
    (api, body: object) => (d.id ? api.put<LineMatch>(`/finance/line-matches/${d.id}`, body) : api.post<LineMatch>('/finance/line-matches', body)),
    EBELGE_INVALIDATE,
  );
  const submit = () => {
    if (!d.lineText.trim() && !d.barcode.trim() && !d.supplierCode.trim()) return setError('Fatura satırı, barkod ya da stok kodundan en az birini yazın.');
    if (!d.productId) return setError('Stok kartını seçin.');
    if (!d.unitId) return setError('Birimi seçin.');
    const multiplier = multiplierOf(d.multiplier);
    if (multiplier === null) return setError('Çarpan sıfırdan büyük bir sayı olmalı (ör. 12 ya da 0,5).');
    if (d.supplierTaxId && !/^\d{10,11}$/.test(d.supplierTaxId)) return setError('Tedarikçi VKN 10, TCKN 11 haneli olmalı.');
    setError(null);
    save.mutate(
      {
        businessId,
        supplierTaxId: d.supplierTaxId || null,
        lineText: d.lineText.trim() || null,
        barcode: d.barcode.trim() || null,
        supplierCode: d.supplierCode.trim() || null,
        productId: d.productId,
        unitId: d.unitId,
        multiplier,
      },
      { onSuccess: onClose },
    );
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth aria-labelledby="match-title">
      <DialogTitle id="match-title">{d.id ? 'Eşleşmeyi düzenle' : 'Eşleşme ekle'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField size="small" label="Fatura satırı" value={d.lineText} onChange={(e) => setD({ ...d, lineText: e.target.value })} helperText="Faturada yazan ürün adı. Büyük küçük harf ve boşluk farkı önemsizdir." slotProps={{ htmlInput: { maxLength: 160 } }} />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField size="small" label="Barkod" value={d.barcode} onChange={(e) => setD({ ...d, barcode: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
            <TextField size="small" label="Tedarikçinin stok kodu" value={d.supplierCode} onChange={(e) => setD({ ...d, supplierCode: e.target.value })} fullWidth slotProps={{ htmlInput: { maxLength: 60 } }} />
          </Stack>
          <TextField
            size="small"
            label="Tedarikçi VKN"
            value={d.supplierTaxId}
            onChange={(e) => setD({ ...d, supplierTaxId: e.target.value.replace(/\D/g, '') })}
            helperText="Boş bırakılırsa bütün tedarikçilerde geçerli olur."
            slotProps={{ htmlInput: { maxLength: 11, inputMode: 'numeric' } }}
          />
          {lookup.isPending ? (
            <Loading rows={1} />
          ) : (
            <ProductPicker products={products} value={d.productId} onChange={(p) => setD({ ...d, productId: p?.id ?? '', unitId: p ? (p.displayUnitId ?? p.unitId) : '' })} label="Stok kartı" required fullWidth />
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select size="small" label="Birim" value={unitOpts.some((u) => u.id === d.unitId) ? d.unitId : ''} onChange={(e) => setD({ ...d, unitId: e.target.value })} disabled={!card} fullWidth required>
              {unitOpts.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.name} ({u.abbreviation})
                </MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              label="Çarpan"
              value={d.multiplier}
              onChange={(e) => setD({ ...d, multiplier: e.target.value })}
              helperText="Faturadaki 1 birim kaç stok birimi? Ör. 1 koli = 12 adet."
              fullWidth
              slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 12 } }}
            />
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error ?? lookup.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending}>
          Kaydet
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ruleText(m: LineMatch): string {
  return [m.lineText && `"${m.lineText}"`, m.barcode && `barkod ${m.barcode}`, m.supplierCode && `kod ${m.supplierCode}`].filter(Boolean).join(' · ');
}

export function LineMatchesPage() {
  const scope = useLedgerBranches();
  const { data: access } = useAccess();
  const [params, setParams] = useSearchParams();
  const view = params.get('gorunum') === 'eslenmemis' ? 'unmatched' : 'rules';
  const q = params.get('q') ?? '';
  const archived = params.get('arsiv') === '1';
  const unusedOnly = params.get('kullanilmayan') === '1' && !archived;
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const businessId = scope.businessId;
  const stockOn = moduleOn(access, 'STOCK');
  const canEdit = canAny(access, STOCK_ALL);
  const rules = useLineMatches({ businessId, q, archived, unused: unusedOnly || undefined }, stockOn && view === 'rules');
  const unmatched = useUnmatchedLines({ businessId, q }, stockOn && view === 'unmatched');
  const [editing, setEditing] = useState<MatchDraft | null>(null);
  const toggle = useAccountMutation((api, v: { id: string; archive: boolean }) => api.post(`/finance/line-matches/${v.id}/${v.archive ? 'archive' : 'restore'}`, {}), EBELGE_INVALIDATE);
  // u-muhasebe B4: önerilerin toplu kabulü ve kullanılmayan eşleşmelerin toplu arşivi.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const keyOf = (u: UnmatchedLine) => `${u.supplierTaxId ?? ''}|${u.name}`;
  const accept = useAccountMutation(
    (api, items: UnmatchedLine[]) => api.post<{ created: number; skipped: { name: string; reason: string }[] }>('/finance/line-matches/accept-suggestions', { businessId, items: items.map((u) => ({ name: u.name, supplierTaxId: u.supplierTaxId, barcode: u.barcode, code: u.code })) }),
    EBELGE_INVALIDATE,
  );
  const archiveUnused = useAccountMutation((api, ids: string[]) => api.post<{ archived: number }>('/finance/line-matches/archive-unused', { businessId, ids }), EBELGE_INVALIDATE);
  const suggested = (unmatched.data?.items ?? []).filter((u) => u.suggestion);
  const pickedItems = suggested.filter((u) => picked.has(keyOf(u)));

  const fromUnmatched = (u: UnmatchedLine): MatchDraft => ({
    ...emptyDraft,
    lineText: u.name,
    supplierTaxId: u.supplierTaxId ?? '',
    barcode: u.barcode ?? '',
    supplierCode: u.code ?? '',
    productId: u.suggestion?.productId ?? '',
    unitId: u.suggestion?.unitId ?? '',
  });

  if (!stockOn) {
    return (
      <>
        <PageHeader title="Fatura satırı eşleşmeleri" />
        <Alert severity="info">Satır eşleşmeleri faturadaki kalemi stok kartına bağlar; Stok modülü açıkken kullanılır.</Alert>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Fatura satırı eşleşmeleri"
        subtitle="Tedarikçinin faturasındaki satırı stok kartına bağlayın. Eşleşme fatura formunda ve gelen e-Faturada kendiliğinden uygulanır; onaylanan faturalardan satır adıyla öğrenilir."
        action={
          canEdit && businessId ? (
            <Button data-tour="muh-eslesme-yeni" variant="contained" startIcon={<AddIcon />} onClick={() => setEditing(emptyDraft)}>
              Eşleşme ekle
            </Button>
          ) : undefined
        }
      />
      {!canEdit && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Stok kartlarını görme yetkiniz olmadığı için eşleşmeleri yalnızca görüntüleyebilirsiniz.
        </Alert>
      )}
      <Stack direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label="Süzgeçler">
        <BusinessSelect businesses={scope.businesses} value={businessId} onChange={scope.setBusinessId} />
        <TextField size="small" label="Ara" placeholder="Satır, barkod, kod ya da VKN" value={q} onChange={(e) => setParam('q', e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
        {view === 'rules' && <FormControlLabel control={<Switch checked={archived} onChange={(e) => setParam('arsiv', e.target.checked ? '1' : '')} />} label="Arşivdekiler" />}
        {view === 'rules' && !archived && (
          <FormControlLabel
            control={<Switch checked={unusedOnly} onChange={(e) => setParam('kullanilmayan', e.target.checked ? '1' : '')} />}
            label={`Hiç kullanılmayanlar${rules.data?.unused ? ` (${rules.data.unused})` : ''}`}
          />
        )}
        <Box sx={{ flex: 1 }} />
        <Button component={RouterLink} to={EBELGE_PATHS.incoming}>
          Gelen e-Faturalar
        </Button>
      </Stack>
      <Tabs data-tour="muh-eslesme-sekmeler" value={view} onChange={(_, v: string) => setParam('gorunum', v === 'unmatched' ? 'eslenmemis' : '')} sx={{ mb: 2 }} aria-label="Görünüm">
        <Tab value="rules" label="Eşleşmeler" />
        <Tab value="unmatched" label={unmatched.data ? `Yalnızca eşlenmemiş (${unmatched.data.total})` : 'Yalnızca eşlenmemiş'} />
      </Tabs>
      {(scope.scope.isPending || (view === 'rules' ? rules.isPending : unmatched.isPending)) && businessId && <Loading />}
      <ErrorAlert error={scope.scope.error ?? (view === 'rules' ? rules.error : unmatched.error) ?? toggle.error} />

      {view === 'rules' && !archived && !unusedOnly && !!rules.data?.unused && (
        <Alert severity="info" sx={{ mb: 2 }} action={<Button size="small" onClick={() => setParam('kullanilmayan', '1')}>Göster</Button>}>
          {rules.data.unused} eşleşme {rules.data.unusedDays ?? 90} günden uzun süredir hiçbir faturada kullanılmadı; arşive almayı düşünün.
        </Alert>
      )}
      {view === 'rules' && unusedOnly && canEdit && !!rules.data?.items.length && (
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ flex: 1 }}>
            Bu eşleşmeler {rules.data.unusedDays ?? 90} günden uzun süredir hiçbir faturada kullanılmadı.
          </Typography>
          <Button variant="outlined" disabled={archiveUnused.isPending} onClick={() => archiveUnused.mutate(rules.data!.items.map((m) => m.id))}>
            Listelenenleri arşivle ({rules.data.items.length})
          </Button>
        </Stack>
      )}
      {view === 'rules' &&
        rules.data &&
        (rules.data.items.length === 0 ? (
          <EmptyState
            title={archived ? 'Arşivde eşleşme yok' : 'Henüz eşleşme yok'}
            text={archived ? undefined : 'Eşlenmemiş satırlar sekmesinden başlayın ya da elle eşleşme ekleyin. Onaylanan alış faturalarındaki stok kartı seçimleri de buraya öğrenilir.'}
          />
        ) : (
          <TableContainer component={Card}>
            <Table data-tour="muh-eslesme-tablo" size="small" aria-label="Eşleşmeler">
              <TableHead>
                <TableRow>
                  <TableCell>Fatura satırı</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Tedarikçi</TableCell>
                  <TableCell>Stok kartı</TableCell>
                  <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                    Kullanım
                  </TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {rules.data.items.map((m) => (
                  <TableRow key={m.id} hover>
                    <TableCell>
                      {ruleText(m)}
                      <Typography variant="caption" color="text.secondary" component="div">
                        {m.source === 'LEARNED' ? 'Onaylanan faturadan öğrenildi' : `Elle eklendi${m.createdByName ? `: ${m.createdByName}` : ''}`}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{m.supplierTaxId ? `${m.supplierName ?? 'Kart yok'} (${m.supplierTaxId})` : 'Bütün tedarikçiler'}</TableCell>
                    <TableCell>
                      {matchSummary(m)}
                      {m.productArchived && (
                        <Box component="span" sx={{ ml: 1 }}>
                          <StatusBadge status="behind" label="Kart arşivde" />
                        </Box>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ ...NUM, display: { xs: 'none', sm: 'table-cell' } }}>
                      {m.useCount}
                      {m.unused && (
                        <Box component="span" sx={{ ml: 1 }}>
                          <StatusBadge status="behind" label="Kullanılmıyor" />
                        </Box>
                      )}
                      {m.lastUsedAt && (
                        <Typography variant="caption" color="text.secondary" component="div">
                          son {fmtDate(m.lastUsedAt.slice(0, 10))}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {canEdit && !m.archivedAt && (
                        <Button
                          size="small"
                          onClick={() =>
                            setEditing({
                              id: m.id,
                              supplierTaxId: m.supplierTaxId ?? '',
                              lineText: m.lineText ?? '',
                              barcode: m.barcode ?? '',
                              supplierCode: m.supplierCode ?? '',
                              productId: m.productId,
                              unitId: m.unitId,
                              multiplier: String(m.multiplier).replace('.', ','),
                            })
                          }
                        >
                          Düzenle
                        </Button>
                      )}
                      <Button size="small" onClick={() => toggle.mutate({ id: m.id, archive: !m.archivedAt })} disabled={toggle.isPending} aria-label={`${ruleText(m)} eşleşmesini ${m.archivedAt ? 'geri al' : 'arşivle'}`}>
                        {m.archivedAt ? 'Geri al' : 'Arşivle'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ))}

      {view === 'unmatched' &&
        unmatched.data &&
        (unmatched.data.items.length === 0 ? (
          <EmptyState title="Eşlenmemiş satır yok" text="Alış faturalarındaki ve gelen e-Faturalardaki bütün kalemler bir stok kartına bağlı." />
        ) : (
          <>
          {canEdit && suggested.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
              <Typography variant="body2" sx={{ flex: 1, minWidth: 200 }}>
                {suggested.length} satır için stok kartı önerisi var. Seçtiklerinizin önerisi tek seferde eşleşme olarak kaydedilir.
              </Typography>
              <Button size="small" onClick={() => setPicked(new Set(pickedItems.length === suggested.length ? [] : suggested.map(keyOf)))}>
                {pickedItems.length === suggested.length ? 'Seçimi kaldır' : 'Önerisi olanların hepsini seç'}
              </Button>
              <Button variant="contained" disabled={!pickedItems.length || accept.isPending} onClick={() => accept.mutate(pickedItems, { onSuccess: () => setPicked(new Set()) })}>
                Seçili önerileri kabul et ({pickedItems.length})
              </Button>
            </Stack>
          )}
          {accept.data && (
            <Alert severity={accept.data.skipped.length ? 'warning' : 'success'} sx={{ mb: 2 }} onClose={() => accept.reset()}>
              {accept.data.created} eşleşme kaydedildi.
              {accept.data.skipped.length ? ` Atlanan: ${accept.data.skipped.map((x) => `${x.name} (${x.reason})`).join(', ')}` : ''}
            </Alert>
          )}
          <ErrorAlert error={accept.error ?? archiveUnused.error} />
          <TableContainer component={Card}>
            <Table size="small" aria-label="Eşlenmemiş satırlar">
              <TableHead>
                <TableRow>
                  {canEdit && <TableCell padding="checkbox" />}
                  <TableCell>Fatura satırı</TableCell>
                  <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>Tedarikçi</TableCell>
                  <TableCell align="right">Geçtiği belge</TableCell>
                  <TableCell>Öneri</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {unmatched.data.items.map((u) => (
                  <TableRow key={`${u.supplierTaxId}|${u.name}`} hover>
                    {canEdit && (
                      <TableCell padding="checkbox">
                        {u.suggestion && (
                          <Checkbox
                            size="small"
                            checked={picked.has(keyOf(u))}
                            onChange={(e) => {
                              const next = new Set(picked);
                              if (e.target.checked) next.add(keyOf(u));
                              else next.delete(keyOf(u));
                              setPicked(next);
                            }}
                            inputProps={{ 'aria-label': `${u.name} önerisini seç` }}
                          />
                        )}
                      </TableCell>
                    )}
                    <TableCell>
                      {u.name}
                      <Typography variant="caption" color="text.secondary" component="div">
                        son {fmtDate(u.lastDate.slice(0, 10))}
                        {u.barcode ? ` · barkod ${u.barcode}` : ''}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{u.supplierName ?? '–'}</TableCell>
                    <TableCell align="right" sx={NUM}>
                      {u.count}
                    </TableCell>
                    <TableCell>{u.suggestion ? `${u.suggestion.productName} (${u.suggestion.unitName})` : '–'}</TableCell>
                    <TableCell align="right">
                      {canEdit && (
                        <Button size="small" onClick={() => setEditing(fromUnmatched(u))} aria-label={`${u.name} satırını eşle`}>
                          {u.suggestion ? 'Öneriyle eşle' : 'Eşle'}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          </>
        ))}

      {editing && businessId && <MatchDialog businessId={businessId} initial={editing} onClose={() => setEditing(null)} />}
    </>
  );
}
