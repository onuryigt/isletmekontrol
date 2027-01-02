import { Box, Button, Divider, Stack, Typography } from '@mui/material';
import { fmtMoney } from '../../lib/format';
import { knownPhrase, say } from './delivery/guestSay';

function text(value: unknown) {
  if (typeof value !== 'string') throw new Error();
  return value;
}
function quantity(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error();
  return value.toLocaleString('tr-TR');
}
function receiptDetail(value: unknown) {
  if (typeof value === 'string') return value;
  const d = record(value);
  const name = text(d.name);
  return d.quantity === undefined || d.quantity === 1 ? name : quantity(d.quantity) + ' × ' + name;
}
function cents(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error();
  return value;
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
  return value as Record<string, unknown>;
}
function list(value: unknown) {
  if (!Array.isArray(value)) throw new Error();
  return value.map(record);
}

// Yalnız müşteriye gösterilen alanları tut. Tutarları yeniden hesaplama.
export function parseReceipt(value: unknown, lang = 'tr') {
  const r = record(value);
  if (r.fiscal !== false || (r.status !== 'OPEN' && r.status !== 'PAID')) throw new Error();
  const currency = text(r.currency);
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error();
  const date = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : lang === 'en' ? 'en-GB' : lang, {
    timeZone: text(r.timezone), dateStyle: 'medium', timeStyle: 'short',
  });
  return {
    currency, status: r.status, business: typeof r.business === 'string' ? r.business : text(record(r.business).name),
    branch: text(r.branchName), table: text(r.tableName ?? ''), number: cents(r.ticketNumber),
    opened: date.format(new Date(text(r.openedAt))),
    closed: r.closedAt ? date.format(new Date(text(r.closedAt))) : '',
    footer: text(r.footer ?? ''),
    /** Puanı alınmamış fiş: müşteri uygulamasının belirteci. Eski sunucuda yok. */
    claim: r.claim ? text(record(r.claim).appToken) : '',
    lines: list(r.lines).map(l => {
      if (l.treat != null && typeof l.treat !== 'boolean') throw new Error();
      return {
        name: text(l.name), quantity: quantity(l.quantity), unit: text(l.unit ?? ''),
        price: cents(l.unitPrice), total: cents(l.total), treat: l.treat === true, discount: cents(l.discount ?? 0),
        details: (Array.isArray(l.detail) ? l.detail : []).map(receiptDetail).join(' · '),
      };
    }),
    subtotal: cents(r.subtotal), discount: cents(r.discountTotal), treats: cents(r.treatTotal),
    service: cents(r.serviceCharge), total: cents(r.total), paid: cents(r.paidTotal), refunded: cents(r.refundedTotal),
    taxes: list(r.taxes).map(t => ({ rate: cents(t.rateBp) / 100, base: cents(t.base), tax: cents(t.tax) })),
    payments: list(r.payments).map(p => ({ name: text(p.name), amount: cents(p.amount), tip: cents(p.tip ?? 0) })),
  };
}

function Row({ label, amount, bold = false }: { label: string; amount: string; bold?: boolean }) {
  return <Stack direction="row" justifyContent="space-between" gap={1}
    sx={{ fontWeight: bold ? 700 : 400, fontSize: bold ? '1.15rem' : 'inherit' }}>
    <span>{label}</span>{/* Sağdan sola yazıda eksi işareti tutarın sonuna kaymasın. */}<Box component="span" dir="ltr" sx={{ textAlign: 'right' }}>{amount}</Box>
  </Stack>;
}

// Tarayıcının yazdırma üstbilgisinde özel bağlantıyı bırakma.
function printReceipt() {
  const { href, pathname } = window.location;
  const state = window.history.state;
  window.history.replaceState(state, '', pathname);
  try { window.print(); }
  finally { window.history.replaceState(state, '', href); }
}

/** Misafirin telefonunun dilinde; ürün adı, seçim ve işletmenin alt yazısı yazıldığı gibi kalır. */
export function DigitalReceipt({ bill: b, refresh, onClaim, lang = 'tr' }: { bill: ReturnType<typeof parseReceipt>; refresh: () => void; onClaim: (appToken: string) => void; lang?: string }) {
  const money = (n: number) => fmtMoney(n, b.currency);
  return <Stack component="article" spacing={2} sx={{ fontVariantNumeric: 'tabular-nums' }}>
    <Box textAlign="center">
      <Typography variant="h5" component="h1" fontWeight={700}>{b.business}</Typography>
      <Typography color="text.secondary">{b.branch}</Typography>
      <Typography variant="overline">{say(lang, 'Dijital fiş')} · {say(lang, b.status === 'PAID' ? 'Ödendi' : 'Hesap açık')}</Typography>
    </Box>
    {b.claim && <Stack spacing={0.5} sx={{ displayPrint: 'none', textAlign: 'center' }}>
      <Button variant="contained" size="large" onClick={() => onClaim(b.claim)}>{say(lang, 'Puanımı al')}</Button>
      <Typography variant="body2" color="text.secondary">{say(lang, 'Kartınızı göstermediyseniz bu fişin puanını şimdi alabilirsiniz.')}</Typography>
    </Stack>}
    <Stack spacing={0.5}>
      <Row label={say(lang, 'Adisyon #{n}', { n: b.number })} amount={b.table} />
      <Row label={say(lang, 'Açılış')} amount={b.opened} />
      {b.closed && <Row label={say(lang, 'Kapanış')} amount={b.closed} />}
    </Stack>
    <Divider />
    {b.lines.map((l, i) => <Box key={i} sx={{ breakInside: 'avoid' }}>
      <Row label={l.name} amount={l.treat ? say(lang, 'İkram') : money(l.total)} />
      <Typography variant="body2" color="text.secondary">
        {l.quantity} {l.unit || say(lang, 'adet')} × {money(l.price)}{l.details && ' · ' + l.details}
      </Typography>
      {!l.treat && l.discount > 0 && <Typography variant="body2">{say(lang, 'Satır indirimi')} {money(l.discount)}</Typography>}
    </Box>)}
    <Divider />
    <Stack spacing={0.75} sx={{ breakInside: 'avoid' }}>
      <Row label={say(lang, 'Ara toplam')} amount={money(b.subtotal)} />
      {b.treats > 0 && <Row label={say(lang, 'İkram toplamı')} amount={money(-b.treats)} />}
      {b.discount > 0 && <Row label={say(lang, 'İndirim')} amount={money(-b.discount)} />}
      {b.service > 0 && <Row label={say(lang, 'Servis')} amount={money(b.service)} />}
      <Row label={say(lang, 'Toplam')} amount={money(b.total)} bold />
      {b.taxes.map((t, i) => <Typography key={i} variant="body2" color="text.secondary">
        {say(lang, 'KDV %{oran} · Matrah {matrah} · Vergi {vergi}', { oran: t.rate.toLocaleString('tr-TR'), matrah: money(t.base), vergi: money(t.tax) })}
      </Typography>)}
    </Stack>
    <Stack spacing={0.75}>
      {b.payments.map((p, i) => <Box key={i}>
        <Row label={knownPhrase(p.name) ? say(lang, p.name) : p.name} amount={money(p.amount)} />
        {p.tip > 0 && <Row label={say(lang, 'Bahşiş')} amount={money(p.tip)} />}
      </Box>)}
      <Row label={say(lang, 'Ödenen')} amount={money(b.paid)} />
      {b.status === 'OPEN' && b.paid > 0 && b.total > b.paid && <Row label={say(lang, 'Kalan')} amount={money(b.total - b.paid)} bold />}
      {b.refunded > 0 && <Row label={say(lang, 'İade edilen')} amount={money(b.refunded)} />}
    </Stack>
    {b.footer && <Typography textAlign="center" whiteSpace="pre-line">{b.footer}</Typography>}
    <Typography textAlign="center" fontWeight={600}>{say(lang, 'Mali değeri yoktur')}</Typography>
    <Stack spacing={1} sx={{ displayPrint: 'none' }}>
      <Button variant={b.claim ? 'outlined' : 'contained'} size="large" onClick={printReceipt}>{say(lang, 'Yazdır / PDF kaydet')}</Button>
      <Button size="large" onClick={refresh}>{say(lang, 'Fişi yenile')}</Button>
    </Stack>
  </Stack>;
}
