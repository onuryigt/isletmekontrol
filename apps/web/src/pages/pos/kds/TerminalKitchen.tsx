import { splitContext } from '../../../i18n';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import { NoteKeyboard } from '../NoteKeyboard';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { printRequest } from '../printRequest';
import { callLabel } from '../reasonLabel';
import { useLanguage, useSteadyText } from '../terminalLanguage';
import { UserError } from '../../../lib/userError';
import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import type { Ticket, TicketCommand } from '../../../lib/pos';
import { posPhrase } from '../../../lib/posPhrases';
import type { PosSettingsValues } from '../../../lib/posFloor';
import { Check, Pick, Row, callKinds, names } from '../../panel/pos/KitchenPanel';
import { ring, useClock } from '../deviceScreen';
import type { Display } from '../display/CustomerDisplayPage';
import { lastChange, paymentQr, paymentStatus } from '../payment/paymentModel';
import { connectLive } from '../liveStream';
import { newOpId, type PosApi } from '../posApi';

interface Status {
  printers: { id: string; name: string; deviceType: string; kind: string; lastErrorCode: string }[];
  billPrinterId?: string; paymentDrawerEnabled?: boolean; warnings: string[]; indicator: Record<string, { label: string }>; printerMessages: boolean; scaleEnabled: boolean; canOpenDrawer: boolean;
}
interface Call { id: string; status: string; tableId: string; tableName: string; kindLabel: string }
interface Failure { id: string; revision?: string; retrying?: boolean; printerName: string; errorCode: string; error: string }
interface Course { number: number; name: string; status: string; pending: number; ready: boolean; unskipUntil?: string }
export interface Summary {
  ticketId: string; splitSetComponents?: boolean; courseNames: string[]; coursesEnabled: boolean; callNumberMode: string; callNumber?: string;
  courses: Course[];
  lines: { lineId: string; parentLineId?: string; name: string; quantity: number; course: number | null; status: string; sent: boolean }[];
  print: { pending: number; printed: number; failed: number; noBridge: boolean; failures: Failure[] };
}
interface Events {
  ready?: Record<string, string>;
  seen?(tableId: string): void;
  displayError?(message: string): void;
  displayId?: string;
  selectDisplay?(id: string): void;
  api?: PosApi; status?: Status; calls: Call[]; revision: number; refresh(): void; second?(): void; project?(data: Display | null): void }
const Ctx = createContext<Events>({ calls: [], revision: 0, refresh: () => { } });
export const useStationEvents = () => useContext(Ctx);

export function KitchenEvents({ api, settings, children, currency }: { currency?: string; api: PosApi; settings: PosSettingsValues; children: ReactNode }) {
  const { t: tr } = useLanguage();
  const say = useSteadyText();
  const [status, set] = useState<Status>();
  const [calls, list] = useState<Call[]>([]);
  const [routing, setRouting] = useState<{ api: PosApi; enabled: boolean }>();
  const receives = routing?.api === api ? routing.enabled : settings.waiterCalls;
  const [notice, tell] = useState('');
  const [ready, setReady] = useState<Record<string, string>>({});
  const [displayId, selectDisplay] = useState('');
  const seen = useCallback((tableId: string) => setReady(old => {
    if (!old[tableId]) return old;
    const next = { ...old };
    delete next[tableId];
    return next;
  }), []);
  const [revision, bump] = useState(0);
  const [error, fail] = useState<unknown>();
  const channel = useRef<BroadcastChannel | null>(null);
  const refresh = () => bump(n => n + 1);
  type Background = Pick<Display, 'business' | 'slides' | 'wifi' | 'design'> & { showTicket: boolean };
  const background = useRef<Background | undefined>(undefined);
  const [windowKey, opened] = useState('');
  // The second window remains paired while the cashier returns to the floor.
  // Never retain or replay a cart after its SaleScreen has unmounted.
  const saleMounted = useRef(false);
  const idle = () => channel.current?.postMessage(background.current && navigator.onLine
    ? { ...background.current, currency, mode: 'IDLE', serverNow: new Date().toISOString() } : null);
  const project = (data: Display | null) => {
    saleMounted.current = !!data;
    if (!data) return idle();
    const options = background.current;
    if (!options || !navigator.onLine) return channel.current?.postMessage(null);
    const state = options.showTicket ? data : { mode: 'IDLE', serverNow: data.serverNow };
    channel.current?.postMessage({ ...state, ...options, currency: data.currency ?? currency });
  };
  useEffect(() => {
    if (!windowKey) return;
    // Geciken ayar yanıtı daha sonra gizlenen adisyonu yeniden göstermesin.
    let sequence = 0;
    const load = async () => {
      const request = ++sequence;
      try {
        const result = await api.kitchenGet<Background>('customer-display/local');
        if (request !== sequence) return;
        background.current = result;
        if (!saleMounted.current || !result.showTicket) idle();
      } catch {
        if (request !== sequence) return;
        background.current = undefined;
        channel.current?.postMessage(null);
      }
    };
    void load();
    const timer = setInterval(load, 15000);
    const heartbeat = setInterval(() => { if (!saleMounted.current) idle(); }, 2000);
    return () => { sequence++; clearInterval(timer); clearInterval(heartbeat); };
  }, [windowKey, api, currency]);
  const second = () => {
    channel.current?.postMessage(null);
    channel.current?.close();
    const key = newOpId();
    background.current = undefined;
    opened(key);
    channel.current = new BroadcastChannel('pos-display-' + key);
    window.open('/satis/musteri-ekrani#' + key, '_blank', 'noopener,noreferrer');
  };
  useEffect(() => () => { channel.current?.postMessage(null); channel.current?.close(); channel.current = null; }, []);
  useEffect(() => {
    let live = true;
    const load = () => {
      api.kitchenGet<Status>('print/status').then(s => { if (live && s?.printers) set(s); }, () => { if (live) set(undefined); });
      if (receives) api.kitchenGet<{ calls: Call[] }>('waiter-calls').then(s => { if (live) list(s.calls ?? []); }, () => { });
      else list([]);
    };
    load();
    const timer = setInterval(load, 10000);
    return () => { live = false; clearInterval(timer); };
  }, [api, receives, revision]);
  useEffect(() => {
    let enabled = settings.waiterCalls;
    let bell = settings.waiterCallBell;
    return connectLive({
      path: '/pos/terminal-events/stream', headers: api.streamHeaders, fetchImpl: api.streamFetch,
      onStatus: () => { }, onReconnected: refresh,
      onEvent: e => {
        if (e.type === 'hello' || e.type === 'settings') {
          const prefs = e as { waiterCalls?: boolean; waiterCallBell?: boolean };
          enabled = prefs.waiterCalls ?? settings.waiterCalls;
          bell = prefs.waiterCallBell ?? settings.waiterCallBell;
          setRouting({ api, enabled });
        }
        const { data } = e as { data?: { action: string; tableId?: string; tableName: string; courseName: string; errorCode: string } };
        if (e.type === 'barcode') {
          const code = (e as { data?: { code: string } }).data?.code;
          if (code) window.dispatchEvent(new CustomEvent('pos-barkod', { detail: code }));
          return;
        }
        if (e.type === 'waiter_call' && enabled && data?.action === 'CREATED' && bell) ring();
        if (e.type === 'course_ready' && data) {
          const tableId = data.tableId;
          if (tableId) setReady(old => ({ ...old, [tableId]: data.courseName }));
          else tell(say('{name} hazır', '{name} ready', { name: data.courseName }));
          if (settings.orderBell) ring();
        }
        if (e.type === 'print_failed') tell(data?.errorCode === 'DELIVERY_UNKNOWN' ? say('Teslim belirsiz · Çıktıyı kontrol edin', 'Delivery unknown · Check the printout') : say('Fiş basılamadı · {code}', 'Receipt not printed · {code}', { code: data?.errorCode ?? '' }));
        if (!['hello', 'ping'].includes(e.type)) refresh();
      },
    });
  }, [api, settings.waiterCalls, settings.waiterCallBell, settings.orderBell, say]);
  return <Ctx.Provider value={{ api, status, calls, ready, seen, displayError: tell, displayId, selectDisplay, revision, refresh, second, project }}>
    {children}
    <Stack spacing={1} sx={{ position: 'fixed', bottom: 8, left: 8, zIndex: 1250, maxHeight: '33vh', maxWidth: '95vw', overflow: 'auto' }}>
      <ErrorAlert error={error} />
      {notice && <Alert onClose={() => tell('')}>{notice}</Alert>}
      {calls.map(c => <Alert severity="info" key={c.id} action={<Button onClick={() => api.kitchenPost('waiter-calls/' + c.id + (c.status === 'OPEN' ? '/ack' : '/done')).then(refresh, fail)}>{c.status === 'OPEN' ? tr('Üstlen', 'Accept') : tr('Tamamla', 'Complete')}</Button>}>{c.tableName} · {callLabel(c.kindLabel, tr)}</Alert>)}
    </Stack>
  </Ctx.Provider>;
}

export function CallBadge({ id }: { id: string }) {
  const { t: tr } = useLanguage();
  const { calls, ready } = useStationEvents();
  const call = calls.find(c => c.tableId === id);
  return <>
    {ready?.[id] && <Box component="span" sx={{ fontWeight: 700 }}>{tr('{name} hazır', '{name} ready', { name: ready[id] })}</Box>}
    {call && <Box component="span" sx={{ fontWeight: 700 }}>{tr('Çağrı', 'Call')}: <span>{callLabel(call.kindLabel, tr)}</span></Box>}</>;
}

export function useKitchenTicket(api: PosApi, ticket: Ticket | null | undefined, paying: boolean, paid: Ticket | null, currency?: string) {
  const events = useStationEvents();
  const say = useSteadyText();
  const [summary, set] = useState<Summary>();
  const id = ticket?.id;
  const tableId = ticket?.tableId;
  useEffect(() => { if (tableId) events.seen?.(tableId); }, [tableId, events.seen, events.ready]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    const load = () => api.kitchenGet<Summary>('kitchen/tickets/' + id).then(s => { if (active) set(s); }, () => { });
    void load();
    const timer = setInterval(load, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [api, id, ticket?.version, events.revision]);
  const mode = paid ? 'DONE' : !ticket ? 'IDLE' : paying ? 'PAYING' : 'CART';
  const t = paid ?? ticket;
  const last = t?.payments?.filter(p => paymentStatus(p) === 'SUCCESS').at(-1)?.foreign;
  const changeDue = paid ? lastChange(paid) : undefined;
  // Terminal karekodu ilk bekleme bildiriminden sonra aynı adisyon sürümüne yazabilir.
  const qrPayment = mode === 'PAYING' ? t?.payments.filter(p => p.source === 'QR').at(-1) : undefined;
  const project = useRef(events.project);
  project.current = events.project;
  useEffect(() => {
    const update = () => project.current?.({
      mode, currency, serverNow: new Date().toISOString(), business: { name: '' }, slides: [], wifi: [], changeDue,
      qr: paymentQr(qrPayment, Date.now()),
      cart: t ? {
        ...(last && { foreign: { code: last.code, amount: last.amount, rate: last.rate } }),
        number: t.number, total: t.total, treatTotal: t.treatTotal, remaining: t.remaining ?? Math.max(0, t.total - t.paidTotal), lines: t.lines.map(l => ({ id: l.id, name: l.name, quantity: l.quantity, net: l.netAfterDiscounts ?? l.netTotal ?? l.displayTotal })) } : undefined,
    });
    update();
    const timer = setInterval(update, 2000);
    return () => clearInterval(timer);
  }, [t, mode, qrPayment, changeDue, currency]);
  useEffect(() => {
    const timer = setTimeout(() => void api.kitchenPost('customer-display/push', { mode, ticketId: t?.id, displayId: events.displayId || undefined })
      .catch(() => { if (events.displayId) events.displayError?.(say('Seçili müşteri ekranına ulaşılamadı. Eşlemeyi kontrol edin.', 'The selected customer display could not be reached. Check the pairing.')); }), 80);
    return () => clearTimeout(timer);
  }, [api, mode, events.displayId, t?.id, t?.version, qrPayment?.qrSvg, say]);
  useEffect(() => () => { project.current?.(null); void api.kitchenPost('customer-display/push', { mode: 'IDLE' }).catch(() => { }); }, [api]);
  return summary?.ticketId === id ? summary : undefined;
}

export function KitchenTools({ api, ticket, summary, send, disabled, open, toggle, canReprint = true }: { api: PosApi; ticket?: Ticket | null; summary?: Summary; send: (cmd: TicketCommand) => Promise<Ticket>; disabled: boolean; open: boolean; toggle: (v: boolean) => void; /** POS_REPRINT yoksa "Son fişi bas" gizlenir. */ canReprint?: boolean }) {
  const { t: tr } = useLanguage();
  const { status, refresh, second, displayId, selectDisplay } = useStationEvents();
  const [displays, setDisplays] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!open || !api.kitchenGet) return;
    let active = true;
    void api.kitchenGet<{ displays: typeof displays }>('customer-display/local')
      .then(r => { if (active) setDisplays(r.displays ?? []); }, e => { if (active) fail(e); });
    return () => { active = false; };
  }, [api, open]);
  const [selected, select] = useState<string[]>([]);
  const [hold, wait] = useState(true);
  const [course, choose] = useState('1');
  const [printerId, pick] = useState('');
  const [message, write] = useState('');
  const [number, numbered] = useState('');
  const [busy, block] = useState(false);
  const [error, fail] = useState<unknown>();
  const [notice, tell] = useState('');
  const now = useClock();
  const print = ticket && summary?.ticketId === ticket.id ? summary.print : undefined;
  const actionLock = useRef(false);
  const [handled, markHandled] = useState(() => new Map<string, string>());
  const hasRevision = (f: Failure) => typeof f.revision === 'string' && f.revision.length > 0 &&
    f.revision.length <= 150 && f.revision === f.revision.trim();
  const blocked = (f: Failure) => disabled || busy || f.retrying === true || f.errorCode === 'DELIVERY_UNKNOWN' ||
    !hasRevision(f) || handled.get(f.id) === f.revision;
  const printers = status?.printers.filter(p => p.kind === 'PRINTER' && p.deviceType !== 'LABEL');
  async function act<T>(run: () => Promise<T>, text: string | ((result: T) => string) = tr('Kaydedildi.', 'Saved.')) {
    if (busy || actionLock.current) return;
    actionLock.current = true;
    block(true); fail(undefined); tell('');
    try { const result = await run(); tell(typeof text === 'function' ? text(result) : text); refresh(); } catch (err) { fail(err); } finally { actionLock.current = false; block(false); }
  }
  function recoverPrint(f: Failure, action: 'retry' | 'reroute') {
    const expectedRevision = f.revision;
    if (!expectedRevision || blocked(f) || (action === 'reroute' && !printerId)) return;
    const remember = () => markHandled(old => new Map(old).set(f.id, expectedRevision));
    void act(async () => {
      try {
        await api.kitchenPost('print/jobs/' + f.id + '/' + action,
          action === 'retry' ? { expectedRevision } : { expectedRevision, printerId });
        remember();
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 409) throw err;
        remember();
        refresh();
        throw new ApiError(409, tr('Baskı durumu değişti. İşlem tekrarlanmadı. Güncel fişi ve yazıcı çıktısını kontrol edin.', 'The print status changed. The action was not repeated. Check the current receipt and the printout.'));
      }
    }, tr('Baskı isteği kuyruğa alındı.', 'Print request queued.'));
  }
  // Hızlı yanıt çift dokunuşu iki baskıya dönüştürmesin. Masa değişince
  // yeni hesap beklemez, önceki hesaba dönünce koruma sürer.
  const [recentPrints, setRecentPrints] = useState<ReadonlySet<string>>(new Set());
  const billKey = 'bill:' + ticket?.id;
  const holdPrint = (key: string) => {
    setRecentPrints(keys => new Set(keys).add(key));
    window.setTimeout(() => setRecentPrints(keys => {
      const next = new Set(keys);
      next.delete(key);
      return next;
    }), 2000);
  };
  const command = (cmd: TicketCommand) => act(async () => {
    try { await send(cmd); } finally {
      if (cmd.type === 'PRINT_BILL') holdPrint(billKey);
    }
    select([]);
  });
  const lineIds = selected.filter(id => summary?.lines.some(l => l.lineId === id));
  const hasChild = summary?.lines.some(l => l.parentLineId && lineIds.includes(l.lineId));
  const [dismissed, dismiss] = useState(false);
  useEffect(() => { dismiss(false); numbered(''); select([]); }, [ticket?.id]);
  const courseLabel = (n: number) => summary?.courseNames[n - 1] ? n + '. ' + summary.courseNames[n - 1] : tr('{n}. marş', 'Course {n}', { n });
  const askNumber = !dismissed && ticket && summary?.ticketId === ticket.id && summary.callNumberMode === 'MANUAL' && !summary.callNumber;
  const defaultName = printers?.find(p => p.id === status?.billPrinterId)?.name;
  const saveNumber = () => command({ type: 'SET_CALL_NUMBER', callNumber: number.trim() });
  const request = (kind: 'TEST' | 'MESSAGE' | 'REPRINT_BILL') => act(async () => {
    const reprint = kind === 'REPRINT_BILL';
    const last = reprint ? (await api.listTickets('RECENT'))[0] : undefined;
    if (reprint && !last) throw new UserError(tr('Son adisyon bulunamadı.', 'No recent ticket found.'));
    const result = await printRequest(api, {
      kind, clientRequestId: newOpId(), printerId: printerId || undefined,
      ...(last ? { ticketId: last.id } : { message: kind === 'MESSAGE' ? message : undefined, tableId: ticket?.tableId ?? undefined, ticketId: ticket?.id }),
    }, tr, reprint ? tr('Son fiş kuyruğa alındı.', 'Last receipt queued.') : tr('İş kuyruğa alındı.', 'Job queued.')).finally(() => {
      // Köprü kapalıyken uyarı gelir ama fiş zaten kuyruğa girmiş olabilir.
      if (reprint) holdPrint('last');
    });
    if (kind === 'MESSAGE') write('');
    return result;
  }, result => result);
  return <>
    <Box data-ticket-secondary><Row>
      <Button variant="outlined" onClick={() => toggle(true)}>{tr('Mutfak ve fiş', 'Kitchen and receipt')}</Button>
      {ticket && <Button startIcon={<PrintOutlinedIcon />} disabled={busy || disabled || recentPrints.has(billKey)} onClick={() => command({ type: 'PRINT_BILL' })}>{tr('Hesap yazdır', 'Print bill')}</Button>}
      <DrawerShortcut />
    </Row></Box>
    <Row>
      {print && <small data-ticket-secondary={!print.pending && !print.printed && !print.failed ? '' : undefined}>{tr('Bekliyor {a} · Basıldı {b} · Hata {c}', 'Waiting {a} · Printed {b} · Failed {c}', { a: print.pending, b: print.printed, c: print.failed })}</small>}
      {(print?.noBridge || !!status?.warnings.length) && <strong role="alert">{print?.noBridge ? tr('Köprü yok · Mutfağa gitmedi', 'No print bridge · Not sent to kitchen') : posPhrase(status?.warnings[0] ?? '', tr)}</strong>}
      {print?.failures.map(f => <strong key={f.id}>{f.errorCode === 'DELIVERY_UNKNOWN' ? tr('Teslim belirsiz', 'Delivery unknown') + ' · ' + f.printerName : f.retrying ? tr('Otomatik baskı tekrarı bekleniyor', 'Waiting for automatic reprint') + ' · ' + f.printerName : f.errorCode}</strong>)}
      {!ticket?.tableId && summary?.courses.filter(c => c.ready).map(c => <strong key={c.number}>{tr('{name} hazır', '{name} ready', { name: c.name })}</strong>)}
    </Row>
    {!open && <><ErrorAlert error={error} />{notice && <Alert onClose={() => tell('')}>{notice}</Alert>}</>}
    {!open && askNumber && <Row>
      <TextField size="small" label={tr('Sipariş zil numarası', 'Order buzzer number')} value={number} onChange={e => numbered(e.target.value)} />
      <Button disabled={disabled || busy || !number.trim()} onClick={saveNumber}>{tr('Zili kaydet', 'Save buzzer')}</Button>
      <Button onClick={() => dismiss(true)}>{tr('Sonra sor', 'Ask later')}</Button>
    </Row>}
    <Dialog open={open} onClose={() => toggle(false)} fullWidth maxWidth="md">
      <DialogTitle>{tr('Mutfak ve fiş', 'Kitchen and receipt')} {ticket && '#' + ticket.number}</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
        <ErrorAlert error={error} />{notice && <Alert severity="success">{notice}</Alert>}
        {status && <Row>{Object.values(status.indicator).map(x => <strong key={x.label}>{posPhrase(x.label, tr)}</strong>)}</Row>}
        {status?.warnings.map(w => <Alert key={w} severity="warning">{posPhrase(w, tr)}</Alert>)}
        {ticket && summary && <>
          {ticket.tableId && summary.courses.filter(c => c.ready).map(c =>
            <Alert key={c.number} severity="success">{tr('{name} hazır', '{name} ready', { name: c.name })}</Alert>)}
          {hasChild && <Alert severity="info">{tr('Bileşenler ayrı işlenir. Kısmi gönderimde yalnız seçilenler hemen gider. Diğer bileşenler ayrı marşta bekler.', 'Components are handled separately. In a partial send only the selected ones go at once. The others wait in a separate course.')}</Alert>}
          {summary.lines.filter(l => !l.parentLineId || summary.splitSetComponents !== false).map((l, index, lines) => <Stack key={l.lineId}>
            {summary.coursesEnabled && (!index || lines[index - 1].course !== l.course) &&
              <strong>{l.course ? summary.courseNames[l.course - 1] || tr('{n}. marş', 'Course {n}', { n: l.course }) : tr('Marşsız', 'No course')}</strong>}
            <Row>
            <Check label={(l.parentLineId ? '↳ ' : '') + l.quantity + ' × ' + l.name} value={selected.includes(l.lineId)} onChange={on => select(on ? [...selected, l.lineId] : selected.filter(x => x !== l.lineId))} />
            {l.course && courseLabel(l.course)} {({ HELD: tr('Bekliyor', 'Waiting'), SENT: tr('Gönderildi', 'Sent'), PREPARING: tr('Hazırlanıyor', 'Preparing'), READY: tr('Hazır', 'Ready'), SERVED: tr('Servis edildi', 'Served') } as Record<string, string>)[l.status] ?? (l.sent ? tr('Kayıtlı', 'Saved') : tr('Taslak', 'Draft'))}
          </Row></Stack>)}
          <Row>
            <Button variant="contained" disabled={busy || disabled || (hasChild && (!summary.coursesEnabled || !ticket.tableId))} onClick={() => command({ type: 'SEND', lineIds, holdCourses: hold })}>{lineIds.length ? tr('Seçilenleri gönder', 'Send selected') : tr('Tümünü gönder', 'Send all')}</Button>
            <Button disabled={busy || disabled} onClick={() => command({ type: 'RESEND', lineIds })}>{tr('Yeniden bas', 'Print again')}</Button>
            <Button disabled={busy || disabled} onClick={() => command({ type: 'MARK_SERVED', lineIds })}>{tr('Servis edildi', 'Served')}</Button>
          </Row>
          {summary.coursesEnabled && ticket.tableId && <>
            <Row>
              <Check label={tr('Sonraki marşları beklet', 'Hold next courses')} value={hold} onChange={wait} />
              <Pick label={tr('Marş', 'Course')} value={course} options={Object.fromEntries(Array.from({ length: 9 }, (_, i) => [i + 1, courseLabel(i + 1)]))} onChange={choose} />
              <Button disabled={!selected.length || busy || disabled} onClick={() => command({ type: 'ASSIGN_COURSE', course: +course, lineIds: selected })}>{tr('Marşa ata', 'Assign to course')}</Button>
            </Row>
            {summary.courses.filter(c => c.pending).map(c => <Row key={c.number}><strong>{tr('{n}. {name} · {count} bekliyor', '{n}. {name} · {count} waiting', { n: c.number, name: c.name, count: c.pending })}</strong>
              <Button disabled={disabled || busy} onClick={() => command({ type: 'FIRE_COURSE', course: c.number })}>{tr('Marşı gönder', 'Send course')}</Button>
              {c.status === 'HELD' ? <Button disabled={busy || disabled} onClick={() => command({ type: 'SKIP_COURSE', course: c.number })}>{tr('Atla', 'Skip')}</Button> :
                c.unskipUntil && now < Date.parse(c.unskipUntil) ? <Button disabled={disabled || busy} onClick={() => command({ type: 'UNSKIP_COURSE', course: c.number })}>{tr('Atlamayı geri al', 'Undo skip')}</Button> : tr('Atlandı', 'Skipped')}
            </Row>)}
          </>}
          {summary.callNumberMode === 'MANUAL' && <Row><TextField size="small" label={tr('Zil numarası', 'Buzzer number')} placeholder={summary.callNumber} value={number} onChange={e => numbered(e.target.value)} />
            <Button disabled={busy || disabled} onClick={() => command({ type: 'SET_CALL_NUMBER', callNumber: number })}>{tr('Numarayı kaydet', 'Save number')}</Button></Row>}
          {ticket.tableId && <Row>{Object.entries(callKinds).map(([kind, label]) => <Button key={kind} disabled={busy} onClick={() => act(() => api.kitchenPost('waiter-calls', { tableId: ticket.tableId, kind }), tr('Çağrı gönderildi.', 'Call sent.'))}>{tr('{ne} iste', 'Request: {ne}', { ne: callLabel(splitContext(label).text, tr) })}</Button>)}</Row>}
        </>}
        <Row>
          <Pick label={tr('Yazıcı', 'Printer')} empty={defaultName || tr('Varsayılan', 'Default')} value={printerId} options={names(printers)} onChange={pick} />
          {ticket && <Button disabled={busy || disabled || recentPrints.has(billKey)} onClick={() => command({ type: 'PRINT_BILL', printerId: printerId || undefined })}>{tr('Hesap fişi', 'Bill receipt')}</Button>}
          {canReprint && <Button disabled={busy || recentPrints.has('last')} onClick={() => request('REPRINT_BILL')}>{tr('Son fişi bas', 'Print last receipt')}</Button>}
          <Button disabled={busy || !printerId} onClick={() => request('TEST')}>{tr('Yazıcıyı dene', 'Test printer')}</Button>
        </Row>
        {print?.failures.map(f => <Row key={f.id}>{f.printerName} · {f.errorCode} {posPhrase(f.error, tr)}
          {f.errorCode === 'DELIVERY_UNKNOWN' ? <strong role="alert">{tr('Teslim belirsiz. Tekrar basmadan önce yazıcıyı ve köprüyü kontrol edin.', 'Delivery unknown. Check the printer and the print bridge before printing again.')}</strong> :
          f.retrying ? <strong role="status">{tr('Baskı otomatik olarak yeniden denenecek. Yazıcı çıktısını kontrol edin.', 'Printing will be retried automatically. Check the printout.')}</strong> : <>
          {!hasRevision(f) && <Alert severity="warning" action={<Button disabled={busy} onClick={refresh}>{tr('Fişleri yenile', 'Refresh receipts')}</Button>}>
            {tr('Baskı kaydının sürümü eksik. Yeniden göndermeden önce fişleri yenileyin.', 'The print record has no version. Refresh the receipts before sending again.')}
          </Alert>}
          <Button disabled={blocked(f)} onClick={() => recoverPrint(f, 'retry')}>{tr('Yeniden dene', 'Try again')}</Button>
          <Button disabled={blocked(f) || !printerId} onClick={() => recoverPrint(f, 'reroute')}>{tr('Seçilen yazıcıya gönder', 'Send to selected printer')}</Button></>}
        </Row>)}
        {status?.printerMessages && <Row>
          <NoteKeyboard value={message} onChange={value => write([...value].slice(0, 200).join(''))} label={tr('Yazıcıya mesaj', 'Message to printer')} maxLength={200} disabled={busy}>
            <TextField label={tr('Yazıcıya mesaj', 'Message to printer')} size="small" value={message} helperText={[...message].length + '/200'} onChange={e => write([...e.target.value].slice(0, 200).join(''))} />
          </NoteKeyboard>
          <Button disabled={busy || !printerId || !message.trim() || [...message].length > 200} onClick={() => request('MESSAGE')}>{tr('Mesaj gönder', 'Send message')}</Button>
        </Row>}
        {status?.canOpenDrawer && <Row>
          <DrawerShortcut />
          {status.paymentDrawerEnabled === false && tr('Ödemede otomatik açma kapalı', 'Automatic opening on payment is off')}
        </Row>}
        {displays.length || displayId ? <Pick label={tr('Müşteri ekranı', 'Customer display')} empty={tr('Tüm bağlı ekranlar', 'All connected displays')} value={displayId ?? ''}
          options={names(displays)} onChange={id => selectDisplay?.(id)} /> :
          <Alert severity="info">{tr('Eşlenmiş ekran yok. Panelden bir müşteri ekranı bağlayabilir veya ikinci pencereyi kullanabilirsiniz.', 'No paired display. Connect a customer display from the panel or use the second window.')}</Alert>}
        <Button onClick={second}>{tr('Müşteri ekranını ikinci pencerede aç', 'Open customer display in a second window')}</Button>
      </Stack></DialogContent>
      <DialogActions><Button onClick={() => toggle(false)}>{tr('Kapat', 'Close')}</Button></DialogActions>
    </Dialog>
  </>;
}

/** Aynı yetki ve kayıt akışı masada, adisyonda ve fiş araçlarında kullanılır. */
export function DrawerShortcut() {
  const { t: tr } = useLanguage();
  const { api, status, refresh } = useStationEvents();
  const [drawerOpen, drawer] = useState(false);
  const [reason, why] = useState('NO_SALE');
  const [note, explain] = useState('');
  const [busy, block] = useState(false);
  const [error, fail] = useState<unknown>();
  const [opened, tell] = useState(false);
  if (!api || !status?.canOpenDrawer) return null;
  const openDrawer = async () => {
    if (busy) return;
    block(true); fail(undefined);
    try {
      const r = await api.kitchenPost<{ ok: boolean; error: string }>('drawer/open', { reason, note, clientRequestId: newOpId() });
      if (!r.ok) throw new UserError(r.error ? posPhrase(r.error, tr) : tr('Çekmece açılamadı.', 'The drawer could not be opened.'));
      drawer(false); explain(''); why('NO_SALE'); tell(true); refresh();
    } catch (err) { fail(err); }
    finally { block(false); }
  };
  return <>
    <Button sx={{ minHeight: 48 }} disabled={busy} onClick={() => { tell(false); fail(undefined); drawer(true); }}>{tr('Çekmece aç', 'Open drawer')}</Button>
    {opened && <Alert severity="success" onClose={() => tell(false)}>{tr('Çekmece açıldı.', 'Drawer opened.')}</Alert>}
    <Dialog open={drawerOpen} onClose={() => drawer(false)}>
      <DialogTitle>{tr('Para çekmecesi', 'Cash drawer')}</DialogTitle>
      <DialogContent dividers><Stack spacing={2}>
        <ErrorAlert error={error} />
        <Pick label={tr('Açma nedeni', 'Reason for opening')} value={reason} onChange={why} options={{ NO_SALE: tr('Satışsız', 'No sale'), REFUND: tr('İade', 'Refund'), CASH_IN: tr('Para girişi', 'Cash in'), CASH_OUT: tr('Para çıkışı', 'Cash out') }} />
        <NoteKeyboard value={note} onChange={explain} label={tr('Açıklama', 'Note')} maxLength={200} disabled={busy}>
          <TextField size="small" label={tr('Açıklama', 'Note')} value={note} onChange={e => explain(e.target.value)} />
        </NoteKeyboard>
      </Stack></DialogContent>
      <DialogActions><Button onClick={() => drawer(false)}>{tr('Vazgeç', 'Cancel')}</Button><Button disabled={busy} onClick={openDrawer}>{tr('Çekmeceyi aç', 'Open drawer')}</Button></DialogActions>
    </Dialog>
  </>;
}
