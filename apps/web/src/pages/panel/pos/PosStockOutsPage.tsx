/**
 * Tükenen ürünler (POS-3 geriye dönük, D3-8; P1 tükendi yönetimi).
 *
 * Şube görünümü: şubenin bütün kataloğu Ürünler / Seçenekler sekmelerinde,
 * kategori başlıklarıyla ("Kategorisiz" dahil) listelenir; arama ve "yalnız
 * satışa kapalılar" süzgeci vardır. Panelden kapatma sebebiyle satışa kapatılır
 * ya da açılır; değişiklik bütün terminallere anında yansır.
 *
 * Bütün şubeler görünümü: işletmenin yetkili olunan şubelerindeki işaretler,
 * sebebe ve şubeye göre özetlenir (merkez görünümü).
 */
import RemoveShoppingCartOutlinedIcon from '@mui/icons-material/RemoveShoppingCartOutlined';
import SearchIcon from '@mui/icons-material/Search';
import SearchOffOutlinedIcon from '@mui/icons-material/SearchOffOutlined';
import {
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  InputAdornment,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  Tab,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import { useId, useMemo, useState } from 'react';

import { ConfirmDialog, EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { reopenBody, reopenText, type ReopenChoice } from '../../../lib/posMenuUstun';
import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { stockOutWhen } from '../../../lib/posFloor';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { NO_REASON, STOCK_OUT_REASON_CHOICES, stockOutReasonLabel, type StockOutReason } from '../../../lib/stockOutReasons';
import { searchKey } from '../../pos/ui';
import { BranchPicker, NoUnits, usePosBranch } from './common';
import { categoryPath } from '../../../lib/menuTree';
import { t as translate, tx } from '../../../i18n';
import { LostSales } from './LostSales';
import { mark, richText } from './richText';

export interface BranchStockOut {
  id: string;
  kind: 'ITEM' | 'OPTION';
  menuItemId: string | null;
  optionId: string | null;
  name: string;
  remaining: number | null;
  soldOut: boolean;
  reason?: StockOutReason | null;
  setByName: string;
  createdAt: string;
  /** M20: bu anda kendiliğinden satışa açılır. */
  reopenAt?: string | null;
}

export interface StockOutBoard {
  branch: { id: string; name: string; timezone: string };
  categories: { id: string; name: string; parentId: string | null }[];
  items: { id: string; name: string; categoryId: string | null; saleUnit: string; groupIds: string[] }[];
  optionGroups: { id: string; name: string; options: { id: string; name: string }[] }[];
  marks: BranchStockOut[];
}

export interface StockOutSummary {
  business: { id: string; name: string; timezone: string };
  total: number;
  reasons: { reason: StockOutReason | typeof NO_REASON; count: number }[];
  branches: { id: string; name: string; timezone: string; count: number }[];
  items: (BranchStockOut & { branchId: string })[];
}

export const POS_STOCK_OUTS_KEY = 'pos-branch-stock-outs';
export const POS_STOCK_OUT_BOARD_KEY = 'pos-stock-out-board';
export const POS_STOCK_OUT_SUMMARY_KEY = 'pos-stock-out-summary';

const NO_CATEGORY = tx('Kategorisiz');
const INVALIDATE = [POS_STOCK_OUTS_KEY, POS_STOCK_OUT_BOARD_KEY, POS_STOCK_OUT_SUMMARY_KEY];

type Target = { kind: 'ITEM' | 'OPTION'; id: string; name: string; mark?: BranchStockOut; saleUnit?: string };
type SetBody = { branchId: string; out: boolean; reason?: StockOutReason | null; remaining?: number | null; reopenTime?: string | null; reopenTomorrow?: boolean } & ({ menuItemId: string } | { optionId: string });
type Section = { title: string; rows: Target[] };

/** "Kök / Üst / Alt" biçiminde tam kategori yolları (derin ağaçta bütün üstler). */
export function categoryPaths(categories: StockOutBoard['categories']) {
  return new Map(categories.map((c) => [c.id, categoryPath(categories, c.id, ' / ')]));
}

/** Ürünleri kategori yolu başlıkları altında toplar; kategorisizler en sonda. */
export function itemSections(board: StockOutBoard, query: string, onlyOut: boolean): Section[] {
  const key = searchKey(query);
  const paths = categoryPaths(board.categories);
  const marks = new Map(board.marks.filter((m) => m.menuItemId).map((m) => [m.menuItemId!, m]));
  // Başlık sırası kategori sırasını izler.
  const sections = new Map<string, Target[]>(board.categories.map((c) => [paths.get(c.id)!, []]));
  const none: Target[] = [];
  for (const i of board.items) {
    const mark = marks.get(i.id);
    if (onlyOut && !mark) continue;
    if (key && !searchKey(i.name).includes(key)) continue;
    const path = i.categoryId ? paths.get(i.categoryId) : undefined;
    (path ? sections.get(path)! : none).push({ kind: 'ITEM', id: i.id, name: i.name, mark, saleUnit: i.saleUnit });
  }
  const out = [...sections].filter(([, rows]) => rows.length).map(([title, rows]) => ({ title, rows }));
  return none.length ? [...out, { title: translate(NO_CATEGORY), rows: none }] : out;
}

/** Seçenekleri grup başlıkları altında toplar; aramada grup adı da eşleşir. */
export function optionSections(board: StockOutBoard, query: string, onlyOut: boolean): Section[] {
  const key = searchKey(query);
  const marks = new Map(board.marks.filter((m) => m.optionId).map((m) => [m.optionId!, m]));
  return board.optionGroups
    .map((g) => ({
      title: g.name,
      rows: g.options
        .filter((o) => (!onlyOut || marks.has(o.id)) && (!key || searchKey(`${g.name} ${o.name}`).includes(key)))
        .map((o): Target => ({ kind: 'OPTION', id: o.id, name: `${g.name}: ${o.name}`, mark: marks.get(o.id) })),
    }))
    .filter((s) => s.rows.length);
}

export function PosStockOutsPage() {
  const { units, branch, setBranchId } = usePosBranch();
  const [view, setView] = useState<'branch' | 'all'>('branch');

  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const multiBranch = !!branch && units.branches.filter((b) => b.businessId === branch.businessId).length > 1;

  return (
    <>
      <PageHeader title={translate('Tükenen ürünler')} subtitle={translate('Ürün ve seçenekleri satışa kapatın ya da açın; bütün terminallere hemen yansır. Kapatma sebebi malzeme ve tedarik sorunlarını görünür kılar.')} />
      {!branch ? (
        <NoUnits />
      ) : (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2 }} alignItems={{ xs: 'stretch', sm: 'center' }}>
            {multiBranch && (
              <ToggleButtonGroup data-tour="menu-tukenen-gorunum" size="small" exclusive value={view} onChange={(_, v) => v && setView(v)} aria-label={translate('Görünüm|liste')}>
                <ToggleButton value="branch">{translate('Şube')}</ToggleButton>
                <ToggleButton value="all">{translate('Bütün şubeler')}</ToggleButton>
              </ToggleButtonGroup>
            )}
            {view === 'branch' && <BranchPicker branches={units.branches} value={branch.id} onChange={setBranchId} />}
          </Stack>
          {view === 'all' && multiBranch ? <SummaryView businessId={branch.businessId} /> : <BranchView branchId={branch.id} branchName={branch.name} />}
        </>
      )}
    </>
  );
}

function BranchView({ branchId, branchName }: { branchId: string; branchName: string }) {
  const board = useAccountQuery<StockOutBoard>(POS_STOCK_OUT_BOARD_KEY, `/pos/branch-stock-outs/board?branchId=${branchId}`, true, [branchId]);
  const set = useAccountMutation((api, body: SetBody) => api.put('/pos/branch-stock-outs', body), INVALIDATE);
  const [tab, setTab] = useState<'ITEM' | 'OPTION'>('ITEM');
  const [q, setQ] = useState('');
  const [onlyOut, setOnlyOut] = useState(false);
  const [closing, setClosing] = useState<Target | null>(null);
  const [opening, setOpening] = useState<Target | null>(null);
  const query = searchKey(q);
  const data = board.data && board.data.branch.id === branchId ? board.data : undefined;

  const sections = useMemo(() => (!data ? [] : tab === 'ITEM' ? itemSections(data, query, onlyOut) : optionSections(data, query, onlyOut)), [data, tab, query, onlyOut]);
  if (board.isError) return <ErrorAlert error={board.error} />;
  if (!data) return <Loading label={translate('Liste yükleniyor')} />;
  const zone = data.branch.timezone;
  const itemOut = data.marks.filter((m) => m.kind === 'ITEM').length;
  const optionOut = data.marks.filter((m) => m.kind === 'OPTION').length;
  const catalogEmpty = tab === 'ITEM' ? !data.items.length : !data.optionGroups.length;

  const body = (t: Target, out: boolean, reason?: StockOutReason | null, remaining?: number | null, reopen?: ReturnType<typeof reopenBody>): SetBody => ({
    branchId,
    out,
    ...(out && reopen ? reopen : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(t.kind === 'ITEM' && out && remaining !== undefined ? { remaining } : {}),
    ...(t.kind === 'ITEM' ? { menuItemId: t.id } : { optionId: t.id }),
  });
  const closeDialogs = () => {
    setClosing(null);
    setOpening(null);
    set.reset();
  };

  return (
    <>
      <LostSales branchId={branchId} />
      <Tabs data-tour="menu-tukenen-tur" value={tab} onChange={(_, v) => setTab(v)} aria-label={translate('Tür')} sx={{ mb: 1.5 }}>
        <Tab value="ITEM" label={(itemOut ? translate('Ürünler ({n} kapalı)', { n: itemOut }) : translate('Ürünler'))} />
        <Tab value="OPTION" label={(optionOut ? translate('Seçenekler ({n} kapalı)', { n: optionOut }) : translate('Seçenekler'))} />
      </Tabs>
      <Stack data-tour="menu-tukenen-ara" direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'center' }} sx={{ mb: 2 }}>
        <TextField
          size="small"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tab === 'ITEM' ? translate('Ürün ara') : translate('Seçenek ya da grup ara')}
          sx={{ flex: 1, maxWidth: { sm: 360 } }}
          slotProps={{ htmlInput: { 'aria-label': tab === 'ITEM' ? translate('Ürün ara') : translate('Seçenek ara') }, input: { startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> } }}
        />
        <FormControlLabel control={<Switch checked={onlyOut} onChange={(e) => setOnlyOut(e.target.checked)} />} label={translate('Yalnız satışa kapalılar')} />
      </Stack>
      {catalogEmpty ? (
        <EmptyState
          icon={<RemoveShoppingCartOutlinedIcon />}
          title={tab === 'ITEM' ? translate('Kapatılacak ürün yok') : translate('Kapatılacak seçenek yok')}
          text={tab === 'ITEM' ? translate('Bu işletmenin satış kataloğunda etkin ürün yok. Önce katalogdan ürün ekleyin.') : translate('Etkin seçenek grubu yok.')}
        />
      ) : !sections.length ? (
        query ? (
          <EmptyState icon={<SearchOffOutlinedIcon />} title={translate('Aramaya uyan sonuç yok')} text={(tab === 'ITEM'
            ? (onlyOut ? translate('"{arama}" için satışa kapalı ürün bulunamadı.', { arama: q.trim() }) : translate('"{arama}" için ürün bulunamadı.', { arama: q.trim() }))
            : (onlyOut ? translate('"{arama}" için satışa kapalı seçenek bulunamadı.', { arama: q.trim() }) : translate('"{arama}" için seçenek bulunamadı.', { arama: q.trim() })))} />
        ) : (
          <EmptyState icon={<RemoveShoppingCartOutlinedIcon />} title={tab === 'ITEM' ? translate('Satışa kapalı ürün yok') : translate('Satışa kapalı seçenek yok')} text={translate('{branchName} şubesinde her şey satışta.', { branchName })} />
        )
      ) : (
        <Stack spacing={2}>
          {sections.map((s) => (
            <SectionList key={s.title} section={s} zone={zone} busy={set.isPending} onClose={setClosing} onOpen={setOpening} />
          ))}
        </Stack>
      )}
      <ReasonDialog
        target={closing}
        busy={set.isPending}
        error={set.error}
        onClose={closeDialogs}
        zone={zone}
        onSave={(reason, remaining, reopen) => closing && set.mutate(body(closing, true, reason, remaining, reopen), { onSuccess: closeDialogs })}
      />
      <ConfirmDialog
        open={!!opening}
        title={translate('Satışa aç')}
        text={opening ? (opening.mark && opening.mark.remaining !== null && !opening.mark.soldOut ? translate('{ad} yeniden satışa açılsın mı? Kalan adet sayacı da kalkar. Bütün terminallerde hemen eklenebilir olur.', { ad: opening.name }) : translate('{ad} yeniden satışa açılsın mı? Bütün terminallerde hemen eklenebilir olur.', { ad: opening.name })) : ''}
        confirmLabel={translate('Satışa aç')}
        busy={set.isPending}
        error={set.error}
        onClose={closeDialogs}
        onConfirm={() => opening && set.mutate(body(opening, false), { onSuccess: closeDialogs })}
      />
    </>
  );
}

function SectionList({ section, zone, busy, onClose, onOpen }: { section: Section; zone: string; busy: boolean; onClose(t: Target): void; onOpen(t: Target): void }) {
  const ds = useDs();
  const headingId = useId();
  return (
    <Card variant="outlined" component="section" aria-labelledby={headingId}>
      <Typography id={headingId} component="h2" sx={{ px: 1.5, py: 1, fontWeight: 700, fontSize: 14, bgcolor: ds.surface2, borderBottom: `1px solid ${ds.line}` }}>
        {section.title}
      </Typography>
      <Box component="ul" aria-label={section.title} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {section.rows.map((t) => (
          <Stack key={t.id} component="li" direction="row" spacing={1} alignItems="center" sx={{ px: 1.5, py: 1, minHeight: 56, '& + &': { borderTop: `1px solid ${ds.line}` } }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{t.name}</Typography>
              {t.mark && (
                <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                  {t.mark.soldOut ? <StatusBadge status="critical" label={translate('Tükendi')} /> : <StatusBadge status="behind" label={translate('{replace} kaldı', { replace: String(t.mark.remaining).replace('.', ',') })} />}
                  <Chip size="small" variant="outlined" label={stockOutReasonLabel(t.mark.reason)} />
                  <Typography component="span" sx={{ fontSize: 12, color: ds.ink3 }}>
                    {t.mark.setByName} · {stockOutWhen(t.mark.createdAt, zone)}
                  </Typography>
                  {t.mark.reopenAt && <Chip size="small" color="info" variant="outlined" label={translate('Kendiliğinden açılır: {reopenText}', { reopenText: reopenText(t.mark.reopenAt, zone) })} />}
                </Stack>
              )}
            </Box>
            {t.mark ? (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.75}>
                <Button size="small" onClick={() => onClose(t)} disabled={busy} aria-label={t.kind === 'ITEM' ? translate('{name}: sebep ya da kalan adet', { name: t.name }) : translate('{name}: sebebi değiştir', { name: t.name })} sx={{ minHeight: 40 }}>
                  {t.kind === 'ITEM' ? translate('Düzenle') : translate('Sebep')}
                </Button>
                <Button size="small" variant="outlined" onClick={() => onOpen(t)} disabled={busy} aria-label={translate('{name}: satışa aç', { name: t.name })} sx={{ minHeight: 40 }}>
                  {translate('Satışa aç')}
                </Button>
              </Stack>
            ) : (
              <Button size="small" variant="outlined" color="error" onClick={() => onClose(t)} disabled={busy} aria-label={translate('{name}: satışa kapat', { name: t.name })} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>
                {translate('Satışa kapat')}
              </Button>
            )}
          </Stack>
        ))}
      </Box>
    </Card>
  );
}

/** Kalan adet metni: boş → null (hemen tükendi); virgül ondalık; kesir yalnız kilogramda. */
export function parseRemaining(text: string, fractional: boolean): { value: number | null; error: string | null } {
  const t = text.trim().replace(',', '.');
  if (!t) return { value: null, error: null };
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return { value: null, error: translate('Sıfır ya da artı bir sayı girin.') };
  const n = Number(t);
  if (n > 99_999) return { value: null, error: translate('En çok 99.999.') };
  if (!fractional && !Number.isInteger(n)) return { value: null, error: translate('Kesirli miktar yalnız kilogramla satılan üründe.') };
  return { value: n, error: null };
}

/** Kapatma, sebep ya da kalan adet penceresi. */
function ReasonDialog({ target, busy, error, zone, onClose, onSave }: { target: Target | null; busy: boolean; error: unknown; zone: string; onClose(): void; onSave(reason: StockOutReason | null, remaining: number | null | undefined, reopen: ReturnType<typeof reopenBody>): void }) {
  const titleId = useId();
  const labelId = useId();
  const [picked, setPicked] = useState<{ for: string; value: StockOutReason | '' } | null>(null);
  const [count, setCount] = useState<{ for: string; value: string } | null>(null);
  const current = (target?.mark?.reason ?? '') as StockOutReason | '';
  const value = picked && picked.for === target?.id ? picked.value : current;
  const editing = !!target?.mark;
  const isItem = target?.kind === 'ITEM';
  // Var olan sayaç korunur: sebep değiştirirken kalan adet sıfırlanmasın.
  const currentCount = target?.mark && !target.mark.soldOut && target.mark.remaining !== null ? String(target.mark.remaining).replace('.', ',') : '';
  const countText = count && count.for === target?.id ? count.value : currentCount;
  const parsed = parseRemaining(countText, target?.saleUnit === 'KG');
  // M20: kendiliğinden açılış (şube saatiyle). Var olan zaman "bugün/yarın" olarak okunur.
  const [reopen, setReopen] = useState<{ for: string; choice: ReopenChoice; time: string } | null>(null);
  const existing = target?.mark?.reopenAt ? reopenText(target.mark.reopenAt, zone) : null;
  const r = reopen && reopen.for === target?.id ? reopen : { for: target?.id ?? '', choice: (existing?.startsWith('bugün') ? 'today' : existing ? 'tomorrow' : 'none') as ReopenChoice, time: existing?.match(/\d\d:\d\d/)?.[0] ?? '06:00' };
  const reopenError = r.choice !== 'none' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? translate('Saati SS:DD biçiminde girin.') : null;
  return (
    <Dialog open={!!target} onClose={busy ? undefined : onClose} aria-labelledby={titleId} maxWidth="xs" fullWidth>
      <DialogTitle id={titleId}>{editing ? translate('Kapatma sebebi') : translate('Satışa kapat')}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={error} />
        {target && (
          <Typography sx={{ mb: 1.5 }}>
            {richText(editing ? translate('{ad} için sebebi seçin.', { ad: mark('ad') }) : translate('{ad} bütün terminallerde satışa kapanır. Sebep seçmek isteğe bağlıdır.', { ad: mark('ad') }), { ad: <b>{target.name}</b> })}
          </Typography>
        )}
        {isItem && (
          <TextField
            label={translate('Kalan adet')}
            value={countText}
            onChange={(e) => target && setCount({ for: target.id, value: e.target.value })}
            size="small"
            fullWidth
            error={!!parsed.error}
            helperText={parsed.error ?? translate('Boş: hemen tükendi. Sayı girilirse satıldıkça azalır, sıfırda satışa kapanır.')}
            slotProps={{ htmlInput: { inputMode: target?.saleUnit === 'KG' ? 'decimal' : 'numeric', 'aria-label': translate('Kalan adet') } }}
            sx={{ mb: 2 }}
          />
        )}
        <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
          <TextField
            select
            size="small"
            label={translate('Kendiliğinden satışa aç')}
            value={r.choice}
            onChange={(e) => target && setReopen({ ...r, for: target.id, choice: e.target.value as ReopenChoice })}
            sx={{ flex: 1 }}
            helperText={r.choice === 'none' ? translate('Elle açılana dek kapalı kalır.') : translate('Saat {branchZoneLabel} saatidir; o anda bütün kasalarda satışa açılır.', { branchZoneLabel: branchZoneLabel(zone) })}
          >
            <MenuItem value="none">{translate('Hayır, elle açarım')}</MenuItem>
            <MenuItem value="today">{translate('Bugün')}</MenuItem>
            <MenuItem value="tomorrow">{translate('Yarın')}</MenuItem>
          </TextField>
          {r.choice !== 'none' && (
            <TextField
              type="time"
              size="small"
              label={translate('Saat')}
              value={r.time}
              onChange={(e) => target && setReopen({ ...r, for: target.id, time: e.target.value })}
              error={!!reopenError}
              helperText={reopenError ?? ' '}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { step: 300 } }}
              sx={{ width: 130 }}
            />
          )}
        </Stack>
        <FormControl>
          <FormLabel id={labelId}>{translate('Sebep')}</FormLabel>
          <RadioGroup aria-labelledby={labelId} value={value} onChange={(e) => target && setPicked({ for: target.id, value: e.target.value as StockOutReason | '' })}>
            {STOCK_OUT_REASON_CHOICES.map((c) => (
              <FormControlLabel key={c.value || 'none'} value={c.value} control={<Radio />} label={c.label} />
            ))}
          </RadioGroup>
        </FormControl>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{translate('Vazgeç')}</Button>
        <Button variant="contained" color={editing ? 'primary' : 'error'} disabled={busy || !!parsed.error || !!reopenError} onClick={() => onSave(value || null, isItem ? parsed.value : undefined, reopenBody(r.choice, r.time, !!existing))}>
          {editing ? translate('Kaydet') : isItem && parsed.value !== null ? translate('Sayaç koy') : translate('Satışa kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Merkez görünümü: işletmenin bütün şubelerindeki işaretler, sebep ve şube kırılımı. */
function SummaryView({ businessId }: { businessId: string }) {
  const ds = useDs();
  const summary = useAccountQuery<StockOutSummary>(POS_STOCK_OUT_SUMMARY_KEY, `/pos/stock-outs/summary?businessId=${businessId}`, true, [businessId]);
  const [reason, setReason] = useState<string | null>(null);
  if (summary.isError) return <ErrorAlert error={summary.error} />;
  if (!summary.data || summary.data.business.id !== businessId) return <Loading label={translate('Özet yükleniyor')} />;
  const s = summary.data;
  if (!s.total)
    return <EmptyState icon={<RemoveShoppingCartOutlinedIcon />} title={translate('Bütün şubelerde her şey satışta')} text={translate('{name} işletmesinin şubelerinde satışa kapalı ürün ya da seçenek yok.', { name: s.business.name })} />;
  const branchOf = new Map(s.branches.map((b) => [b.id, b]));
  const keyOf = (r: string | null | undefined) => r ?? NO_REASON;
  const rows = reason ? s.items.filter((i) => keyOf(i.reason) === reason) : s.items;
  return (
    <Stack spacing={2}>
      <Card variant="outlined" sx={{ p: 1.5 }}>
        <Typography component="h2" sx={{ fontWeight: 700, mb: 1 }}>
          {translate('Sebebe göre ({n} kapalı)', { n: s.total })}
        </Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap role="group" aria-label={translate('Sebebe göre süz')}>
          <Chip label={translate('Tümü · {total}', { total: s.total })} color={reason === null ? 'primary' : 'default'} variant={reason === null ? 'filled' : 'outlined'} onClick={() => setReason(null)} aria-pressed={reason === null} />
          {s.reasons.map((r) => (
            <Chip
              key={r.reason}
              label={`${stockOutReasonLabel(r.reason)} · ${r.count}`}
              color={reason === r.reason ? 'primary' : 'default'}
              variant={reason === r.reason ? 'filled' : 'outlined'}
              onClick={() => setReason(reason === r.reason ? null : r.reason)}
              aria-pressed={reason === r.reason}
            />
          ))}
        </Stack>
        <Typography component="h2" sx={{ fontWeight: 700, mt: 2, mb: 1 }}>
          {translate('Şubeye göre')}
        </Typography>
        <Stack component="ul" aria-label={translate('Şubeye göre')} sx={{ listStyle: 'none', m: 0, p: 0 }} spacing={0.5}>
          {s.branches.map((b) => (
            <Stack key={b.id} component="li" direction="row" justifyContent="space-between" spacing={1}>
              <Typography>{b.name}</Typography>
              <Typography sx={{ fontVariantNumeric: 'tabular-nums', color: b.count ? ds.crit : ds.ink3, fontWeight: 600 }}>{b.count ? translate('{count} kapalı', { count: b.count }) : translate('Hepsi satışta')}</Typography>
            </Stack>
          ))}
        </Stack>
      </Card>
      <Card variant="outlined">
        <Box component="ul" aria-label={translate('Satışa kapalılar')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {rows.map((i) => {
            const b = branchOf.get(i.branchId);
            return (
              <Box key={i.id} component="li" sx={{ px: 1.5, py: 1, '& + &': { borderTop: `1px solid ${ds.line}` } }}>
                <Stack direction="row" spacing={1} alignItems="baseline" justifyContent="space-between">
                  <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{i.name}</Typography>
                  <Typography sx={{ fontSize: 13, color: ds.ink2, flexShrink: 0 }}>{b?.name}</Typography>
                </Stack>
                <Typography sx={{ fontSize: 12, color: ds.ink3 }}>
                  {stockOutReasonLabel(i.reason)} · {i.soldOut ? translate('Tükendi') : translate('{replace} kaldı', { replace: String(i.remaining).replace('.', ',') })} · {i.setByName} · {stockOutWhen(i.createdAt, b?.timezone ?? s.business.timezone)}
                </Typography>
              </Box>
            );
          })}
        </Box>
      </Card>
    </Stack>
  );
}

/** Saat diliminin kısa adı ("İstanbul"); bilinmiyorsa "şube". */
function branchZoneLabel(zone: string) {
  const city = zone.split('/').pop()?.replace(/_/g, ' ');
  return city === 'Istanbul' ? translate('İstanbul') : city ? city : translate('şube');
}
