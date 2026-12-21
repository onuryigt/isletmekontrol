/**
 * Üretim reçeteleri (yarı mamul): kategoriye göre gruplu liste, kategori ve
 * seferlik süre ayarı, rota (adımlar), sürüm geçmişi, sürüm önerisi ve dört gözle onay/ret;
 * onay bekleyen sürümler listesi.
 */
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Link,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { Fragment, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import {
  fmtMinutes,
  type PendingVersion,
  PRODUCTION_INVALIDATE,
  type ProductionRecipe,
  type RecipeVersion,
  usePendingVersions,
  useProductionCategories,
  useProductionLines,
  useProductionRecipes,
  useVersions,
  type VersionList,
} from '../../../lib/production';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty, parseQty, useProductLookup } from '../../../lib/stock';
import { Filters, numCell, QtyField, ReasonDialog, SearchField, useUrlParam } from '../stock/common';
import { type LineDraft, LinesEditor, linesOut, newLine, newStep, sameSteps, type StepDraft, StepsEditor, StepsList, stepsOut, stepsTotal } from './parts';

export const FOUR_EYES_HINT = 'Öneren kişi onaylayamaz; ikinci bir yetkili karar vermeli.';

const NO_CATEGORY = 'yok';

export function RecipesTab({ businessId }: { businessId: string | undefined }) {
  const recipes = useProductionRecipes(businessId);
  const categories = useProductionCategories(businessId);
  const [cat, setCat] = useUrlParam('kategori');
  const [q, setQ] = useState('');
  const [settings, setSettings] = useState<ProductionRecipe | null>(null);
  const [route, setRoute] = useState<ProductionRecipe | null>(null);
  const [versions, setVersions] = useUrlParam('recete');
  const data = recipes.data;
  const text = q.trim().toLocaleLowerCase('tr');
  const rows = (data?.items ?? []).filter((r) => (!cat ? true : cat === NO_CATEGORY ? !r.category : r.category?.id === cat) && (!text || r.name.toLocaleLowerCase('tr').includes(text) || r.productName.toLocaleLowerCase('tr').includes(text)));
  const groups = useMemo(() => {
    const m = new Map<string, { name: string; items: ProductionRecipe[] }>();
    for (const r of rows) {
      const key = r.category?.id ?? NO_CATEGORY;
      const g = m.get(key) ?? { name: r.category?.name ?? 'Kategorisiz', items: [] };
      g.items.push(r);
      m.set(key, g);
    }
    return [...m.entries()].sort(([a, x], [b, y]) => (a === NO_CATEGORY ? 1 : b === NO_CATEGORY ? -1 : x.name.localeCompare(y.name, 'tr')));
  }, [rows]);
  const seesCost = rows.some((r) => r.unitCost !== null);

  return (
    <>
      <Filters>
        <TextField select size="small" label="Kategori" value={cat} onChange={(e) => setCat(e.target.value)} sx={{ minWidth: 180 }}>
          <MenuItem value="">Bütün kategoriler</MenuItem>
          {(categories.data?.items ?? []).map((c) => (
            <MenuItem key={c.id} value={c.id}>
              {c.name}
            </MenuItem>
          ))}
          <MenuItem value={NO_CATEGORY}>Kategorisiz</MenuItem>
        </TextField>
        <SearchField value={q} onChange={setQ} placeholder="Reçete ya da ürün adı" />
      </Filters>
      {recipes.isPending ? (
        <Loading rows={4} />
      ) : recipes.isError ? (
        <ErrorAlert error={recipes.error} onRetry={() => recipes.refetch()} />
      ) : !data || data.items.length === 0 ? (
        <EmptyState title="Üretim reçetesi yok" text="Üretim, yarı mamul reçeteleriyle yapılır. Stok ▸ Reçeteler ekranından yarı mamul reçetesi yazın." />
      ) : rows.length === 0 ? (
        <EmptyState title="Bu süzgece uyan reçete yok" />
      ) : (
        <TableContainer component={Card} sx={{ overflowX: 'auto' }}>
          <Table size="small" aria-label="Üretim reçeteleri">
            <TableHead>
              <TableRow>
                <TableCell>Reçete</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  Verim
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  Seferlik süre
                </TableCell>
                <TableCell>Sürüm</TableCell>
                {seesCost && (
                  <TableCell align="right" sx={{ display: { xs: 'none', md: 'table-cell' } }}>
                    Birim maliyet
                  </TableCell>
                )}
                <TableCell align="right">İşlem</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {groups.map(([key, g]) => (
                <Fragment key={key}>
                  <TableRow>
                    <TableCell colSpan={6} sx={{ bgcolor: 'action.hover', fontWeight: 600 }}>
                      {g.name} ({g.items.length})
                    </TableCell>
                  </TableRow>
                  {g.items.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link component="button" type="button" underline="hover" onClick={() => setVersions(r.id)} aria-label={`${r.name} sürümleri`} sx={{ textAlign: 'left' }}>
                          {r.name}
                        </Link>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {r.lineCount} malzeme
                          <Box component="span" sx={{ display: { sm: 'none' } }}>
                            {' '}
                            · verim {fmtQty(r.yieldQuantity)} {r.unit} · {routeLabel(r)}
                          </Box>
                        </Typography>
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                        {fmtQty(r.yieldQuantity)} {r.unit}
                      </TableCell>
                      <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', sm: 'table-cell' } }}>
                        {routeLabel(r)}
                      </TableCell>
                      <TableCell>
                        <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
                          {r.versionNo !== null ? <Chip size="small" variant="outlined" label={`${r.versionNo}. sürüm`} /> : <Typography variant="body2" color="text.secondary">–</Typography>}
                          {r.pendingVersionNo !== null && <Chip size="small" color="warning" label={`${r.pendingVersionNo}. sürüm onayda`} />}
                        </Stack>
                      </TableCell>
                      {seesCost && (
                        <TableCell align="right" sx={{ ...numCell, display: { xs: 'none', md: 'table-cell' } }}>
                          {r.unitCost === null ? '–' : fmtMoney(r.unitCost)}
                          {r.costIncomplete && (
                            <Typography variant="caption" color="warning.main" display="block">
                              eksik
                            </Typography>
                          )}
                        </TableCell>
                      )}
                      <TableCell align="right">
                        {data.canManage && (
                          <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                            <Button size="small" onClick={() => setRoute(r)} aria-label={`${r.name} rotası`}>
                              Rota
                            </Button>
                            <Button size="small" onClick={() => setSettings(r)} aria-label={`${r.name} ayarları`}>
                              Ayarlar
                            </Button>
                          </Stack>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {settings && businessId && <SettingsDialog recipe={settings} businessId={businessId} onClose={() => setSettings(null)} />}
      {route && businessId && (
        <RouteDialog
          recipe={route}
          businessId={businessId}
          onClose={() => setRoute(null)}
          onVersions={() => {
            setRoute(null);
            setVersions(route.id);
          }}
        />
      )}
      {versions && businessId && <VersionsDialog recipeId={versions} businessId={businessId} onClose={() => setVersions('')} />}
    </>
  );
}

/** Liste hücresi: adımlıysa adım sayısı ve sefer süresi, değilse seferlik süre. */
export function routeLabel(r: Pick<ProductionRecipe, 'stepCount' | 'routeMinutes' | 'batchMinutes'>): string {
  if (r.stepCount > 0) return `${r.stepCount} adım · ${fmtMinutes(r.routeMinutes)}`;
  return r.batchMinutes ? fmtMinutes(r.batchMinutes) : 'Girilmemiş';
}

/**
 * Rota: reçetenin sıralı adımları. Sürümle yönetilen reçetede adımlar
 * yalnız sürüm önerisiyle değişir; burada salt okunur gösterilir.
 */
function RouteDialog({ recipe, businessId, onClose, onVersions }: { recipe: ProductionRecipe; businessId: string; onClose(): void; onVersions(): void }) {
  const q = useVersions(recipe.id);
  const lines = useProductionLines({ businessId }, !recipe.versioned);
  const [steps, setSteps] = useState<StepDraft[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.put(`/production/recipes/${recipe.id}/steps`, body), PRODUCTION_INVALIDATE);
  const current = q.data?.recipe.steps ?? [];
  const draft = steps ?? (q.data ? current.map((st) => newStep(st)) : []);
  const out = stepsOut(draft);
  const submit = () => {
    if (typeof out === 'string') return setError(out);
    setError(null);
    save.mutate({ steps: out }, { onSuccess: onClose });
  };
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{recipe.name}: rota</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : recipe.versioned ? (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Alert severity="info">Bu reçete sürümle yönetiliyor; adımlar da sürüm önerisiyle ve ikinci bir yetkilinin onayıyla değişir.</Alert>
            <StepsList steps={current} />
          </Stack>
        ) : (
          <Stack spacing={1.5} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Adımlar sırayla yapılır. Süre bir sefer ({fmtQty(recipe.yieldQuantity)} {recipe.unit}) içindir; hazırlık iş emri başına bir kez eklenir. Hat seçilen adım o hattın kapasitesinden düşer, hatsız adım iş emrinin hattından.
            </Typography>
            {lines.isError && <ErrorAlert error={lines.error} onRetry={() => lines.refetch()} />}
            <StepsEditor steps={draft} onChange={setSteps} lines={lines.data?.items ?? []} />
            {typeof out !== 'string' && out.length > 0 && (
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                Bir sefer: {fmtMinutes(stepsTotal(out))}
              </Typography>
            )}
            {error && <Alert severity="error">{error}</Alert>}
            <ErrorAlert error={save.error} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {recipe.versioned && <Button onClick={onVersions}>Sürümlere git</Button>}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>{recipe.versioned ? 'Kapat' : 'Vazgeç'}</Button>
        {!recipe.versioned && (
          <Button variant="contained" onClick={submit} disabled={save.isPending || q.isPending}>
            Kaydet
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function SettingsDialog({ recipe, businessId, onClose }: { recipe: ProductionRecipe; businessId: string; onClose(): void }) {
  const categories = useProductionCategories(businessId);
  const [categoryId, setCategoryId] = useState(recipe.category?.id ?? '');
  const [minutes, setMinutes] = useState(recipe.batchMinutes ? String(recipe.batchMinutes) : '');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.patch(`/production/recipes/${recipe.id}`, body), PRODUCTION_INVALIDATE);
  const submit = () => {
    const m = minutes.trim() ? Number(minutes) : null;
    if (m !== null && (!Number.isInteger(m) || m < 1 || m > 10080)) return setError('Süreyi 1–10080 arasında tam dakika olarak girin.');
    setError(null);
    save.mutate({ categoryId: categoryId || null, batchMinutes: m }, { onSuccess: onClose });
  };
  const options = (categories.data?.items ?? []).filter((c) => !c.archived || c.id === recipe.category?.id);
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{recipe.name}: ayarlar</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField select size="small" label="Kategori" value={options.some((c) => c.id === categoryId) ? categoryId : ''} onChange={(e) => setCategoryId(e.target.value)} fullWidth>
            <MenuItem value="">Kategorisiz</MenuItem>
            {options.map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            label="Seferlik hazırlık süresi (dakika)"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
            helperText={`Bir seferde ${fmtQty(recipe.yieldQuantity)} ${recipe.unit} üretimin süresi; hat kapasitesi bununla hesaplanır.`}
            fullWidth
            slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }}
          />
          {error && <Alert severity="error">{error}</Alert>}
          <ErrorAlert error={save.error} />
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

// ---------------------------------------------------------------------------
// Sürümler
// ---------------------------------------------------------------------------

function VersionCard({ v, canApprove, onApprove, onReject }: { v: RecipeVersion; canApprove: boolean; onApprove(): void; onReject(): void }) {
  const tone = v.status === 'APPROVED' ? 'success' : v.status === 'PENDING' ? 'warning' : v.status === 'REJECTED' ? 'error' : 'default';
  return (
    <Card variant="outlined" sx={{ p: 1.5 }} aria-label={`${v.versionNo}. sürüm`} role="group">
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Typography variant="subtitle2">{v.versionNo}. sürüm</Typography>
        <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={v.statusLabel} />
        <Typography variant="caption" color="text.secondary">
          verim {fmtQty(v.yieldQuantity)} · {fmtMinutes(v.batchMinutes)}
        </Typography>
      </Stack>
      <Typography variant="body2" sx={{ mt: 0.5 }}>
        {v.changeNote}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {v.lines.map((l) => `${l.productName} ${fmtQty(l.quantity)} ${l.unit}`).join(' · ')}
      </Typography>
      {v.steps && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
          Rota: {v.steps.length ? v.steps.map((st) => `${st.stepNo}. ${st.name} ${fmtMinutes(st.minutes)}`).join(' → ') : 'adımsız'}
        </Typography>
      )}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
        Öneren: {v.submittedByName ?? '–'} · {fmtDateTime(v.submittedAt)}
        {v.decidedAt && ` · Karar: ${v.decidedByName ?? '–'} · ${fmtDateTime(v.decidedAt)}`}
        {v.decisionNote ? ` · ${v.decisionNote}` : ''}
      </Typography>
      {v.status === 'PENDING' && v.canDecide && (
        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
          <Button size="small" variant="contained" onClick={onApprove}>
            Onayla
          </Button>
          <Button size="small" color="error" variant="outlined" onClick={onReject}>
            Reddet
          </Button>
        </Stack>
      )}
      {v.status === 'PENDING' && !v.canDecide && (v.submittedByMe || canApprove) && (
        <Alert severity="info" sx={{ mt: 1 }}>
          {v.submittedByMe ? FOUR_EYES_HINT : 'Bu sürüme karar veremezsiniz.'}
        </Alert>
      )}
    </Card>
  );
}

function VersionsDialog({ recipeId, businessId, onClose }: { recipeId: string; businessId: string; onClose(): void }) {
  const q = useVersions(recipeId);
  const d = q.data;
  const [proposing, setProposing] = useState(false);
  const [rejecting, setRejecting] = useState<RecipeVersion | null>(null);
  const decide = useDecide();
  const pending = d?.items.find((v) => v.status === 'PENDING');
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{d ? `${d.recipe.name}: sürümler` : 'Reçete sürümleri'}</DialogTitle>
      <DialogContent>
        {q.isPending ? (
          <Loading rows={3} />
        ) : q.isError || !d ? (
          <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
        ) : proposing ? (
          <ProposeForm d={d} businessId={businessId} onDone={() => setProposing(false)} />
        ) : (
          <Stack spacing={1.5}>
            <Typography variant="body2" color="text.secondary">
              Geçerli reçete: verim {fmtQty(d.recipe.yieldQuantity)}, {fmtMinutes(d.recipe.batchMinutes)} · {d.recipe.lines.map((l) => `${l.productName} ${fmtQty(l.quantity)} ${l.unit}`).join(' · ') || 'malzeme yok'}
            </Typography>
            <StepsList steps={d.recipe.steps} label="Geçerli rota" />
            <ErrorAlert error={decide.error} />
            {d.items.length === 0 ? (
              <Alert severity="info">Bu reçetenin sürüm geçmişi yok. İlk değişiklik önerisinde mevcut içerik 1. sürüm olarak kaydedilir.</Alert>
            ) : (
              d.items.map((v) => <VersionCard key={v.id} v={v} canApprove={d.canApprove} onApprove={() => decide.mutate({ id: v.id, action: 'approve', body: {} })} onReject={() => setRejecting(v)} />)
            )}
          </Stack>
        )}
      </DialogContent>
      {!proposing && (
        <DialogActions>
          {d?.canPropose && (
            <Button variant="outlined" onClick={() => setProposing(true)} disabled={!!pending} title={pending ? 'Önce bekleyen sürüm için karar verilmeli' : undefined}>
              Değişiklik öner
            </Button>
          )}
          <Box sx={{ flex: 1 }} />
          <Button onClick={onClose}>Kapat</Button>
        </DialogActions>
      )}
      {rejecting && (
        <ReasonDialog
          title={`${rejecting.versionNo}. sürüm reddedilsin mi?`}
          text="Reddedilen sürüm reçeteye yazılmaz; öneren kişi gerekçeyi görür."
          confirmLabel="Reddet"
          busy={decide.isPending}
          error={decide.error}
          onClose={() => setRejecting(null)}
          onConfirm={(note) => decide.mutate({ id: rejecting.id, action: 'reject', body: { note } }, { onSuccess: () => setRejecting(null) })}
        />
      )}
    </Dialog>
  );
}

function useDecide() {
  return useAccountMutation((api, v: { id: string; action: 'approve' | 'reject'; body: Record<string, unknown> }) => api.post(`/production/versions/${v.id}/${v.action}`, v.body), PRODUCTION_INVALIDATE);
}

function ProposeForm({ d, businessId, onDone }: { d: VersionList; businessId: string; onDone(): void }) {
  const lookup = useProductLookup(businessId);
  const products = lookup.data?.items ?? [];
  const units = lookup.data?.units ?? [];
  const [yieldQty, setYield] = useState(String(d.recipe.yieldQuantity).replace('.', ','));
  const [minutes, setMinutes] = useState(d.recipe.batchMinutes ? String(d.recipe.batchMinutes) : '');
  const [lines, setLines] = useState<LineDraft[]>(() => (d.recipe.lines.length ? d.recipe.lines.map((l) => newLine(l)) : [newLine()]));
  const [steps, setSteps] = useState<StepDraft[]>(() => d.recipe.steps.map((st) => newStep(st)));
  const prodLines = useProductionLines({ businessId });
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const save = useAccountMutation((api, body: Record<string, unknown>) => api.post<VersionList>(`/production/recipes/${d.recipe.id}/versions`, body), PRODUCTION_INVALIDATE);
  const submit = () => {
    const y = parseQty(yieldQty);
    if (!y || y <= 0) return setError('Verimi sıfırdan büyük bir sayı olarak girin.');
    const m = minutes.trim() ? Number(minutes) : null;
    if (m !== null && (!Number.isInteger(m) || m < 1 || m > 10080)) return setError('Süreyi 1–10080 arasında tam dakika olarak girin.');
    const out = linesOut(lines, products);
    if (typeof out === 'string') return setError(out);
    const st = stepsOut(steps);
    if (typeof st === 'string') return setError(st);
    if (note.trim().length < 3) return setError('Değişikliğin nedenini yazın (en az 3 karakter).');
    setError(null);
    // Adımlar değişmediyse gönderilmez: sürüm adımlara dokunmaz.
    save.mutate({ yieldQuantity: y, batchMinutes: m, lines: out, ...(sameSteps(st, d.recipe.steps) ? {} : { steps: st }), note: note.trim() }, { onSuccess: onDone });
  };
  return (
    <Stack spacing={2} sx={{ mt: 1 }} role="group" aria-label="Sürüm önerisi">
      <Alert severity="info">Öneri onaylanana kadar reçete değişmez. {FOUR_EYES_HINT}</Alert>
      {lookup.isPending ? (
        <Loading rows={2} />
      ) : lookup.isError ? (
        <ErrorAlert error={lookup.error} onRetry={() => lookup.refetch()} />
      ) : (
        <>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: '1fr 1fr' }}>
            <QtyField label="Verim" value={yieldQty} onChange={setYield} required fullWidth />
            <TextField size="small" label="Seferlik süre (dakika)" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 5 } }} />
          </Box>
          <LinesEditor lines={lines} onChange={setLines} products={products} units={units} />
          <Typography variant="subtitle2">Rota (adımlar)</Typography>
          <StepsEditor steps={steps} onChange={setSteps} lines={prodLines.data?.items ?? []} />
        </>
      )}
      <TextField size="small" label="Değişikliğin nedeni" value={note} onChange={(e) => setNote(e.target.value)} required fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
      {error && <Alert severity="error">{error}</Alert>}
      <ErrorAlert error={save.error} />
      <Divider />
      <Stack direction="row" spacing={1} justifyContent="flex-end">
        <Button onClick={onDone}>Vazgeç</Button>
        <Button variant="contained" onClick={submit} disabled={save.isPending || lookup.isPending}>
          Onaya gönder
        </Button>
      </Stack>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Onay bekleyenler
// ---------------------------------------------------------------------------

export function PendingTab({ businessId, canApprove }: { businessId: string | undefined; canApprove: boolean }) {
  const q = usePendingVersions(businessId);
  const decide = useDecide();
  const [rejecting, setRejecting] = useState<PendingVersion | null>(null);
  const [, setParams] = useSearchParams();
  const openRecipe = (id: string) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('sekme', 'receteler');
        next.set('recete', id);
        return next;
      },
      { replace: true },
    );
  const items = q.data?.items ?? [];
  return (
    <>
      <ErrorAlert error={decide.error} />
      {q.isPending ? (
        <Loading rows={3} />
      ) : q.isError ? (
        <ErrorAlert error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="Onay bekleyen sürüm yok" text="Reçete değişikliği önerildiğinde burada görünür; öneren kişi dışında bir yetkili onaylar." />
      ) : (
        <Stack spacing={1.5}>
          {items.map((v) => (
            <Card key={v.id} variant="outlined" sx={{ p: 1.5 }} role="group" aria-label={`${v.recipeName} ${v.versionNo}. sürüm`}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} justifyContent="space-between" alignItems={{ sm: 'center' }}>
                <Box>
                  <Link component="button" type="button" underline="hover" onClick={() => openRecipe(v.recipeId)}>
                    {v.recipeName} · {v.versionNo}. sürüm
                  </Link>
                  <Typography variant="body2">{v.changeNote}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    Öneren: {v.submittedByName ?? '–'} · {fmtDateTime(v.submittedAt)}
                  </Typography>
                </Box>
                {v.canDecide ? (
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="contained" onClick={() => decide.mutate({ id: v.id, action: 'approve', body: {} })} disabled={decide.isPending}>
                      Onayla
                    </Button>
                    <Button size="small" color="error" variant="outlined" onClick={() => setRejecting(v)}>
                      Reddet
                    </Button>
                  </Stack>
                ) : canApprove ? (
                  <Typography variant="caption" color="text.secondary">
                    {FOUR_EYES_HINT}
                  </Typography>
                ) : null}
              </Stack>
            </Card>
          ))}
        </Stack>
      )}
      {rejecting && (
        <ReasonDialog
          title={`${rejecting.recipeName}: ${rejecting.versionNo}. sürüm reddedilsin mi?`}
          text="Reddedilen sürüm reçeteye yazılmaz."
          confirmLabel="Reddet"
          busy={decide.isPending}
          error={decide.error}
          onClose={() => setRejecting(null)}
          onConfirm={(note) => decide.mutate({ id: rejecting.id, action: 'reject', body: { note } }, { onSuccess: () => setRejecting(null) })}
        />
      )}
    </>
  );
}
