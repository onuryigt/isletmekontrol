import { registerLink } from '../../lib/roofLinks';
import { QueueReminder } from './TerminalRollout';
import { useRegister } from './RegisterWorkspace';
import { NoteKeyboard } from './NoteKeyboard';
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import { ApprovalCard } from './ApprovalCard';
import { ApprovalDialog } from './ApprovalDialog';
import { actions, type RequestRow, states } from './approvals';
import type { LiveHub } from './floorHooks';
import { useOnline } from './hooks';
import { useOfflineOptional } from './offline/OfflineContext';
import type { PosApi, TerminalWork } from './posApi';
import { AttendanceCode, AttendanceList } from './AttendancePanel';
import { branchTime } from '../../lib/posD1a';
import { ConnectionNotice, shellNav, usePosShell } from './PosShell';
import { SubscriptionNotice } from './SubscriptionNotice';
import { LanguagePicker } from './LanguagePicker';
import { useLanguage } from './terminalLanguage';

export type Tool = 'tasks' | 'shift';
export type Destination = Tool | 'floor' | 'delivery' | 'cash' | 'expense' | 'kitchen';

export function TerminalTools({ initialTool, onFloor, onDelivery, delivery, api, live, ticketId, onFatal, onPending, onPendingTickets }: {
  initialTool?: Tool;
  onFloor?(): void;
  onDelivery?(): void;
  delivery?: boolean;
  onPendingTickets?(ids: ReadonlySet<string>): void;
  onPending?(ids: string[]): void;
  api: PosApi; live: LiveHub; ticketId?: string; onFatal(e: unknown): boolean;
}) {
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [work, setWork] = useState<TerminalWork>();
  const [open, setOpen] = useState<Tool | 'approvals' | undefined>(() => {
    const tool = new URLSearchParams(window.location.search).get('arac');
    return initialTool ?? (tool === 'tasks' || tool === 'shift' || tool === 'approvals' ? tool : undefined);
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.pathname !== '/satis' && url.pathname !== '/satis/paket') return;
    if (open) url.searchParams.set('arac', open);
    else url.searchParams.delete('arac');
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
  }, [open]);
  const [tab, setTab] = useState(1);
  const [detail, setDetail] = useState('');
  const [pin, setPin] = useState<RequestRow>();
  const [workError, setWorkError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const offline = useOfflineOptional()?.offline;
  const online = useOnline() && !offline;
  const { t } = useLanguage();
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const result = await api.approvals();
      if (seq.current === n) { setRows(result.rows); setError(''); }
    } catch (e) { if (!onFatal(e)) setError(posPhrase(errorText(e), t)); }
  }, [api, onFatal]);
  const loadWork = useCallback(() => {
    api.work().then(w => { setWork(w); setWorkError(''); }, e => { if (!onFatal(e)) setWorkError(posPhrase(errorText(e), t)); });
  }, [api, onFatal]);
  useEffect(() => {
    loadWork();
    const timer = setInterval(loadWork, 60000);
    return () => clearInterval(timer);
  }, [loadWork]);
  useEffect(() => {
    if (!online) return;
    void refresh();
    const seen = new Set<string>();
    const un = live.subscribe(e => {
      if (e.type === 'reconnected') void refresh();
      if (e.type !== 'approval') return;
      const key = e.requestId + ':' + e.state;
      if (seen.has(key)) return;
      seen.add(key);
      if (e.state && e.state !== 'PENDING') setNotice('Onay talebi · ' + states[e.state]);
      void refresh();
    });
    const timer = setInterval(refresh, live.status === 'live' ? 30000 : 2000);
    window.addEventListener('pos-approval', refresh);
    return () => { un(); clearInterval(timer); window.removeEventListener('pos-approval', refresh); };
  }, [refresh, live, online]);
  useEffect(() => {
    const ids = rows.filter(r => r.ticketId === ticketId && r.decision === 'PENDING')
      .flatMap(r => r.snapshot?.lines.filter(l => l.selected).map(l => l.id) ?? []);
    onPending?.(ids);
  }, [rows, ticketId, onPending]);
  useEffect(() => {
    onPendingTickets?.(new Set(rows.filter(r => r.decision === 'PENDING').map(r => r.ticketId)));
  }, [rows, onPendingTickets]);
  const pending = rows.filter(r => r.decision === 'PENDING');
  const current = pending.filter(r => r.ticketId === ticketId);
  const list = tab === 0 ? current : tab === 1 ? rows.filter(r => r.own) : pending;
  const close = () => { setOpen(undefined); setError(''); };
  const register = useRegister();
  const shell = usePosShell();
  const setPendingCount = register?.setPending;
  useEffect(() => {
    setPendingCount?.(pending.length);
    return () => setPendingCount?.(0);
  }, [pending.length, setPendingCount]);
  const waiting = current.length ? t('Onay bekliyor', 'Pending') : t('Onaylar', 'Approvals');
  const navigation = <Stack component="nav" aria-label="Terminal" direction="row" sx={{ borderTop: 1, borderColor: 'divider', display: { xs: 'flex', sm: 'grid' }, overflowX: { xs: 'auto', sm: 'visible' }, gridTemplateColumns: { sm: 'repeat(5,minmax(0,1fr)) auto' }, bgcolor: 'background.paper', '& button': { minHeight: 48, minWidth: 44, flex: '0 0 auto', fontSize: 13, px: { xs: 1.5, sm: 0.5 }, lineHeight: 1.15, whiteSpace: 'nowrap' } }}>
      <Button color="inherit" disabled={!onFloor} aria-label={t('Masalar sekmesi', 'Tables tab')} onClick={() => { register?.openTools(false); onFloor?.(); }}>{t('Masalar', 'Tables')}</Button>
      <Button color="inherit" onClick={() => { register?.openTools(false); loadWork(); setOpen('tasks'); }}>{t('Görevler', 'Tasks')} {work?.tasks.length}</Button>
      <Button color="inherit" onClick={() => { register?.openTools(false); loadWork(); setOpen('shift'); }}> <span aria-hidden>QR&nbsp;</span>{t('Mesai', 'Shift')} {work && work.present + '/' + work.onBreak}</Button>
      {shell?.deliveryShortcut !== false && <Button color="inherit" disabled={!online} aria-current={delivery ? 'page' : undefined} onClick={() => { register?.openTools(false); if (onDelivery) onDelivery(); else shellNav.go('/satis/paket'); }}>{t('Paket servis', 'Delivery')}</Button>}
      <Button color={pending.length ? 'warning' : 'inherit'} onClick={() => { register?.openTools(false); setTab(current.length ? 0 : pending.some(r => r.canDecide) ? 2 : 1); setOpen('approvals'); if (online) void refresh(); }}>
        {waiting} {pending.length}
      </Button>
      <LanguagePicker compact />
    </Stack>;
  return <>
    {!delivery && !ticketId && <SubscriptionNotice api={api} online={online} onFatal={onFatal} />}
    {register ? (
      <Dialog open={register.tools} onClose={() => register.openTools(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('Personel ve onaylar', 'Staff and approvals')}</DialogTitle>
        <DialogContent sx={{ '& nav': { display: 'flex', flexDirection: 'column', alignItems: 'stretch' }, '& nav > button': { justifyContent: 'flex-start', px: 1.5, fontSize: 15 } }}>
          {navigation}
        </DialogContent>
        <DialogActions><Button onClick={() => register.openTools(false)}>{t('Kapat', 'Close')}</Button></DialogActions>
      </Dialog>
    ) : navigation}
    <ConnectionNotice />
    <QueueReminder />
    {notice && <Alert sx={{ position: 'fixed', top: 'calc(4px + var(--rp-demo-height, 0px))', right: 4, zIndex: 1200 }} onClose={() => setNotice('')}>{notice}</Alert>}
    <Dialog open={!!open} onClose={close} fullWidth>
      <DialogTitle>{open === 'approvals' ? t('Onay talepleri', 'Approval requests') : open === 'tasks' ? t('Görevler', 'Tasks') : t('QR mesai', 'QR attendance')}</DialogTitle>
      <DialogContent>
        {(open === 'approvals' ? error : workError) && <Alert severity="error">{open === 'approvals' ? error : workError}</Alert>}
        {open === 'approvals' && <Stack spacing={1}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable">
            <Tab label={t('Bu adisyon', 'This ticket')} disabled={!ticketId} /><Tab label={t('Taleplerim', 'My requests')} /><Tab label={t('Tüm açık talepler', 'All pending')} />
          </Tabs>
          {!list.length && <Typography>{t('Gösterilecek talep yok.', 'No requests to show.')}</Typography>}
          {list.map(r => <ApprovalCard key={r.id} row={{ ...r, canDecide: online && r.canDecide }} expanded={detail === r.id} onToggle={() => setDetail(detail === r.id ? '' : r.id)}
            decide={async (...args) => { await api.decide(...args); await refresh(); }}
            withdraw={online && r.own ? async () => { await api.withdraw(r.id); await refresh(); } : undefined}
            pin={r.own && r.local ? () => setPin(r) : undefined} />)}
        </Stack>}
        {open === 'tasks' && <Stack spacing={2}>
          {!work?.tasks.length && <Typography>{t('Bekleyen görev yok.', 'No tasks due.')}</Typography>}
          {work?.tasks.map(task => <Task timezone={work.timezone} key={task.id} task={task} api={api} reload={loadWork} />)}
          {!!work?.completed?.length && <Typography fontWeight={700}>{t('Bugün tamamlananlar', 'Completed today')}</Typography>}
          {work?.completed?.map(task => <Typography key={task.id}>{task.title} · {task.by ?? '—'} · {task.dueAt ? branchTime(task.dueAt, work.timezone) + ' → ' : ''}{branchTime(task.at, work.timezone)}</Typography>)}
          <Button href={registerLink('tasks')} target="_blank" rel="noopener noreferrer">{t('Telefonda görevler ve kontrol listeleri', 'Open tasks and checklists on your phone')}</Button>
        </Stack>}
        {open === 'shift' && <Stack spacing={1}>
          <Typography>{t('İçeride', 'Present')} {work?.present} · {t('Molada', 'On break')} {work?.onBreak}</Typography>
          {work?.start && <Button onClick={() => void api.clockIn().then(loadWork, e => setWorkError(posPhrase(errorText(e), t)))}>{t('Mesaiyi başlat', 'Clock in')}</Button>}
          <AttendanceCode api={api} />
          {work && <AttendanceList work={work} />}
          <Button href={registerLink('scan')} target="_blank" rel="noopener noreferrer">{t('Mesai kodu okut', 'Scan attendance code')}</Button>
          <Button href={registerLink('shift')} target="_blank" rel="noopener noreferrer">{t('Vardiyam', 'My shift')}</Button>
          <Button href={registerLink('attendance')} target="_blank" rel="noopener noreferrer">{t('Personel giriş ve çıkışları', 'Staff attendance')}</Button>
        </Stack>}
      </DialogContent>
      <DialogActions><Button onClick={close}>{t('Kapat', 'Close')}</Button></DialogActions>
    </Dialog>
    {pin && <ApprovalDialog request={{ action: pin.action, actionLabel: actions[pin.action], amount: pin.amount, approvers: null, reasons: [], details: [] }}
      summary={pin.summary} offline={!online} loadApprovers={async () => (await api.ops()).local?.[pin.action] ?? api.approvers(pin.action)}
      onClose={() => setPin(undefined)} onSubmit={async a => { await api.pinDecision(pin.id, a); setPin(undefined); await refresh(); }} />}
  </>;
}

function Task({ task, api, reload, timezone }: { timezone?: string; task: TerminalWork['tasks'][number]; api: PosApi; reload(): void }) {
  const { t } = useLanguage();
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<File>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function finish() {
    setBusy(true);
    try {
      if (photo) { await api.photo(task.id, photo); setPhoto(undefined); }
      await api.complete(task.id, note);
      reload();
    } catch (e) { setError(posPhrase(errorText(e), t)); }
    finally { setBusy(false); }
  }
  return <Stack spacing={1}>
    <Typography fontWeight={700}>{task.title}{task.dueAt && ' · ' + branchTime(task.dueAt, timezone)}</Typography>
    {!!task.checklist.length && <Button href={registerLink('tasks')} target="_blank" rel="noopener noreferrer">{t('Kontrol listesini aç', 'Open checklist')}</Button>}
    <NoteKeyboard value={note} onChange={setNote} label={t('Yanıt', 'Response')} maxLength={1000} disabled={busy}>
      <TextField label={t('Yanıt', 'Response')} required={task.noteRequired} value={note} onChange={e => setNote(e.target.value)} />
    </NoteKeyboard>
    <Button component="label">{photo?.name || (task.photoRequired ? t('Fotoğraf gerekli', 'Photo required') : t('Fotoğraf ekle', 'Add photo'))}
      <input hidden type="file" accept="image/*" capture="environment" onChange={e => setPhoto(e.target.files?.[0])} />
    </Button>
    <Button variant="outlined" disabled={busy || (task.noteRequired && !note.trim())} onClick={() => void finish()}>{t('Yapıldı', 'Done')}</Button>
    {error && <Alert severity="error">{error}</Alert>}
  </Stack>;
}
