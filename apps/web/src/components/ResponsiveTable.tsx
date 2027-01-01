import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import { useState, type ReactNode } from 'react';
import { Box, Button, Card, CardActionArea, Checkbox, MenuItem, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { EmptyState, ErrorAlert, Loading } from './common';
import { currentLocale, t } from '../i18n';

/**
 * Dar ekran (MUI `sm` altı) tablosu: geniş ekranda sayfanın kendi tablosu aynen
 * çizilir (sıralama, süzgeç, sayfalama, toplu seçim değişmez); dar ekranda her
 * satır bir kart olur. Böylece 360–390 px genişlikte yatay kaydırma gerekmez.
 */
export function useNarrowScreen(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'));
}

/** Telefonda bir kerede çizilen kayıt sayısı. */
export const PHONE_STEP = 30;

/**
 * Telefonda uzun liste: ilk `step` kayıt görünür, kalanı düğmeyle eklenir. Geniş
 * ekranda hepsi görünür. Birkaç kayıt kalıyorsa düğme çıkmaz, liste tam yazılır.
 * Toplamlar ve toplu seçim `rows` üzerinden değil sayfanın bütün kayıtlarından
 * hesaplanır; burada yalnız çizim kısalır.
 */
export function Gradual<T>({ rows, step = PHONE_STEP, narrow, children }: { rows: readonly T[]; step?: number; narrow?: boolean; children(shown: readonly T[]): ReactNode }) {
  const detected = useNarrowScreen();
  const [limit, setLimit] = useState(step);
  // Hepsi açıldıktan sonra sayfa yeni kayıt getirirse onlar da görünür.
  const [all, setAll] = useState(false);
  const cut = (narrow ?? detected) && !all && rows.length > limit + step / 3;
  const shown = cut ? rows.slice(0, limit) : rows;
  return (
    <>
      {children(shown)}
      {cut && (
        <Button
          fullWidth
          variant="outlined"
          color="inherit"
          sx={{ mt: 1, minHeight: 44, borderColor: 'divider' }}
          onClick={() => {
            const next = limit + step;
            setLimit(next);
            if (rows.length <= next + step / 3) setAll(true);
          }}
        >
          {t('Daha fazla göster ({n})', { n: rows.length - limit })}
        </Button>
      )}
    </>
  );
}

export interface CardField {
  label: string;
  value: ReactNode;
}

export interface CardSpec {
  /** Kartın erişilebilir adı (ör. "Fatura A-12"). Verilmezse başlık metni kullanılır. */
  label?: string;
  title: ReactNode;
  subtitle?: ReactNode;
  /** Sağ üstte öne çıkan değer (tutar, miktar). */
  amount?: ReactNode;
  amountLabel?: string;
  /** Başlığın yanında durum rozeti vb. */
  badge?: ReactNode;
  fields?: (CardField | false | null | undefined)[];
  /** Kartın altında görünen eylem düğmeleri. Düğmelerin kendi aria-label'ı olmalı. */
  actions?: ReactNode;
  /** Toplu seçim kutusu (geniş ekrandaki seçme kutusunun karşılığı). */
  select?: { checked: boolean; onChange(checked: boolean): void; label: string; disabled?: boolean };
  /** Satıra tıklayınca açılan ayrıntı (geniş ekrandaki tıklanabilir satırın karşılığı). */
  onOpen?: () => void;
  /** Kartın kenar rengi (ör. kritik stok). */
  tone?: 'error' | 'warning' | 'success' | 'info';
  /** Sürükleyerek sıralanan listede kartın işaretleri (`useSortable` → `rowProps`). */
  row?: Record<string, string | undefined>;
}

export interface ResponsiveTableProps<T> {
  /** Listenin erişilebilir adı (geniş ekrandaki tablonun aria-label'ı ile aynı olmalı). */
  label: string;
  rows: readonly T[];
  rowKey(row: T, index: number): string;
  card(row: T, index: number): CardSpec;
  /** Geniş ekran tablosu. Dar ekranda çizilmez. */
  children: ReactNode;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  /** Satır yokken gösterilecek metin ya da öğe. Verilmezse sayfanın kendi boş durumu esas alınır. */
  empty?: ReactNode;
  /** Kart listesinin altına (ör. dar ekranda toplam satırı). */
  footer?: ReactNode;
  /** Yalnız dar ekranda kartların üstünde (ör. sıralama seçimi; tablo başlığındaki sıralamanın karşılığı). */
  toolbar?: ReactNode;
  /** Testler ve önizleme için dar/geniş kipini zorlamak. */
  narrow?: boolean;
}

/**
 * Dar ekranda tablo başlığındaki sıralamanın karşılığı. `onSort` geniş ekrandaki
 * başlık tıklamasıyla aynı işlevdir: aynı anahtar yön değiştirir, yeni anahtar seçilir.
 */
export function CardSortControl<K extends string>(props: { options: { key: K; label: string }[]; value: K | null | undefined; dir: 'asc' | 'desc'; onSort(key: K): void }) {
  const current = props.value ?? '';
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
      <TextField
        select
        size="small"
        label={t('Sırala')}
        value={current}
        onChange={(e) => props.onSort(e.target.value as K)}
        sx={{ minWidth: 160, flex: 1 }}
        SelectProps={{ displayEmpty: true }}
        InputLabelProps={{ shrink: true }}
      >
        {!props.value && (
          <MenuItem value="" disabled>
            {t('Varsayılan')}
          </MenuItem>
        )}
        {props.options.map((o) => (
          <MenuItem key={o.key} value={o.key}>
            {o.label}
          </MenuItem>
        ))}
      </TextField>
      <Button
        size="small"
        variant="outlined"
        disabled={!props.value}
        onClick={() => props.value && props.onSort(props.value)}
        aria-label={t('Sıralama yönü: {v}. Değiştir', { v: (props.dir === 'asc' ? t('Artan') : t('Azalan')).toLocaleLowerCase(currentLocale()) })}
        startIcon={props.dir === 'asc' ? <ArrowUpwardIcon fontSize="small" /> : <ArrowDownwardIcon fontSize="small" />}
      >
        {props.dir === 'asc' ? t('Artan') : t('Azalan')}
      </Button>
    </Stack>
  );
}

export function ResponsiveTable<T>(props: ResponsiveTableProps<T>) {
  const detected = useNarrowScreen();
  const narrow = props.narrow ?? detected;
  if (!narrow) {
    if (props.loading) return <Loading />;
    if (props.error) return <ErrorAlert error={props.error} onRetry={props.onRetry} />;
    if (props.rows.length === 0 && props.empty !== undefined) return <EmptyBlock empty={props.empty} />;
    return <>{props.children}</>;
  }
  if (props.loading) return <Loading label={t('{label} yükleniyor', { label: props.label })} />;
  if (props.error) return <ErrorAlert error={props.error} onRetry={props.onRetry} />;
  if (props.rows.length === 0) {
    return props.empty !== undefined ? <EmptyBlock empty={props.empty} /> : null;
  }
  return (
    <Box>
      {props.toolbar}
      <Gradual rows={props.rows} narrow={narrow}>
        {(rows) => <CardList label={props.label} cards={rows.map((r, i) => ({ key: props.rowKey(r, i), spec: props.card(r, i) }))} />}
      </Gradual>
      {props.footer}
    </Box>
  );
}

function EmptyBlock({ empty }: { empty: ReactNode }) {
  return typeof empty === 'string' ? <EmptyState title={empty} /> : <>{empty}</>;
}

const TONE_COLOR = { error: 'error.light', warning: 'warning.light', success: 'background.paper', info: 'background.paper' } as const;

export function CardList({ label, cards }: { label: string; cards: { key: string; spec: CardSpec }[] }) {
  return (
    <Stack component="ul" role="list" aria-label={label} spacing={1} sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {cards.map(({ key, spec }) => (
        <RowCard key={key} spec={spec} />
      ))}
    </Stack>
  );
}

function textOf(node: ReactNode): string | undefined {
  return typeof node === 'string' || typeof node === 'number' ? String(node) : undefined;
}

export function RowCard({ spec }: { spec: CardSpec }) {
  const name = spec.label ?? textOf(spec.title);
  const fields = (spec.fields ?? []).filter((f): f is CardField => !!f);
  const head = (
    <Stack direction="row" spacing={1} alignItems="flex-start" justifyContent="space-between">
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="subtitle2" component="div" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          {spec.title}
        </Typography>
        {spec.subtitle && (
          <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
            {spec.subtitle}
          </Typography>
        )}
      </Box>
      {spec.amount !== undefined && spec.amount !== null && (
        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
          {spec.amountLabel && (
            <Typography variant="caption" color="text.secondary" component="div">
              {spec.amountLabel}
            </Typography>
          )}
          <Typography variant="subtitle2" component="div" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            {spec.amount}
          </Typography>
        </Box>
      )}
    </Stack>
  );
  const body = (
    <>
      {head}
      {spec.badge && <Box sx={{ mt: 0.5 }}>{spec.badge}</Box>}
      {fields.length > 0 && (
        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 1.5, rowGap: 0.25, m: 0, mt: 1 }}>
          {fields.map((f) => (
            <Box key={f.label} sx={{ display: 'contents' }}>
              <Typography component="dt" variant="caption" color="text.secondary">
                {f.label}
              </Typography>
              <Typography component="dd" variant="body2" sx={{ m: 0, minWidth: 0, overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' }}>
                {f.value}
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </>
  );
  return (
    <Card
      component="li"
      role="listitem"
      aria-label={name}
      variant="outlined"
      {...spec.row}
      sx={{
        '&[data-dragging="true"]': { bgcolor: 'action.selected', outline: '2px dashed', outlineColor: 'primary.main' },
        ...(spec.tone ? { bgcolor: TONE_COLOR[spec.tone] } : {}),
        ...(spec.select?.checked ? { bgcolor: 'action.selected' } : {}),
      }}
    >
      <Stack direction="row" alignItems="flex-start">
        {spec.select && (
          <Checkbox
            sx={{ mt: 0.5, ml: 0.5 }}
            checked={spec.select.checked}
            disabled={spec.select.disabled}
            onChange={(e) => spec.select!.onChange(e.target.checked)}
            inputProps={{ 'aria-label': spec.select.label }}
          />
        )}
        <Box sx={{ flex: 1, minWidth: 0 }}>
          {spec.onOpen ? (
            <CardActionArea onClick={spec.onOpen} aria-label={name ? t('{name}: ayrıntıyı aç', { name }) : t('Ayrıntıyı aç')} sx={{ p: 1.5 }}>
              {body}
            </CardActionArea>
          ) : (
            <Box sx={{ p: 1.5 }}>{body}</Box>
          )}
        </Box>
      </Stack>
      {spec.actions && (
        <Stack direction="row" spacing={1} justifyContent="flex-end" useFlexGap flexWrap="wrap" sx={{ px: 1.5, pb: 1, pt: 0 }}>
          {spec.actions}
        </Stack>
      )}
    </Card>
  );
}
