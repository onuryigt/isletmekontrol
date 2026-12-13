/** Sağdaki adisyon paneli: kalemler, toplamlar, müşteri, ödeme ve adisyon düğmeleri. */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PersonAddAlt1OutlinedIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import RemoveIcon from '@mui/icons-material/Remove';
import ScaleOutlinedIcon from '@mui/icons-material/ScaleOutlined';
import StickyNote2OutlinedIcon from '@mui/icons-material/StickyNote2Outlined';
import TuneIcon from '@mui/icons-material/Tune';
import BoltIcon from '@mui/icons-material/Bolt';
import { Box, Button, ButtonBase, IconButton, Stack, Typography } from '@mui/material';
import { type ReactNode, useEffect, useRef } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney, timeOf } from '../../lib/format';
import { methodKeys } from '../../lib/posD1a';
import { durationText, minutesSince } from '../../lib/posFloor';
import type { SalePackage, SaleUnit, TicketChildLine } from '../../lib/pos';
import { quantityText } from '../../lib/posCatalog';
import { qtyText, shownTotal, shownUnitPrice, type TicketView, type ViewLine } from './ticketModel';
import { displayNumberSx, Kbd, useFocusRing } from './ui';

type Method = SalePackage['paymentMethods'][number];

/** F8 nakit, F9 kart: paketteki ilk CASH / CARD. */
export function shortcutMethods(methods: Method[]): { cash?: Method; card?: Method } {
  return { cash: methods.find((m) => m.kind === 'CASH'), card: methods.find((m) => m.kind === 'CARD') };
}


export function TicketPanel({
  ticket,
  methods,
  selectedLineId,
  onSelectLine,
  onQuantity,
  onRemove,
  onEdit,
  onNote,
  isEditable,
  unitOf,
  onEditQuantity,
  onPay,
  onCustomer,
  onHold,
  onClear,
  busy,
  readOnly = false,
  canPay = true,
  context,
  footer,
  title,
}: {
  ticket: TicketView | null;
  methods: Method[];
  selectedLineId: string | null;
  onSelectLine(id: string | null): void;
  onQuantity(line: ViewLine, delta: number): void;
  onRemove(line: ViewLine): void;
  /** Seçimli kalemin seçimini düzenle (UPDATE_LINE). */
  onEdit?(line: ViewLine): void;
  /** Kalem notu (SET_NOTE). */
  onNote?(line: ViewLine): void;
  /** Kalemin seçim penceresi var mı (ürün seçimli ya da menü). */
  isEditable?(line: ViewLine): boolean;
  /** Kalemin satış birimi (kg kaleminde +/− yerine miktar düzenlenir). */
  unitOf?(line: ViewLine): SaleUnit;
  /** Kg kaleminin miktar penceresi. */
  onEditQuantity?(line: ViewLine): void;
  onPay(method: Method): void;
  onCustomer(): void;
  onHold(): void;
  onClear(): void;
  busy: boolean;
  // ---- POS-3 ----
  /** Başka personel düzenliyor: her şey kapalı. */
  readOnly?: boolean;
  /** Terminal ödeme alabilir mi (sipariş terminali alamaz). */
  canPay?: boolean;
  /** Başlığın altındaki masa bilgisi (masa, kişi, garson, durum). */
  context?: ReactNode;
  /** Alt düğmeler (verilmezse Beklet / Temizle). */
  footer?: ReactNode;
  /** Başlık ("Masa 3 · #12"); verilmezse adisyon no. */
  title?: string;
}) {
  const locked = readOnly;
  const ds = useDs();
  const ring = useFocusRing();
  const lines = ticket?.lines ?? [];
  const hasLines = lines.length > 0;
  const total = ticket?.total ?? 0;
  const tax = ticket?.taxTotal ?? 0;
  // D1-4: yöntemler paketteki (panelde sıralanan) sırayla; D1-10: kısayol tuşları yönteme göre.
  const keys = methodKeys(methods);
  const sorted = methods;
  const listRef = useRef<HTMLUListElement>(null);

  // Yeni eklenen kalem görünür kalsın.
  useEffect(() => {
    const el = listRef.current;
    if (!el || !selectedLineId) return;
    const row = [...el.querySelectorAll<HTMLElement>('[data-line]')].find((n) => n.dataset.line === selectedLineId);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedLineId, lines.length]);

  return (
    <Box
      component="aside"
      aria-label="Adisyon"
      sx={{
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        bgcolor: ds.surface,
        borderLeft: { md: `1px solid ${ds.line}` },
        borderTop: { xs: `1px solid ${ds.line}`, md: 0 },
      }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 2, pt: 1.5, pb: 1 }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography component="h2" sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, fontSize: 18 }} noWrap>
            {title ?? (ticket?.number ? `Adisyon #${ticket.number}` : 'Yeni satış')}
          </Typography>
          {/* D1-8 (A·S-07): açılış saati ve ürün adedi */}
          {ticket?.number ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              Açılış {timeOf(ticket.openedAt)} · {qtyText(ticket.itemCount)} ürün
              {ticket.lastOrderAt ? ` · son sipariş ${sinceText(minutesSince(ticket.lastOrderAt, Date.now()))}` : ''}
            </Typography>
          ) : hasLines ? (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ lineHeight: 1.3 }}>
              {qtyText(ticket?.itemCount ?? 0)} ürün
            </Typography>
          ) : null}
        </Box>
        <Button
          size="small"
          onClick={onCustomer}
          disabled={locked}
          startIcon={ticket?.customerLabel ? <PersonOutlineIcon /> : <PersonAddAlt1OutlinedIcon />}
          aria-label={ticket?.customerLabel ? `Müşteri: ${ticket.customerLabel}` : 'Müşteri ekle'}
          sx={{ color: ticket?.customerLabel ? ds.accent : ds.ink2, maxWidth: 220 }}
        >
          <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {ticket?.customerLabel ?? 'Müşteri ekle'}
          </Box>
        </Button>
      </Stack>
      {context}

      <Box sx={{ flex: 1, minHeight: { xs: 120, md: 0 }, maxHeight: { xs: '34dvh', md: 'none' }, overflow: 'auto', borderTop: `1px solid ${ds.line}` }}>
        {hasLines ? (
          <Box component="ul" ref={listRef} aria-label="Kalemler" sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {lines.map((l) => {
              const selected = l.id === selectedLineId;
              const editable = !!onEdit && !!isEditable?.(l) && !l.pending && !locked;
              const rows = childRows(l.children ?? []);
              const summary = rows.map((r) => r.text).join(', ');
              const unit = unitOf?.(l) ?? 'PIECE';
              const isKg = unit === 'KG';
              const qtyLabel = isKg ? quantityText(l.quantity, 'KG') : `${qtyText(l.quantity)} adet`;
              return (
                <Box
                  component="li"
                  key={l.id}
                  data-line={l.id}
                  aria-current={selected ? 'true' : undefined}
                  aria-busy={l.pending || undefined}
                  sx={{
                    display: 'grid',
                    gridTemplateColumns: '1fr auto',
                    alignItems: 'center',
                    gap: 0.5,
                    px: 1.5,
                    py: 1,
                    borderBottom: `1px solid ${ds.line}`,
                    bgcolor: selected ? ds.accentSoft : 'transparent',
                    boxShadow: selected ? `inset 3px 0 0 ${ds.accent}` : 'none',
                    opacity: l.pending ? 0.6 : 1,
                  }}
                >
                  <ButtonBase
                    onClick={() => {
                      if (editable) {
                        onSelectLine(l.id);
                        onEdit!(l);
                      } else onSelectLine(selected ? null : l.id);
                    }}
                    disabled={l.pending || locked}
                    aria-label={`${l.name}, ${qtyLabel}, ${fmtMoney(shownTotal(l))}${summary ? `, ${summary}` : ''}${l.note ? `, not: ${l.note}` : ''}${selected ? ' (seçili)' : ''}${editable ? ', düzenlemek için dokunun' : ''}`}
                    sx={{ justifyContent: 'flex-start', textAlign: 'left', minHeight: 44, borderRadius: '8px', px: 0.5, display: 'block', ...ring }}
                  >
                    <Typography fontWeight={600} sx={{ lineHeight: 1.25 }}>
                      {l.name}
                    </Typography>
                    {rows.length > 0 && (
                      <Box component="span" sx={{ display: 'block', mt: 0.25 }}>
                        {rows.map((r, i) => (
                          <Box
                            component="span"
                            key={i}
                            sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, pl: 1 + r.depth * 1.5, fontSize: 13, lineHeight: 1.45, color: r.depth ? ds.ink3 : ds.ink2 }}
                          >
                            <span>{r.text}</span>
                            {r.amount > 0 && <Box component="span" sx={{ fontVariantNumeric: 'tabular-nums', flex: 'none' }}>{fmtMoney(r.amount)}</Box>}
                          </Box>
                        ))}
                      </Box>
                    )}
                    {l.note && (
                      <Box component="span" sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5, mt: 0.25, pl: 1, fontSize: 13, fontStyle: 'italic', color: ds.ink2 }}>
                        <StickyNote2OutlinedIcon sx={{ fontSize: 15, mt: '2px' }} aria-hidden />
                        <span>{l.note}</span>
                      </Box>
                    )}
                    <Typography variant="body2" sx={{ color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>
                      {isKg ? quantityText(l.quantity, 'KG') : qtyText(l.quantity)} × {fmtMoney(shownUnitPrice(l))}
                      {l.pending ? ' · gönderiliyor' : ''}
                    </Typography>
                  </ButtonBase>
                  <Typography sx={{ ...displayNumberSx, fontSize: 16, fontWeight: 600, textAlign: 'right', alignSelf: 'start', pt: 0.75 }}>{fmtMoney(shownTotal(l))}</Typography>
                  <Stack direction="row" alignItems="center" spacing={0.5} sx={{ gridColumn: '1 / -1' }}>
                    {isKg ? (
                      <Button
                        variant="outlined"
                        color="inherit"
                        startIcon={<ScaleOutlinedIcon />}
                        disabled={l.pending || locked || !onEditQuantity}
                        onClick={() => onEditQuantity?.(l)}
                        aria-label={`${l.name} miktarını düzenle (${qtyLabel})`}
                        sx={{ minHeight: 44, borderColor: ds.line2, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {qtyLabel}
                      </Button>
                    ) : (
                      <>
                        <IconButton aria-label={`${l.name} adedini azalt`} disabled={l.pending || locked} onClick={() => onQuantity(l, -1)} sx={qtyBtn(ds.line2)}>
                          <RemoveIcon fontSize="small" />
                        </IconButton>
                        <Typography aria-hidden sx={{ minWidth: 36, textAlign: 'center', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                          {qtyText(l.quantity)}
                        </Typography>
                        <IconButton aria-label={`${l.name} adedini artır`} disabled={l.pending || locked} onClick={() => onQuantity(l, 1)} sx={qtyBtn(ds.line2)}>
                          <AddIcon fontSize="small" />
                        </IconButton>
                      </>
                    )}
                    <Box sx={{ flex: 1 }} />
                    {selected && (
                      <Typography variant="caption" sx={{ color: ds.ink3, display: { xs: 'none', lg: 'flex' }, gap: 0.5, alignItems: 'center', mr: 0.5 }}>
                        <Kbd>+</Kbd>
                        <Kbd>−</Kbd>
                        <Kbd>Del</Kbd>
                      </Typography>
                    )}
                    {onNote && (
                      <IconButton aria-label={`${l.name} notu`} disabled={l.pending || locked} onClick={() => onNote(l)} sx={{ width: 44, height: 44, color: l.note ? ds.accent : ds.ink2 }}>
                        <StickyNote2OutlinedIcon />
                      </IconButton>
                    )}
                    {editable && (
                      <IconButton aria-label={`${l.name} seçimlerini düzenle`} onClick={() => onEdit!(l)} sx={{ width: 44, height: 44, color: ds.ink2 }}>
                        <TuneIcon />
                      </IconButton>
                    )}
                    <IconButton aria-label={`${l.name} kalemini sil`} disabled={l.pending || locked} onClick={() => onRemove(l)} sx={{ width: 44, height: 44, color: ds.crit }}>
                      <DeleteOutlineIcon />
                    </IconButton>
                  </Stack>
                </Box>
              );
            })}
          </Box>
        ) : (
          <Box sx={{ height: '100%', minHeight: 120, display: 'grid', placeItems: 'center', textAlign: 'center', px: 3, color: ds.ink3 }}>
            <Box>
              <Typography fontWeight={600} sx={{ color: ds.ink2 }}>
                Adisyon boş
              </Typography>
              <Typography variant="body2">Ürüne dokunun ya da barkod okutun.</Typography>
            </Box>
          </Box>
        )}
      </Box>

      <Box sx={{ borderTop: `1px solid ${ds.line2}`, px: 2, pt: 1.5, pb: 2, bgcolor: ds.surface2 }}>
        <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 0.25, '& dt': { color: ds.ink2 }, '& dd': { m: 0, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }}>
          <Typography component="dt" variant="body2">
            Ara toplam (KDV hariç)
          </Typography>
          <Typography component="dd" variant="body2">
            {fmtMoney(total - tax)}
          </Typography>
          <Typography component="dt" variant="body2">
            KDV
          </Typography>
          <Typography component="dd" variant="body2">
            {fmtMoney(tax)}
          </Typography>
        </Box>
        <Stack direction="row" alignItems="baseline" justifyContent="space-between" sx={{ mt: 1, mb: 1.5 }}>
          <Typography sx={{ fontWeight: 700, letterSpacing: '0.06em', fontSize: 13, color: ds.ink2 }}>TOPLAM</Typography>
          <Typography aria-label="Toplam" aria-live="polite" sx={{ ...displayNumberSx, fontSize: { xs: 32, md: 38 }, lineHeight: 1.1 }}>
            {fmtMoney(total)}
          </Typography>
        </Stack>

        {!canPay ? (
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 0.5 }}>
            Bu terminal ödeme almaz; hesabı isteyin, ödeme kasada alınır.
          </Typography>
        ) : methods.length ? (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 1 }}>
            {sorted.map((m, i) => {
              const key = keys.get(m.id);
              const primary = i === 0;
              const fast = !!m.fastPayment;
              return (
                <Button
                  key={m.id}
                  variant={primary ? 'contained' : 'outlined'}
                  color={primary ? 'primary' : 'inherit'}
                  disabled={!hasLines || busy || locked}
                  onClick={() => onPay(m)}
                  aria-label={`${m.name} ile öde${fast ? ' (tek dokunuşla tam tutar)' : ''}`}
                  startIcon={fast ? <BoltIcon aria-hidden /> : undefined}
                  title={fast ? 'Hızlı ödeme: tutarın tamamı tek dokunuşla alınır' : undefined}
                  aria-keyshortcuts={key}
                  sx={{
                    minHeight: 56,
                    fontSize: 16,
                    fontWeight: 700,
                    justifyContent: 'space-between',
                    gridColumn: sorted.length % 2 === 1 && i === sorted.length - 1 ? '1 / -1' : undefined,
                    borderColor: primary ? undefined : ds.line2,
                    ...ring,
                  }}
                  endIcon={key ? <Kbd sx={{ ...(primary ? { bgcolor: 'transparent', color: 'inherit', borderColor: 'currentColor', opacity: 0.8 } : {}), ...(fast ? { display: { xs: 'none', lg: 'inline-flex' } } : {}) }}>{key}</Kbd> : undefined}
                >
                  <Box component="span" sx={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {m.name}
                  </Box>
                </Button>
              );
            })}
          </Box>
        ) : (
          <Typography variant="body2" color="text.secondary">
            Ödeme yöntemi tanımlı değil. Panel › Satış ekranı › Ödeme yöntemleri'nden ekleyin.
          </Typography>
        )}

        {footer ?? (
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mt: 1 }}>
            <Button variant="outlined" color="inherit" onClick={onHold} disabled={!hasLines || busy} sx={{ borderColor: ds.line2 }}>
              Beklet
            </Button>
            <Button variant="outlined" color="error" onClick={onClear} disabled={!ticket || busy || locked} sx={{ borderColor: ds.line2 }}>
              Temizle
            </Button>
          </Box>
        )}
      </Box>
    </Box>
  );
}

interface ChildRow {
  text: string;
  amount: number;
  depth: number;
}

/**
 * Alt satırların ekran metni. Porsiyon adı kalem adında olduğundan yazılmaz;
 * seçenek "+ Yulaf sütü", tekrarlı "+ 2× Ekstra shot"; menü bileşeni
 * "Ana yemek: Burger" ve altında kendi seçenekleri. Aynı bileşenin tekrarları birleşir.
 */
export function childRows(children: readonly TicketChildLine[], depth = 0): ChildRow[] {
  const out: ChildRow[] = [];
  const merged: { c: TicketChildLine; n: number; total: number; key: string }[] = [];
  for (const c of children) {
    if (c.kind === 'PORTION') continue;
    const key = c.kind === 'COMPONENT' ? `${c.slotName}|${c.menuItemId}|${c.name}|${c.children.map((x) => `${x.optionId}*${x.unitQuantity}`).join(',')}` : `o|${c.id}`;
    const hit = merged.find((m) => m.key === key);
    if (hit) {
      hit.n += c.unitQuantity || 1;
      hit.total += c.total;
    } else merged.push({ c, n: c.unitQuantity || 1, total: c.total, key });
  }
  for (const { c, n, total } of merged) {
    const times = n > 1 ? `${qtyText(n)}× ` : '';
    if (c.kind === 'COMPONENT') {
      out.push({ text: `${c.slotName ? `${c.slotName}: ` : ''}${times}${c.name}`, amount: 0, depth });
      out.push(...childRows(c.children, depth + 1));
    } else out.push({ text: `+ ${times}${c.name}`, amount: total, depth });
  }
  return out;
}

/** "az önce" ya da "12 dk önce". */
const sinceText = (min: number | null) => (min === null ? '' : min < 1 ? 'az önce' : `${durationText(min)} önce`);

const qtyBtn = (border: string) => ({ border: `1px solid ${border}`, borderRadius: '10px', width: 44, height: 44 });
