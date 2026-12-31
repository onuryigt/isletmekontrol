/**
 * POS-3: "Tükendi" yönetimi (POS_STOCK_OUT). Kategori sekmeleri ve arama;
 * ürün ve seçenek düzeyinde aç/kapa. Değişiklik bütün terminallere anında
 * yayılır (sunucu `menu` olayı, paket yeniden okunur).
 */
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, InputAdornment, MenuItem, Stack, Switch, Tab, Tabs, TextField, Typography } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import { useEffect, useId, useMemo, useState } from 'react';

import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { useDs } from '../../design/ds';
import type { SalePackage } from '../../lib/pos';
import { stockOutWhen } from '../../lib/posFloor';
import { useLanguage } from './terminalLanguage';
import { STOCK_OUT_REASON_CHOICES, type StockOutReason } from '../../lib/stockOutReasons';
import type { StockOutRow } from './posApi';
import { searchKey } from './ui';

const ALL = '__all__';
const OUT = '__out__';

// Günlük sınır satışa engel olur. Bu pencerede yalnız elle konan işaret değiştirilebilir.
const marked = (item: SalePackage['items'][number]) => item.dailyLimits ? !!item.manualSoldOut : !!item.soldOut;

const markMap = (rows: StockOutRow[]) => new Map(rows.flatMap((r) => [...(r.menuItemId ? [[r.menuItemId, r] as const] : []), ...(r.optionId ? [[r.optionId, r] as const] : [])]));

export function StockOutDialog({
  open,
  pkg,
  onClose,
  onToggle,
  loadMarks,
}: {
  open: boolean;
  pkg: SalePackage | null;
  onClose(): void;
  /**
   * Sunucuya gönderir; hata fırlatırsa satırda gösterilir. `remaining`: ürüne kalan adet sayacı (null: sayaç yok).
   * `reason`: kapatma sebebi (P1); verilmezse sunucu eskisini korur.
   */
  onToggle(target: { menuItemId: string } | { optionId: string }, out: boolean, remaining?: number | null, reason?: StockOutReason | null): Promise<void>;
  /** D3-8: işaretleri kim, ne zaman koydu (GET /pos/stock-outs). Verilmezse gösterilmez. */
  loadMarks?(): Promise<StockOutRow[]>;
}) {
  const { t: tr } = useLanguage();
  const ds = useDs();
  const titleId = useId();
  const [tab, setTab] = useState<string>(ALL);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [marks, setMarks] = useState<Map<string, StockOutRow>>(new Map());
  // Pencere açılınca ve paket değişince (işaret eklendi/kaldırıldı) kim/ne zaman yeniden okunur.
  useEffect(() => {
    if (!open || !loadMarks) return;
    let live = true;
    loadMarks()
      .then((rows) => live && setMarks(markMap(rows)))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, loadMarks, pkg?.version]);

  const groups = pkg?.optionGroups ?? [];
  const zone = pkg?.terminal.timezone ?? 'Europe/Istanbul';
  const markText = (id: string) => {
    const mark = marks.get(id);
    return mark ? `${mark.setByName} · ${stockOutWhen(mark.createdAt, zone, Date.now(), true, tr)}` : undefined;
  };
  const query = searchKey(q);
  const items = useMemo(() => {
    const list = pkg?.items ?? [];
    return list.filter((i) => (tab === ALL || tab === OUT ? true : i.categoryId === tab) && (tab !== OUT || marked(i)) && (!query || searchKey(i.name).includes(query)));
  }, [pkg, tab, query]);
  // Paylaşılan seçenek tek kez çıkar. Ürün adıyla aramada bağlı seçenekler de bulunur.
  const options = useMemo(() => {
    const used = new Set<string>();
    const matching = new Set<string>();
    for (const item of pkg?.items ?? []) {
      if (tab !== ALL && tab !== OUT && tab !== item.categoryId) continue;
      const match = query && searchKey(item.name).includes(query);
      for (const id of item.groupIds) {
        used.add(id);
        if (match) matching.add(id);
      }
    }
    // Aynı seçenek ürüne özel farklı fiyatlarla gelebilir. Önce eşleşen
    // ürünleri bul, sonra stok işleminin hedefi olan seçenek kimliğine göre tekilleştir.
    const rows = groups.filter(g => used.has(g.id))
      .flatMap(g => g.options.map(o => ({ g, o })))
      .filter(({ g, o }) => (tab !== OUT || o.soldOut) && (!query || matching.has(g.id) || searchKey(`${g.name} ${o.name}`).includes(query)));
    return [...new Map(rows.map(row => [row.o.id, row])).values()];
  }, [pkg, groups, tab, query]);
  const outCount = useMemo(() => {
    const used = new Set(pkg?.items.flatMap(i => i.groupIds));
    const sold = new Set<string>();
    for (const group of groups) {
      if (!used.has(group.id)) continue;
      for (const option of group.options) if (option.soldOut) sold.add(option.id);
    }
    return (pkg?.items ?? []).filter(marked).length + sold.size;
  }, [pkg, groups]);

  const toggle = async (key: string, target: { menuItemId: string } | { optionId: string }, out: boolean, remaining?: number | null, reason?: StockOutReason | null) => {
    setBusy(key);
    setError(null);
    try {
      // Sebep yalnız verildiğinde gönderilir; eski çağıranlar üç bağımsız değişkenle aynı kalır.
      await (reason === undefined ? onToggle(target, out, remaining) : onToggle(target, out, remaining, reason));
      // Sebep pakette yok; kim/ne zaman ve sebep yeniden okunur (okunamazsa eski hali kalır).
      if (reason !== undefined && loadMarks) await loadMarks().then((rows) => setMarks(markMap(rows)), () => undefined);
    } catch (err) {
      setError(posPhrase(errorText(err), tr));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="md" PaperProps={{ sx: { height: { md: '80dvh' } } }}>
      <DialogTitle id={titleId} fontWeight={700}>
        {tr('Tükenen ürünler', 'Sold out items')}
      </DialogTitle>
      <Box sx={{ px: 3 }}>
        <TextField
          size="small"
          fullWidth
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={tr('Ürün ya da seçenek ara', 'Search items or options')}
          inputProps={{ 'aria-label': tr('Ürün ya da seçenek ara', 'Search items or options') }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        />
        <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto" aria-label={tr('Kategoriler', 'Categories')} sx={{ mt: 1 }}>
          <Tab value={ALL} label={tr('Tümü', 'All')} />
          <Tab value={OUT} label={`${tr('Tükenenler', 'Sold out')} (${outCount})`} />
          {(pkg?.categories ?? []).map((c) => (
            <Tab key={c.id} value={c.id} label={c.name} />
          ))}
        </Tabs>
      </Box>
      <DialogContent dividers>
        {error && (
          <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}
        {!items.length && !options.length ? (
          <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
            {tab === OUT ? tr('Tükendi işaretli ürün ya da seçenek yok.', 'No items or options are marked sold out.') : tr('Eşleşen ürün yok.', 'No matching items.')}
          </Typography>
        ) : (
          <Stack spacing={2}>
            {items.length > 0 && (
              <Box component="ul" aria-label={tr('Ürünler', 'Menu items')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                {items.map((i) => (
                  <Row
                    key={i.id}
                    name={i.name}
                    out={marked(i)}
                    busy={busy !== null}
                    onChange={(v) => void toggle(i.id, { menuItemId: i.id }, v)}
                    line={ds.line}
                    crit={ds.crit}
                    kg={i.saleUnit === 'KG'}
                    remaining={i.remaining ?? null}
                    onRemaining={(n) => void toggle(i.id, { menuItemId: i.id }, n !== null, n)}
                    mark={markText(i.id)}
                    reason={loadMarks ? (marks.get(i.id)?.reason ?? '') : undefined}
                    onReason={(r) => void toggle(i.id, { menuItemId: i.id }, true, i.remaining ?? null, r)}
                  />
                ))}
              </Box>
            )}
            {options.length > 0 && (
              <Box>
                <Typography variant="overline" color="text.secondary">
                  {tr('Seçenekler', 'Options')}
                </Typography>
                <Box component="ul" aria-label={tr('Seçenekler', 'Options')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
                  {options.map(({ g, o }) => (
                    <Row key={o.id} name={o.name} group={g.name} out={!!o.soldOut} busy={busy !== null} onChange={(v) => void toggle(o.id, { optionId: o.id }, v)} line={ds.line} crit={ds.crit} mark={markText(o.id)} reason={loadMarks ? (marks.get(o.id)?.reason ?? '') : undefined} onReason={(r) => void toggle(o.id, { optionId: o.id }, true, undefined, r)} />
                  ))}
                </Box>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mr: 'auto' }}>
          {tr('Değişiklik bütün terminallere hemen yansır.', 'Changes reach all terminals immediately.')}
        </Typography>
        <Button onClick={onClose} variant="contained">
          {tr('Tamam', 'Done')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

const reasonText = (value: StockOutReason | '', tr: ReturnType<typeof useLanguage>['t']) => ({
  NOT_DELIVERED: () => tr('Malzeme gelmedi', 'Ingredients not delivered'),
  SOLD_OUT: () => tr('Stok bitti', 'Out of stock'),
  MACHINE_FAULT: () => tr('Cihaz arızası', 'Equipment fault'),
  MERGED_MENU: () => tr('Menü kapsamında kapalı', 'Closed by the menu'),
  CLOSED_PERMANENTLY: () => tr('Kalıcı olarak kapalı', 'Closed permanently'),
  NONE: () => tr('Sebep belirtilmedi', 'No reason given'),
})[value || 'NONE']();

function Row({
  name,
  group,
  out,
  busy,
  onChange,
  line,
  crit,
  kg,
  remaining,
  onRemaining,
  mark,
  reason,
  onReason,
}: {
  name: string;
  group?: string;
  out: boolean;
  busy: boolean;
  onChange(v: boolean): void;
  line: string;
  crit: string;
  /** Yalnız ürün: kalan adet sayacı. */
  kg?: boolean;
  remaining?: number | null;
  onRemaining?(n: number | null): void;
  /** D3-8: işareti koyan ve zamanı. */
  mark?: string;
  /** P1: kapatma sebebi ('' sebepsiz). Verilmezse seçim gösterilmez. */
  reason?: StockOutReason | '';
  onReason?(r: StockOutReason | null): void;
}) {
  const { t: tr } = useLanguage();
  const id = useId();
  const saved = remaining == null ? '' : String(remaining).replace('.', ',');
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  const raw = draft.trim().replace(',', '.');
  const n = raw === '' ? null : Number(raw);
  const invalid = n !== null && (!(kg ? /^\d{1,5}(?:\.\d{0,3})?$/ : /^\d{1,5}$/).test(raw) || n > 99_999);
  const commit = () => {
    if (!onRemaining || invalid) return;
    if (n === (remaining ?? null)) return;
    // 0 yazmak hemen tükendi; boşaltmak sayacı kaldırır.
    onRemaining(n);
  };
  return (
    <Box component="li" sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.75, borderBottom: `1px solid ${line}`, minHeight: 52 }}>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography id={id} fontWeight={600} noWrap>
          {group ? `${group}: ` : ''}
          {name}
        </Typography>
        {mark && (out || remaining != null) && (
          <Typography variant="caption" color="text.secondary" noWrap component="p" aria-label={`${tr('İşaretleyen', 'Marked by')}: ${mark}`}>
            {out ? tr('Tükendi', 'Sold out') : tr('Sayaç', 'Counter')}: {mark}
          </Typography>
        )}
        {out && onReason && reason !== undefined && (
          <TextField
            select
            size="small"
            value={reason}
            disabled={busy}
            onChange={(e) => onReason((e.target.value || null) as StockOutReason | null)}
            slotProps={{ htmlInput: { 'aria-label': `${group ? `${group}: ` : ''}${tr('{name} kapatma sebebi', '{name}: reason for closing', { name })}` } }}
            sx={{ mt: 0.5, minWidth: 180, maxWidth: '100%' }}
          >
            {STOCK_OUT_REASON_CHOICES.map((c) => (
              <MenuItem key={c.value || 'none'} value={c.value}>
                {reasonText(c.value, tr)}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Box>
      {onRemaining && !out && (
        <TextField
          size="small"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          error={invalid}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && commit()}
          placeholder={tr('Sınırsız', 'Unlimited')}
          disabled={busy}
          slotProps={{ htmlInput: { inputMode: kg ? 'decimal' : 'numeric', 'aria-label': kg ? tr('{name} kalan kg', '{name}: kg left', { name }) : tr('{name} kalan adet', '{name}: quantity left', { name }) } }}
          sx={{ width: 104 }}
          helperText={invalid ? (kg ? tr('Ör. 1,250', 'E.g. 1.250') : tr('Tam sayı girin', 'Enter a whole number')) : kg ? 'kg' : remaining ? tr('kaldı', 'left') : undefined}
        />
      )}
      {out && <Chip size="small" label={tr('Tükendi', 'Sold out')} sx={{ color: crit, fontWeight: 700 }} variant="outlined" />}
      <Switch checked={out} disabled={busy} onChange={(e) => onChange(e.target.checked)} slotProps={{ input: { 'aria-label': `${group ? `${group}: ` : ''}${tr('{name} tükendi', '{name}: sold out', { name })}` } }} />
    </Box>
  );
}
