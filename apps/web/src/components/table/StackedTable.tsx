import { Button, TableContainer, type TableContainerProps, useMediaQuery, useTheme } from '@mui/material';
import { type ElementType, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { t } from '../../i18n';

/** Telefonda bir kerede görünen satır sayısı. */
const STEP = 15;
const LABEL = 128;
/** Bu kadar kısa değeri olan satırda değerler üçerli dizilir. */
const DENSE = 4;
const SHORT = 14;

/** Başlıktaki ilk yazı: sıralama okunun ve gizli açıklamanın metni alınmaz. */
function headText(cell: Element | undefined): string {
  if (!cell || cell.querySelector('input')) return '';
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.nodeValue?.trim()) return n.nodeValue.trim();
  return '';
}

/** Her sütunun en alttaki başlığı; iki satırlı ve birleşik başlıklar da açılır. */
function columnHeads(table: HTMLTableElement): string[] {
  const grid: (Element | undefined)[][] = [];
  [...(table.tHead?.rows ?? [])].forEach((row, y) => {
    let x = 0;
    for (const cell of row.cells) {
      while (grid[y]?.[x]) x++;
      for (let dy = 0; dy < cell.rowSpan; dy++) for (let dx = 0; dx < cell.colSpan; dx++) (grid[y + dy] ??= [])[x + dx] = cell;
      x += cell.colSpan;
    }
  });
  const last = grid[(table.tHead?.rows.length ?? 0) - 1] ?? [];
  return Array.from(last, headText);
}

const set = (el: Element, name: string, value: string | null) => {
  if (el.getAttribute(name) === value) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
};

/** Sayısı çok, yazısı kısa satır: başlık değerin üstüne geçer, üçü yan yana durur. Uzun ya da düğmeli hücre tek başına kalır. */
function packRow(row: HTMLTableRowElement): void {
  const short = [...row.cells].filter((c) => c.hasAttribute('data-baslik') && !c.hasAttribute('data-bos') && (c.textContent?.trim().length ?? 0) <= SHORT && !c.querySelector('button, a, input, img, [role]'));
  const pack = short.length >= DENSE;
  set(row, 'data-sik', pack ? '' : null);
  for (const cell of row.cells) set(cell, 'data-kisa', pack && short.includes(cell) ? '' : null);
}

/** Üçte bir genişliğe sığmayan değer iki sütuna yayılır; ölçü önce topluca okunur, sonra yazılır. */
function widenCells(box: HTMLElement): void {
  const cells = [...box.querySelectorAll('[data-kisa]')];
  const wide = cells.filter((c) => c.clientWidth > 0 && c.scrollWidth > c.clientWidth + 1);
  for (const c of wide) set(c, 'data-kisa', 'genis');
}

/** Hücrelere başlıklarını yazar. Görünüm blok olunca tablo rolleri düşmesin diye roller de yazılır. */
export function labelCells(box: HTMLElement): void {
  for (const table of box.querySelectorAll('table')) {
    const heads = columnHeads(table);
    set(table, 'role', 'table');
    for (const row of table.rows) {
      set(row, 'role', 'row');
      const head = row.parentElement === table.tHead;
      let x = 0;
      for (const cell of row.cells) {
        set(cell, 'role', head ? 'columnheader' : 'cell');
        // Boş değer (kısa çizgi) telefonda satır tutmaz.
        if (!head) set(cell, 'data-bos', /^[–—-]?$/.test(cell.textContent?.trim() ?? '') && !cell.querySelector('button, a, input, svg, img, [role]') ? '' : null);
        if (!head) set(cell, 'data-baslik', x > 0 && cell.colSpan === 1 && heads[x] ? heads[x] : null);
        x += cell.colSpan;
      }
      if (!head) packRow(row);
      if (!head) set(row, 'data-tek', row.cells.length === 1 ? '' : null);
    }
  }
}

const kindOf = (row: Element) => row.getAttribute('data-satir');

/**
 * Yalnız dıştaki tablonun kayıt satırlarını sayar ve `limit`ten sonrasını saklar.
 * `data-satir="toplam"` hep görünür, `data-satir="ayrinti"` üstündeki kayıtla birlikte
 * görünür ya da saklanır; ikisi de sayıya girmez. İç tablolara dokunulmaz.
 */
export function cutRows(box: HTMLElement, limit: number, step = STEP): number {
  let most = 0;
  for (const table of box.querySelectorAll('table')) {
    if (table.parentElement?.closest('table')) continue;
    const rows = [...table.tBodies].flatMap((b) => [...b.rows]);
    const records = rows.filter((r) => !kindOf(r)).length;
    const cut = records > limit + step / 3;
    let n = 0;
    for (const row of rows) {
      const kind = kindOf(row);
      if (!kind) n++;
      set(row, 'data-sakli', cut && kind !== 'toplam' && n > limit ? '' : null);
    }
    most = Math.max(most, records);
  }
  return most;
}

const stackedSx = {
  overflowX: 'visible',
  '& table, & tbody, & tfoot, & thead': { display: 'block', minWidth: 0, width: '100%' },
  '& tr': { display: 'block', px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' },
  '& tbody:last-child > tr:last-of-type, & tfoot > tr:last-of-type': { borderBottom: 0 },
  // Yalnız sıralanan sütunlar ile "hepsini seç" kutusu kalır; ötekilerin adı her satırda yazar.
  '& thead tr': { display: 'flex', flexWrap: 'wrap', columnGap: 2, '&:not(:has(.MuiTableSortLabel-root, input))': { display: 'none' } },
  '& thead .MuiTableSortLabel-root': { flexDirection: 'row' },
  '& thead th': { display: 'none', border: 0, p: 0, bgcolor: 'transparent', width: 'auto', minWidth: 0, position: 'static', '&:has(.MuiTableSortLabel-root, input)': { display: 'inline-flex', alignItems: 'center', minHeight: 44 } },
  '& :is(tbody, tfoot) > tr > :is(td, th)': {
    display: 'flow-root',
    position: 'static',
    border: 0,
    px: 0,
    py: 0.375,
    width: 'auto',
    minWidth: 0,
    maxWidth: 'none',
    textAlign: 'start',
    whiteSpace: 'normal',
    overflowWrap: 'anywhere',
    boxShadow: 'none',
    '&:empty, &[data-bos]': { display: 'none' },
    '&::after': { display: 'none' },
    '&:first-of-type': { fontWeight: 600 },
    '&:last-child:not([data-baslik]):not(:first-of-type)': { textAlign: 'end' },
  },
  '& [data-baslik]': {
    paddingInlineStart: `${LABEL + 12}px !important`,
    '&::before': { content: 'attr(data-baslik)', float: 'inline-start', width: LABEL, marginInlineStart: `-${LABEL + 12}px`, color: 'text.secondary', fontWeight: 400, fontSize: 13, lineHeight: 1.45 },
  },
  // Dokunma payıyla yükselen ad bağlantısının başlığı da aynı hizada durur.
  '@media (any-pointer: coarse)': { '& [data-baslik]:has(> button.MuiLink-root)::before': { lineHeight: '44px' } },
  '& tr[data-sik]': { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gridAutoFlow: 'dense', columnGap: 1 },
  '& tr[data-sik] > :is(td, th)': { gridColumn: '1 / -1' },
  '& tr[data-sik] > [data-kisa]': {
    gridColumn: 'auto',
    paddingInlineStart: '0 !important',
    // Değer bölünmez; sığmıyorsa `widenCells` görür ve iki sütuna yayar. Başlık bölünebilir.
    overflowWrap: 'normal',
    whiteSpace: 'nowrap',
    '&::before': { whiteSpace: 'normal', float: 'none', display: 'block', width: 'auto', marginInlineStart: 0, fontSize: 12, lineHeight: 1.35 },
  },
  '& tr[data-sik] > [data-kisa=genis]': { gridColumn: 'span 2' },
  '& tr[data-sakli]': { display: 'none' },
  '& tr[data-tek]': { bgcolor: 'action.hover', '&:has(> :empty)': { display: 'none' } },
} as const;

/**
 * `TableContainer` yerine: geniş ekranda aynısıdır. Telefonda tablo sığmıyorsa
 * her satır alt alta "başlık: değer" olur, yana kaydırmak gerekmez; sığan tablo
 * tablo kalır. Uzun tabloda satırlar düğmeyle eklenir; gövdedeki toplam satırı
 * `data-satir="toplam"`, açılan ayrıntı satırı `data-satir="ayrinti"` taşır. Gün gün çizelge gibi iki
 * yönlü okunan tablolarda kullanılmaz.
 */
export function StackedTable({ sx, children, step = STEP, ...rest }: TableContainerProps & { component?: ElementType; /** Telefonda bir kerede görünen satır. */ step?: number }) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const box = useRef<HTMLDivElement>(null);
  const [stacked, setStacked] = useState(false);
  const [limit, setLimit] = useState(step);
  const [total, setTotal] = useState(0);
  const on = phone && stacked;

  const check = useRef((): void => undefined);
  check.current = () => {
    const el = box.current;
    if (!phone || !el) return;
    if (!stacked) {
      if (el.scrollWidth > el.clientWidth + 4) setStacked(true);
      return;
    }
    labelCells(el);
    widenCells(el);
    setTotal(cutRows(el, limit, step));
  };
  useLayoutEffect(() => check.current());
  useEffect(() => {
    const el = box.current;
    if (!phone || !el || typeof MutationObserver === 'undefined') return;
    const watch = new MutationObserver(() => check.current());
    watch.observe(el, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [phone]);

  const cut = on && total > limit + step / 3;
  return (
    <>
      <TableContainer ref={box} {...rest} data-telefon={on ? 'kart' : undefined} sx={[...(Array.isArray(sx) ? sx : [sx]), on && stackedSx]}>
        {children}
      </TableContainer>
      {cut && (
        <Button fullWidth variant="outlined" color="inherit" sx={{ mt: 1, minHeight: 44, borderColor: 'divider' }} onClick={() => setLimit((n) => n + STEP)}>
          {t('Daha fazla göster ({n})', { n: total - limit })}
        </Button>
      )}
    </>
  );
}
