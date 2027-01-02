/**
 * Salon ve masalar (POS-3): şubenin bölümleri (Salon, Bahçe, Teras…) ve her
 * bölümün masa krokisi. Bölümler sürükleyerek ya da klavyeyle sıralanır,
 * arşivlenip geri alınır. Seçili bölümde kroki tasarımcısı, satış ekranında
 * kroki/liste seçimi ve bölüme özel renk zamanlayıcısı vardır.
 */
import AddIcon from '@mui/icons-material/Add';
import TourIcon from '@mui/icons-material/TourOutlined';
import { MenuItem } from '@mui/material';
import {
  Alert,
  Box,
  Button,
  Card,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { type FormEvent, useCallback, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { type AreaAdmin, type ColorRule, type FloorPlanAdmin, GRID_PRESETS } from '../../../lib/posFloor';
import { POS_FLOOR_INVALIDATE, usePosFloorPlan } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { ColorRulesEditor, RulesPreview } from './ColorRulesEditor';
import { BranchPicker, NoUnits, usePosBranch } from './common';
import { FloorDesigner } from './FloorDesigner';
import { useLeaveGuard } from './leaveGuard';
import { AreaTables } from './AreaTables';
import { startTour } from '../../../components/shell/events';
import { COLOR_BASE_LABEL, type ColorBase } from '../../../lib/posFloor';
import { colorRulesProblem, rulesText, sortRules } from './settingsLayers';
import { BulkTablesDialog, SetupBatchesDialog } from './SetupBulk';
import { draggingSx, useSortable } from './Sortable';
import { currentLocale, t as translate } from '../../../i18n';

export function PosFloorPage() {
  const { units, branch, setBranchId } = usePosBranch();
  const plan = usePosFloorPlan(branch?.id);
  const [picked, setPicked] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [bulk, setBulk] = useState<'add' | 'undo' | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const leave = useLeaveGuard(dirty, translate('Krokide kaydedilmemiş değişiklikler var. Çıkarsanız bu değişiklikler kaybolur.'));
  const onDirtyChange = useCallback((d: boolean) => setDirty(d), []);

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;

  const data = plan.data && plan.data.branch.id === branch?.id ? plan.data : undefined;
  const areas = data?.areas ?? [];
  const active = areas.filter((a) => !a.archived);
  const archived = areas.filter((a) => a.archived);
  const current = active.find((a) => a.id === picked) ?? active[0];

  return (
    <>
      <PageHeader
        title={translate('Salon ve masalar')}
        subtitle={translate('Bölümler ve masa krokisi. Satış ekranında masalar burada çizdiğiniz yerde görünür.')}
        action={
          branch && (
            <Stack direction="row" spacing={1} sx={{ flexShrink: 0, '& .MuiButton-root': { whiteSpace: 'nowrap' } }}>
              {/* D3-5: üç adımlık salon turu (bölüm ekle → masa ekle → kroki kaydet). */}
              <Button color="inherit" startIcon={<TourIcon />} onClick={() => startTour('salon')}>
                {translate('Rehber · 3 adım')}
              </Button>
              <Button variant="outlined" startIcon={<AddIcon />} onClick={() => setAdding(true)} data-tour="salon-add-area">
                {translate('Bölüm ekle')}
              </Button>
            </Stack>
          )
        }
      />
      {!branch ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
            <BranchPicker branches={units.branches} value={branch.id} onChange={(id) => leave.guard(() => { setBranchId(id); setPicked(null); setAdded(null); })} />
          </Stack>
          {data && !plan.isError && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
              <Button sx={{ minHeight: 44 }} variant="outlined" disabled={dirty} onClick={() => setBulk('add')}>
                {translate('Bütün bölümlere masa aç')}
              </Button>
              <Button sx={{ minHeight: 44 }} disabled={dirty} onClick={() => setBulk('undo')}>
                {translate('Toplu eklemeyi geri al')}
              </Button>
            </Stack>
          )}
          {added !== null && (
            <Alert severity="success" sx={{ mb: 2 }} onClose={() => setAdded(null)}>
              {translate('Eklenen masa: {n}. Yerlerini krokide değiştirebilirsiniz.', { n: added })}
            </Alert>
          )}
          {plan.isError && <ErrorAlert error={plan.error} />}
          {!data ? (
            !plan.isError && <Loading label={translate('Salon yükleniyor')} />
          ) : active.length === 0 && archived.length === 0 ? (
            <EmptyState
              title={translate('İlk bölümü ekleyin')}
              text={translate('{ad} şubesinde henüz bölüm yok. Salon, Bahçe, Teras gibi bölümler ekleyip masaları krokiye yerleştirin.', { ad: branch.name })}
              action={
                <Button variant="contained" startIcon={<AddIcon />} onClick={() => setAdding(true)}>
                  {translate('Bölüm ekle')}
                </Button>
              }
            />
          ) : (
            // Yeniden okuma başarısızsa taslağı ve belirsiz toplu ekleme uyarısını koru.
            <Stack sx={{ display: plan.isError ? 'none' : 'flex' }} direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems="flex-start">
              <AreaList
                branchId={branch.id}
                active={active}
                archived={archived}
                currentId={current?.id}
                showArchived={showArchived}
                onShowArchived={setShowArchived}
                onPick={(id) => {
                  if (id !== current?.id) leave.guard(() => setPicked(id));
                }}
              />
              <Box sx={{ flex: 1, minWidth: 0, width: '100%' }}>
                {current ? (
                  <AreaPanel key={current.id} area={current} plan={data} onDirtyChange={onDirtyChange} dirty={dirty} />
                ) : (
                  <EmptyState title={translate('Etkin bölüm yok')} text={translate('Bütün bölümler arşivde. Arşivden bir bölümü geri alın ya da yeni bölüm ekleyin.')} />
                )}
              </Box>
            </Stack>
          )}
        </>
      )}
      {adding && branch && (
        <AreaDialog
          branchId={branch.id}
          onClose={() => setAdding(false)}
          onCreated={(a) => {
            setAdding(false);
            leave.guard(() => setPicked(a.id));
          }}
        />
      )}
      {bulk === 'add' && branch && (
        <BulkTablesDialog
          branchId={branch.id}
          branchName={branch.name}
          areas={active.map((a) => ({ name: a.name, tables: a.tables.length }))}
          onClose={() => setBulk(null)}
          onDone={(n) => {
            setBulk(null);
            setAdded(n);
          }}
        />
      )}
      {bulk === 'undo' && branch && <SetupBatchesDialog branchId={branch.id} kind="TABLES" onClose={() => setBulk(null)} />}
      {leave.dialog}
    </>
  );
}

// ---- Bölüm listesi ----

function AreaList(props: {
  branchId: string;
  active: AreaAdmin[];
  archived: AreaAdmin[];
  currentId: string | undefined;
  showArchived: boolean;
  onShowArchived(v: boolean): void;
  onPick(id: string): void;
}) {
  const ds = useDs();
  const reorder = useAccountMutation((api, ids: string[]) => api.put('/pos/areas/order', { branchId: props.branchId, ids }), POS_FLOOR_INVALIDATE);
  const restore = useAccountMutation((api, id: string) => api.patch(`/pos/areas/${id}`, { archived: false }), POS_FLOOR_INVALIDATE);
  const sort = useSortable<AreaAdmin>({ items: props.active, getId: (a) => a.id, getLabel: (a) => a.name, onReorder: (ids) => reorder.mutateAsync(ids) });
  return (
    <Card variant="outlined" component="nav" aria-label={translate('Bölümler|salon')} sx={{ p: 1.5, width: { xs: '100%', md: 260 }, flexShrink: 0 }}>
      <Typography component="h2" sx={{ fontSize: 15, fontWeight: 600, px: 0.5, mb: 1 }}>
        {translate('Bölümler ({adet})', { adet: props.active.length })}
      </Typography>
      {sort.live}
      <ErrorAlert error={reorder.error ?? restore.error} />
      {props.active.length === 0 ? (
        <Typography sx={{ fontSize: 13, color: ds.ink2, px: 0.5 }}>{translate('Etkin bölüm yok.')}</Typography>
      ) : (
        <Stack component="ul" spacing={0.5} aria-label={translate('Etkin bölümler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {sort.ordered.map((a) => {
            const on = a.id === props.currentId;
            return (
              <Box key={a.id} component="li" {...sort.rowProps(a)} sx={{ display: 'flex', alignItems: 'center', borderRadius: 2, bgcolor: on ? ds.accentSoft : 'transparent', ...draggingSx }}>
                {props.active.length > 1 && sort.handle(a)}
                <Box
                  component="button"
                  type="button"
                  aria-current={on ? 'true' : undefined}
                  onClick={() => props.onPick(a.id)}
                  sx={{
                    flex: 1,
                    minHeight: 44,
                    textAlign: 'left',
                    border: 0,
                    bgcolor: 'transparent',
                    color: 'inherit',
                    font: 'inherit',
                    cursor: 'pointer',
                    px: 1,
                    borderRadius: 2,
                    '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 1 },
                  }}
                >
                  <Typography component="span" sx={{ display: 'block', fontWeight: on ? 600 : 500, fontSize: 14 }}>
                    {a.name}
                  </Typography>
                  <Typography component="span" sx={{ display: 'block', fontSize: 12, color: ds.ink3 }}>
                    {translate('{adet} masa', { adet: a.tables.length })}{a.tables.some((t) => t.openTickets) ? translate(' · {adisyon} açık adisyon', { adisyon: a.tables.reduce((s, t) => s + t.openTickets, 0) }) : ''}
                  </Typography>
                </Box>
              </Box>
            );
          })}
        </Stack>
      )}
      {props.archived.length > 0 && (
        <Box sx={{ mt: 1.5, pt: 1, borderTop: `1px solid ${ds.line}` }}>
          <FormControlLabel control={<Switch size="small" checked={props.showArchived} onChange={(e) => props.onShowArchived(e.target.checked)} />} label={translate('Arşivdekiler ({adet})', { adet: props.archived.length })} sx={{ ml: 0 }} />
          {props.showArchived && (
            <Stack component="ul" spacing={0.5} aria-label={translate('Arşivdeki bölümler')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {props.archived.map((a) => (
                <Stack key={a.id} component="li" direction="row" alignItems="center" justifyContent="space-between" sx={{ px: 1 }}>
                  <Typography sx={{ fontSize: 14, color: ds.ink2 }}>{a.name}</Typography>
                  <Button size="small" disabled={restore.isPending} onClick={() => restore.mutate(a.id)} aria-label={translate('{ad} bölümünü arşivden geri al', { ad: a.name })}>
                    {translate('Geri al|arşiv')}
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Card>
  );
}

// ---- Seçili bölüm ----

function AreaPanel({ area, plan, onDirtyChange, dirty }: { area: AreaAdmin; plan: FloorPlanAdmin; onDirtyChange(d: boolean): void; dirty: boolean }) {
  const ds = useDs();
  const [renaming, setRenaming] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const patch = useAccountMutation((api, body: object) => api.patch<AreaAdmin>(`/pos/areas/${area.id}`, body), POS_FLOOR_INVALIDATE);
  const archive = useAccountMutation((api, body: object) => api.patch<AreaAdmin>(`/pos/areas/${area.id}`, body), POS_FLOOR_INVALIDATE);
  return (
    <Stack spacing={2}>
      <SectionCard
        title={area.name}
        subtitle={area.updatedByName ? translate('Son değişiklik: {updatedByName}', { updatedByName: area.updatedByName }) : undefined}
        action={
          <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap justifyContent="flex-end">
            <Button size="small" startIcon={<TourIcon/>} onClick={() => startTour('salon-bolum')}>{translate('Bölüm rehberi · 3 dk')}</Button>
            <Button size="small" onClick={() => setRenaming(true)} aria-label={translate('{ad} bölümünün adını değiştir', { ad: area.name })}>
              {translate('Adını değiştir')}
            </Button>
            <Button size="small" color="error" onClick={() => setArchiving(true)} aria-label={translate('{ad} bölümünü arşivle', { ad: area.name })}>
              {translate('Arşivle')}
            </Button>
          </Stack>
        }
      >
        <ErrorAlert error={patch.error} />
        <Stack direction={{ xs: 'column', lg: 'row' }} spacing={3}>
          <Box sx={{ flex: 1 }}>
            <FormControlLabel
              control={<Switch checked={area.showPlan} disabled={patch.isPending} onChange={(e) => patch.mutate({ showPlan: e.target.checked })} />}
              label={translate('Satış ekranında kroki göster')}
            />
            <Typography sx={{ fontSize: 12, color: ds.ink3 }}>{area.showPlan ? translate('Kasada masa düzeni "Salon planı" seçilince masalar krokideki yerlerinde görünür.') : translate('Kapalı: masalar satış ekranında hep sırayla görünür.')}</Typography>
            <AreaColorBase area={area} fallback={plan.defaultColorBase ?? 'LAST_ORDER'} busy={patch.isPending} onSave={(colorBase) => patch.mutate({ colorBase })} />
          </Box>
          <Box sx={{ flex: 1.4 }}>
            <AreaColorRules area={area} defaults={plan.defaultColorRules} busy={patch.isPending} onSave={(colorRules) => patch.mutate({ colorRules })} />
          </Box>
        </Stack>
      </SectionCard>
      <Box data-tour="bolum-masalar"><AreaTables area={area} dirty={dirty} /></Box>
      <SectionCard title={translate('Kroki')} subtitle={translate('{gridCols} sütun × {gridRows} satır', { gridCols: area.gridCols, gridRows: area.gridRows })}>
        <FloorDesigner area={area} onDirtyChange={onDirtyChange} changingPlan={patch.isPending}
          onPlanChange={showPlan => patch.mutate({ showPlan })} />
      </SectionCard>
      {renaming && <RenameAreaDialog area={area} onClose={() => setRenaming(false)} />}
      <ConfirmDialog
        open={archiving}
        title={translate('Bölümü arşivle')}
        text={translate('{ad} arşivlensin mi? Satış ekranında görünmez; masaları ve krokisi silinmez, arşivden geri alınabilir. Açık adisyonu olan bölüm arşivlenemez.', { ad: area.name })}
        confirmLabel={translate('Arşivle')}
        danger
        busy={archive.isPending}
        error={archive.error}
        onClose={() => {
          setArchiving(false);
          archive.reset();
        }}
        onConfirm={() => archive.mutate({ archived: true }, { onSuccess: () => setArchiving(false) })}
      />
    </Stack>
  );
}

/** D3-13: renk zamanlayıcısı neye göre saysın (bölüm; boş: işletme ayarı). */
function AreaColorBase({ area, fallback, busy, onSave }: { area: AreaAdmin; fallback: ColorBase; busy: boolean; onSave(v: ColorBase | null): void }) {
  const ds = useDs();
  return (
    <Box sx={{ mt: 2 }}>
      <TextField
        select
        size="small"
        label={translate('Renk zamanlayıcısı neye göre saysın')}
        value={area.colorBase ?? ''}
        disabled={busy}
        onChange={(e) => onSave((e.target.value || null) as ColorBase | null)}
        sx={{ minWidth: 260 }}
        slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
      >
        <MenuItem value="">{translate('İşletme ayarı ({ayar})', { ayar: translate(COLOR_BASE_LABEL[fallback]).toLocaleLowerCase(currentLocale()) })}</MenuItem>
        <MenuItem value="LAST_ORDER">{translate(COLOR_BASE_LABEL.LAST_ORDER)}</MenuItem>
        <MenuItem value="OPENED">{translate(COLOR_BASE_LABEL.OPENED)}</MenuItem>
      </TextField>
      <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.5 }}>{translate('Son siparişten: masa yeni sipariş verince renk sıfırlanır. Hesap istenen masada renk nötr kalır.')}</Typography>
    </Box>
  );
}

/** Bölümün renk zamanlayıcısı: işletme kuralı (null) ya da bölüme özel kurallar. */
function AreaColorRules({ area, defaults, busy, onSave }: { area: AreaAdmin; defaults: ColorRule[]; busy: boolean; onSave(rules: ColorRule[] | null): void }) {
  const ds = useDs();
  const [own, setOwn] = useState(area.colorRules !== null);
  const [rules, setRules] = useState<ColorRule[]>(area.colorRules ?? defaults);
  const problem = own ? colorRulesProblem(rules) : null;
  const saved = area.colorRules;
  const changed = own ? saved === null || JSON.stringify(sortRules(rules)) !== JSON.stringify(sortRules(saved)) : saved !== null;
  return (
    <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
      <Typography component="legend" sx={{ fontWeight: 600, fontSize: 14 }}>
        {translate('Renk zamanlayıcısı')}
      </Typography>
      <Typography sx={{ fontSize: 12, color: ds.ink3, mb: 1 }}>{translate('Masada geçen süreye göre (sayım tabanı yandaki ayarda) satış ekranındaki kart rengi.')}</Typography>
      <RadioGroup
        value={own ? 'own' : 'business'}
        onChange={(e) => {
          const v = e.target.value === 'own';
          setOwn(v);
          if (v && !rules.length) setRules(defaults);
        }}
      >
        <FormControlLabel value="business" control={<Radio />} label={translate('İşletme kuralını kullan ({rulesText})', { rulesText: rulesText(defaults) })} />
        <FormControlLabel value="own" control={<Radio />} label={translate('Bu bölüme özel kural')} />
      </RadioGroup>
      <Box sx={{ mt: 1 }}>{own ? <ColorRulesEditor value={rules} onChange={setRules} disabled={busy} /> : <RulesPreview rules={defaults} />}</Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
        <Button variant="outlined" disabled={!changed || !!problem || busy} onClick={() => onSave(own ? sortRules(rules) : null)}>
          {translate('Renk kuralını kaydet')}
        </Button>
        {saved === null ? <StatusBadge status="ontrack" label={translate('İşletme kuralı geçerli')} /> : <StatusBadge status="info" label={translate('Bölüme özel')} />}
      </Stack>
    </Box>
  );
}

function RenameAreaDialog({ area, onClose }: { area: AreaAdmin; onClose(): void }) {
  const [name, setName] = useState(area.name);
  const save = useAccountMutation((api, body: object) => api.patch(`/pos/areas/${area.id}`, body), POS_FLOOR_INVALIDATE);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-area-rename">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate({ name: name.trim() }, { onSuccess: onClose });
        }}
        noValidate
      >
        <DialogTitle id="pos-area-rename">{translate('Bölüm adı')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={save.error} />
          <TextField autoFocus fullWidth label={translate('Ad')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 40 } }} sx={{ mt: 1 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={save.isPending || !name.trim()}>
            {translate('Kaydet')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

function AreaDialog({ branchId, onClose, onCreated }: { branchId: string; onClose(): void; onCreated(a: AreaAdmin): void }) {
  const [name, setName] = useState('');
  const [size, setSize] = useState('10x5');
  const create = useAccountMutation((api, body: object) => api.post<AreaAdmin>('/pos/areas', body), POS_FLOOR_INVALIDATE);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const [cols, rows] = size.split('x').map(Number);
    if (name.trim()) create.mutate({ branchId, name: name.trim(), gridCols: cols, gridRows: rows }, { onSuccess: onCreated });
  };
  const presets = GRID_PRESETS.some((p) => p.cols === 10 && p.rows === 5) ? GRID_PRESETS : [{ cols: 10, rows: 5 }, ...GRID_PRESETS];
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} maxWidth="xs" fullWidth aria-labelledby="pos-area-new">
      <form onSubmit={submit} noValidate>
        <DialogTitle id="pos-area-new">{translate('Bölüm ekle')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{translate('Salon, Bahçe, Teras gibi. Masaları ekledikten sonra krokide yerleştirirsiniz.')}</DialogContentText>
          <Stack spacing={2}>
            <TextField autoFocus label={translate('Bölüm adı')} value={name} onChange={(e) => setName(e.target.value)} required slotProps={{ htmlInput: { maxLength: 40 } }} />
            <TextField select label={translate('Izgara (sütun × satır)')} value={size} onChange={(e) => setSize(e.target.value)} slotProps={{ select: { native: true } }} helperText={translate('Sonradan 3–30 arası değiştirilebilir.')}>
              {presets.map((p) => (
                <option key={`${p.cols}x${p.rows}`} value={`${p.cols}x${p.rows}`}>
                  {p.cols} × {p.rows}
                </option>
              ))}
            </TextField>
            <ErrorAlert error={create.error} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={create.isPending || !name.trim()}>
            {translate('Bölümü ekle')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

