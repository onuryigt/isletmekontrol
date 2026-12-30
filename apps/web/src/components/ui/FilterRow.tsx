import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import TuneIcon from '@mui/icons-material/Tune';
import { Box, Button, Stack, useMediaQuery, useTheme, type StackProps } from '@mui/material';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';

import { t } from '../../i18n';
import { isDay, rangeText } from '../../lib/dateRange';
import { UNCHOSEN_CLASS } from './SelectSlots';

/**
 * Elle yazılan süzgeç satırı: bilgisayarda kutular kendi genişliğinde yan
 * yana, telefonda alt alta.
 */
export const filterRowSx = { '& > .MuiFormControl-root': { width: { xs: '100%', sm: 'auto' }, maxWidth: { xs: 'none', sm: 'var(--alan-en-cok, none)' }, minWidth: { sm: 170 } } } as const;

/** Telefonda bu sayıdan az kutu varsa toplamaya değmez: hepsi görünür kalır. */
const MIN_FIELDS = 3;
/** Arama kutusuna yazılır: süzgeçler toplanınca da görünür kalır. */
export const KEEP_VISIBLE = { 'data-suzgec-acik': '' } as const;
/** Sıralama gibi daraltmayan kutu: süzgeçlerle toplanır ama düğmede değeri yazmaz. */
export const NOT_A_FILTER = { 'data-suzgec-degil': '' } as const;
/** Tanıtım turu bir süzgeci göstereceği zaman yollar: toplanmışsa açılır. */
export const REVEAL_EVENT = 'suzgec-goster';

const FIELD = ':is(.MuiFormControl-root, .MuiAutocomplete-root, .MuiFormControlLabel-root):not([data-suzgec-acik])';

const fieldsOf = (row: HTMLElement) => [...row.children].filter((el): el is HTMLElement => el instanceof HTMLElement && el.matches(FIELD));

/** Seçili süzgeçlerin ekranda yazan değerleri; "hepsi" anlamındaki boş seçim yazılmaz. */
export function filterSummary(row: HTMLElement): string {
  const parts: string[] = [];
  let start: string | null = null;
  const flush = () => {
    if (start) parts.push(rangeText({ from: start, to: start }));
    start = null;
  };
  for (const field of fieldsOf(row)) {
    if (field.matches('[data-suzgec-degil]')) continue;
    const input = field.querySelector('input');
    if (input?.type === 'date') {
      if (!isDay(input.value)) continue;
      if (start) {
        parts.push(rangeText({ from: start, to: input.value }));
        start = null;
      } else start = input.value;
      continue;
    }
    flush();
    if (input?.type === 'checkbox') {
      if (input.checked) parts.push(field.textContent?.trim() ?? '');
      continue;
    }
    const chosen = field.querySelector('[role="combobox"]:not(input)');
    if (chosen ? input?.value : input) parts.push((chosen ? chosen.textContent : input!.value)?.trim() ?? '');
  }
  flush();
  return parts.filter(Boolean).join(' · ');
}

/**
 * Süzgeç satırı. Bilgisayarda ve tablette olduğu gibi durur. Telefonda üç ya da
 * daha çok kutu varsa tek düğmede toplanır: düğmede seçili değerler yazar, asıl
 * liste ilk ekranda başlar. Arama kutusu (`KEEP_VISIBLE`), düğmeler ve hazır
 * dönem seçenekleri görünür kalır. Seçilmesi zorunlu ya da hatalı kutu varken toplanmaz.
 */
export function FilterRow({ children, sx, ...rest }: StackProps) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const row = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [state, setState] = useState({ count: MIN_FIELDS, summary: '', blocked: false });
  const id = useId();

  const read = useRef(() => {
    const el = row.current;
    if (!el) return;
    const fields = fieldsOf(el);
    const next = {
      count: fields.length,
      summary: filterSummary(el),
      blocked: fields.some((f) => !!f.querySelector(`.${UNCHOSEN_CLASS}, .Mui-error`)),
    };
    setState((p) => (p.count === next.count && p.summary === next.summary && p.blocked === next.blocked ? p : next));
  });

  useLayoutEffect(() => {
    if (phone) read.current();
  });
  // Şube ve kategori listeleri sonradan gelir; kutunun yazısı sayfa yeniden çizilmeden değişebilir.
  useEffect(() => {
    const el = row.current;
    if (!phone || !el || typeof MutationObserver === 'undefined') return;
    const watch = new MutationObserver(() => read.current());
    watch.observe(el, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [phone]);
  useEffect(() => {
    const el = row.current;
    if (!phone || !el) return;
    const reveal = () => setOpen(true);
    el.addEventListener(REVEAL_EVENT, reveal);
    return () => el.removeEventListener(REVEAL_EVENT, reveal);
  }, [phone]);

  const collapsible = phone && state.count >= MIN_FIELDS && !state.blocked;
  const closed = collapsible && !open;
  return (
    <Stack ref={row} id={id} {...rest} sx={[filterRowSx, ...(Array.isArray(sx) ? sx : [sx]), closed && { [`& > ${FIELD}`]: { display: 'none' } }]}>
      {collapsible && (
        <Button
          variant="outlined"
          color="inherit"
          startIcon={<TuneIcon />}
          endIcon={<ExpandMoreIcon sx={{ transform: open ? 'rotate(180deg)' : 'none' }} />}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          sx={{ width: '100%', minHeight: 44, justifyContent: 'flex-start', borderColor: 'divider', textAlign: 'start', '& .MuiButton-endIcon': { marginInlineStart: 'auto' } }}
        >
          <Box component="span" sx={{ flexShrink: 0 }}>{t('Süzgeçler')}</Box>
          {closed && state.summary && (
            <Box component="span" sx={{ marginInlineStart: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'text.secondary', fontWeight: 400 }}>
              {state.summary}
            </Box>
          )}
        </Button>
      )}
      {children}
    </Stack>
  );
}
