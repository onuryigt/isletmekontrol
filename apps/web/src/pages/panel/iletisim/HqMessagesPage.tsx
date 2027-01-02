/**
 * Genel merkez ↔ şube yazışmaları: liste, süzgeçler (süren, yanıtınızı
 * bekleyen, okunmamış, kapanan) ve yeni yazışma penceresi. Genel merkez aynı
 * konuyu birden çok şubeye tek seferde açabilir.
 */
import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient, type UseMutationResult } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import { ErrorAlert, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { useFormDraft } from '../../../lib/formDraft';
import { assertOnline } from '../../../lib/safePost';
import { fmtDateTime } from '../../../lib/format';
import {
  HQ_CATEGORY_OPTIONS,
  HQ_KEYS,
  HQ_PATH,
  HqConversation,
  type HqList,
  sideName,
  useHqBranches,
  useHqList,
  useHqPeers,
  waitText,
} from '../../../lib/iletisim';
import { can } from '../../../lib/permissions';
import { useSupportLimitMb } from '../../../lib/phase54';
import { useAccess, useSession } from '../../../lib/session';
import { useDebounced } from '../../../lib/useDebounced';
import { t, tx } from '../../../i18n';
import { appendFiles, FilePicker, HQ_MAX_FILES } from './HqFiles';

const FILTERS = [
  { key: 'active', label: tx('Süren') },
  { key: 'waiting', label: tx('Yanıtınızı bekleyen') },
  { key: 'unread', label: tx('Okunmamış') },
  { key: 'overdue', label: tx('Geciken') },
  { key: 'closed', label: tx('Kapanan|durum') },
  { key: 'all', label: tx('Hepsi') },
];

const KINDS = [
  { key: 'all', label: tx('Hepsi') },
  { key: 'hq', label: tx('Genel merkezle') },
  { key: 'branch', label: tx('Şubeler arası') },
];
const PAGE = 20;

function filterLabel(key: string, label: string, c: HqList['counts'] | undefined) {
  if (!c) return t(label);
  const n = key === 'active' ? c.open : key === 'waiting' ? c.waitingOnMe : key === 'unread' ? c.unread : key === 'overdue' ? (c.overdueAll ?? null) : null;
  return n === null ? t(label) : `${t(label)} (${n})`;
}

const branchText = (c: HqConversation) => (c.peerBranchName ? `${c.branchName} ↔ ${c.peerBranchName}` : c.branchName);

function StatusChips({ c }: { c: HqConversation }) {
  const wait = waitText(c);
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {c.unread && <Chip size="small" color="info" label={t('Yeni mesaj')} />}
      {c.urgent && <Chip size="small" color="error" variant="outlined" label={t('Acil')} />}
      {c.status === 'CLOSED' && <Chip size="small" label={t('Kapandı')} />}
      {c.readOnly && <Chip size="small" variant="outlined" label={t('Yalnız okuma')} />}
      {c.resolveOverdue && <Chip size="small" color="error" variant="outlined" label={t('Çözüm hedefi geçti')} />}
      {wait && <Chip sx={{ height: 'auto', minHeight: 24, '& .MuiChip-label': { whiteSpace: 'normal' } }} size="small" variant="outlined" color={c.overdue && c.waitingOnMe ? 'error' : c.waitingOnMe ? 'warning' : 'default'} label={wait} />}
    </Stack>
  );
}

export function HqMessagesPage() {
  const [params, setParams] = useSearchParams();
  const status = FILTERS.find((f) => f.key === params.get('durum'))?.key ?? 'active';
  const branchId = params.get('sube') ?? undefined;
  const [q, setQ] = useState('');
  const term = useDebounced(q.trim(), 250);
  const kind = KINDS.find((k) => k.key === params.get('tur'))?.key ?? 'all';
  const assignee = ['me', 'none'].find((a) => a === params.get('sorumlu'));
  const page = Math.max(1, Number(params.get('sayfa')) || 1);
  // Eski sunucu yeni süzgeçleri 400 ile geri çevirir: yeni olduğu ilk yanıttan anlaşılır.
  const [modern, setModern] = useState(false);
  const list = useHqList({
    status: status === 'overdue' && !modern ? 'active' : status,
    branchId,
    q: term || undefined,
    ...(modern ? { kind, assignee, page: String(page), pageSize: String(PAGE) } : {}),
  });
  const newServer = list.data?.counts.overdueAll !== undefined;
  if (list.data && newServer !== modern) setModern(newServer);
  const peers = useHqPeers(modern);
  const canPeer = !!peers.data?.from.length;
  const branches = useHqBranches();
  const navigate = useNavigate();
  const creating = params.get('yeni') === '1';
  const creatingPeer = params.get('yeni') === 'sube' && canPeer;
  const counts = list.data?.counts;
  const rows = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const isHq = (branches.data?.items ?? []).some((b) => b.side === 'HQ');

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    // Süzgeç değişince ilk sayfaya dönülür.
    if (k !== 'sayfa' && k !== 'yeni') next.delete('sayfa');
    setParams(next, { replace: true });
  };

  return (
    <Box sx={{ maxWidth: 1100 }}>
      <PageHeader
        title={counts?.unread ? t('Şube yazışmaları ({unread} okunmamış)', { unread: counts.unread }) : t('Şube yazışmaları')}
        subtitle={
          isHq
            ? t('Şubelerle iki yönlü yazışın: okundu bilgisi, dosya, yanıt beklenen zaman; yazışmayı göreve ya da destek talebine çevirin.')
            : t('Genel merkezle yazışın: sorun, istek ve bilgileri tek yerde tutun; okunduğunu görün.')
        }
        action={
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
            {canPeer && (
              <Button variant="outlined" onClick={() => setParam('yeni', 'sube')}>
                {t('Şubeye yaz')}
              </Button>
            )}
            <Button variant="contained" startIcon={<AddIcon />} onClick={() => setParam('yeni', '1')} disabled={!branches.data?.items.length}>
              {t('Yeni yazışma')}
            </Button>
          </Stack>
        }
      />
      {counts && counts.overdue > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('{n} yazışmada sizden beklenen yanıt gecikti.', { n: counts.overdue })}
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 1 }} data-tour="k-hq-suzgec">
        <TextField size="small" label={t('Konu ya da kişi ara')} value={q} onChange={(e) => { setQ(e.target.value); if (page > 1) setParam('sayfa', null); }} sx={{ minWidth: 220 }} />
        {(branches.data?.items.length ?? 0) > 1 && (
          <TextField select size="small" label={t('Şube')} value={branchId ?? ''} onChange={(e) => setParam('sube', e.target.value || null)} sx={{ minWidth: 200 }}>
            <MenuItem value="">{t('Bütün şubeler')}</MenuItem>
            {branches.data!.items.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
        )}
        {modern && (
          <TextField select size="small" label={t('Yazışma türü')} value={kind} onChange={(e) => setParam('tur', e.target.value === 'all' ? null : e.target.value)} sx={{ minWidth: 170 }}>
            {KINDS.map((k) => <MenuItem key={k.key} value={k.key}>{t(k.label)}</MenuItem>)}
          </TextField>
        )}
        {modern && (
          <TextField select size="small" label={t('Sorumlu')} value={assignee ?? ''} onChange={(e) => setParam('sorumlu', e.target.value || null)} sx={{ minWidth: 170 }} slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
            <MenuItem value="">{t('Herkes')}</MenuItem>
            <MenuItem value="me">{t('Bende ({n})', { n: counts?.assignedToMe ?? 0 })}</MenuItem>
            <MenuItem value="none">{t('Sorumlu yok')}</MenuItem>
          </TextField>
        )}
      </Stack>
      <Tabs value={status === 'overdue' && !modern ? 'active' : status} onChange={(_, v: string) => setParam('durum', v === 'active' ? null : v)} variant="scrollable" sx={{ mb: 2 }}>
        {FILTERS.filter((f) => modern || f.key !== 'overdue').map((f) => (
          <Tab key={f.key} value={f.key} label={filterLabel(f.key, f.label, counts)} />
        ))}
      </Tabs>
      <ResponsiveTable
        label={t('Şube yazışmaları')}
        rows={rows}
        rowKey={(c) => c.id}
        loading={list.isPending}
        error={list.error}
        onRetry={() => list.refetch()}
        empty={status === 'active' && !assignee && kind === 'all' && !term ? t('Süren yazışma yok. Yeni yazışma açabilirsiniz.') : t('Bu süzgece uyan yazışma yok.')}
        card={(c) => ({
          title: `#${c.number} ${c.subject}`,
          subtitle: `${branchText(c)} · ${t(c.categoryLabel)}`,
          badge: <StatusChips c={c} />,
          fields: [
            { label: t('Son mesaj'), value: `${fmtDateTime(c.lastMessageAt)} · ${sideName(c, c.lastMessageSide)}` },
            !!c.preview && { label: t('Mesajdan'), value: c.preview },
            !!c.assignee && { label: t('Sorumlu'), value: c.assignee.name },
            { label: t('Mesaj'), value: c.messageCount },
            c.replyDueAt ? { label: t('Yanıt beklenen'), value: fmtDateTime(c.replyDueAt) } : null,
          ],
          tone: c.overdue && c.waitingOnMe ? 'error' : c.unread ? 'info' : undefined,
          onOpen: () => navigate(`${HQ_PATH}/${c.id}`),
        })}
      >
        <Card>
          <Table size="small" aria-label={t('Şube yazışmaları')}>
            <TableHead>
              <TableRow>
                <TableCell sx={{ minWidth: 200 }}>{t('Konu')}</TableCell>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell>{t('Durum')}</TableCell>
                <TableCell>{t('Son mesaj')}</TableCell>
                <TableCell align="right">{t('Mesaj')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id} hover selected={c.unread}>
                  <TableCell>
                    <Link component={RouterLink} to={`${HQ_PATH}/${c.id}`} fontWeight={c.unread ? 700 : 500}>
                      #{c.number} {c.subject}
                    </Link>
                    <Typography variant="caption" color="text.secondary" component="div">
                      {t(c.categoryLabel)} · {c.createdByName}
                      {c.taskId ? ' · ' + t('göreve çevrildi') : ''}
                      {c.supportTicketId ? ' · ' + t('destek talebi açıldı') : ''}
                    </Typography>
                    {c.preview && (
                      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25, overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {c.preview}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{branchText(c)}</TableCell>
                  <TableCell>
                    <StatusChips c={c} />
                    {c.assignee && <Typography variant="caption" color="text.secondary" component="div">{t('Sorumlu: {ad}', { ad: c.assignee.name })}</Typography>}
                  </TableCell>
                  <TableCell>
                    {fmtDateTime(c.lastMessageAt)}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {sideName(c, c.lastMessageSide)}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">{c.messageCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </ResponsiveTable>
      {total > PAGE && (
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
          <Button disabled={page <= 1} onClick={() => setParam('sayfa', page > 2 ? String(page - 1) : null)}>{t('Önceki')}</Button>
          <Typography variant="body2" color="text.secondary">{t('{ilk}–{son} / {toplam}', { ilk: (page - 1) * PAGE + 1, son: Math.min(page * PAGE, total), toplam: total })}</Typography>
          <Button disabled={page * PAGE >= total} onClick={() => setParam('sayfa', String(page + 1))}>{t('Sonraki')}</Button>
        </Stack>
      )}
      {creatingPeer && (
        <NewConversationDialog branches={[]} peers={peers.data} modern onClose={() => setParam('yeni', null)} onCreated={(id) => navigate(id ? `${HQ_PATH}/${id}` : HQ_PATH)} />
      )}
      {creating && branches.data && (
        <NewConversationDialog
          branches={branches.data.items}
          modern={modern}
          defaultBranch={branchId}
          onClose={() => setParam('yeni', null)}
          onCreated={(id) => navigate(id ? `${HQ_PATH}/${id}` : HQ_PATH)}
        />
      )}
    </Box>
  );
}

function NewConversationDialog({
  branches,
  peers,
  modern,
  defaultBranch,
  onClose,
  onCreated,
}: {
  branches: { id: string; name: string; side: 'HQ' | 'BRANCH' }[];
  /** Verilirse şubeden şubeye yazılır. */
  peers?: { from: { id: string; name: string }[]; to: { id: string; name: string; reachable: boolean }[] };
  /** Yeni sunucu: çok dosya ve çözüm hedefi. */
  modern: boolean;
  defaultBranch?: string;
  onClose(): void;
  onCreated(id: string | null): void;
}) {
  const { api } = useSession();
  const qc = useQueryClient();
  const { data: access } = useAccess();
  const maxMb = useSupportLimitMb(can(access, 'SUPPORT_CREATE'));
  const hqBranches = branches.filter((b) => b.side === 'HQ');
  const isHq = hqBranches.length > 0;
  const options = isHq ? hqBranches : branches;
  const [selected, setSelected] = useState<string[]>(defaultBranch && options.some((b) => b.id === defaultBranch) ? [defaultBranch] : options.length === 1 ? [options[0].id] : []);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('GENERAL');
  const [urgent, setUrgent] = useState(false);
  const [due, setDue] = useState('');
  const [resolveDue, setResolveDue] = useState('');
  const [from, setFrom] = useState(peers?.from[0]?.id ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [touched, setTouched] = useState(false);
  const create: UseMutationResult<string | null, Error, void> = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      assertOnline();
      const form = new FormData();
      if (peers) {
        form.append('fromBranchId', from);
        form.append('toBranchId', selected[0]);
      } else form.append('branchIds', JSON.stringify(selected));
      form.append('subject', subject.trim());
      form.append('body', body.trim());
      form.append('category', category);
      form.append('urgent', String(urgent));
      if (due) form.append('replyDueAt', new Date(due).toISOString());
      if (modern && resolveDue) form.append('resolveDueAt', new Date(resolveDue).toISOString());
      appendFiles(form, files, modern);
      if (peers) return (await api.upload<HqConversation>('/hq-messages/peer', form)).id;
      const r = await api.upload<{ items: HqConversation[]; count: number }>('/hq-messages', form);
      return r.count === 1 ? r.items[0].id : null;
    },
    onSuccess: async (id) => {
      draft.clear();
      await Promise.all(HQ_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onCreated(id);
    },
  });
  const draft = useFormDraft({
    form: peers ? 'sube-mesaji' : 'merkez-mesaji',
    files: files.length > 0,
    value: subject.trim() || body.trim() ? { selected, subject, body, category, urgent, due, resolveDue, from } : null,
    save: create,
    restore: (v) => {
      setFrom(v.from);
      setSelected(v.selected.filter((id) => (peers ? peers.to.some((b) => b.id === id && b.reachable) : options.some((b) => b.id === id))));
      setSubject(v.subject);
      setBody(v.body);
      setCategory(v.category);
      setUrgent(v.urgent);
      setDue(v.due);
      setResolveDue(v.resolveDue);
    },
  });
  const subjectOk = subject.trim().length >= 3 && subject.trim().length <= 150;
  const bodyOk = body.trim().length >= 1;
  const branchOk = selected.length > 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!subjectOk || !bodyOk || !branchOk) return;
    create.mutate();
  }

  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{peers ? t('Şubeye yaz') : isHq ? t('Şubelere yazın') : t('Genel merkeze yazın')}</DialogTitle>
        <DialogContent inert={create.isPending}>
          {draft.notice}
          <ErrorAlert error={create.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            {peers ? (
              <>
                {peers.from.length > 1 && (
                  <TextField select label={t('Yazan şube')} value={from} onChange={(e) => { setFrom(e.target.value); if (selected[0] === e.target.value) setSelected([]); }}>
                    {peers.from.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
                  </TextField>
                )}
                <TextField select label={t('Yazılacak şube')} value={selected[0] ?? ''} onChange={(e) => setSelected([e.target.value])} error={touched && !branchOk} helperText={touched && !branchOk ? t('Bir şube seçin.') : t('Yazışmayı iki şube görür; genel merkez izler.')}>
                  {peers.to.filter((b) => b.id !== from).map((b) => (
                    <MenuItem key={b.id} value={b.id} disabled={!b.reachable}>{b.reachable ? b.name : t('{sube} · yetkili kimse yok', { sube: b.name })}</MenuItem>
                  ))}
                </TextField>
              </>
            ) : isHq ? (
              <TextField
                select
                label={t('Şubeler')}
                value={selected}
                onChange={(e) => setSelected(typeof e.target.value === 'string' ? e.target.value.split(',') : (e.target.value as string[]))}
                SelectProps={{ multiple: true, renderValue: (v) => (v as string[]).map((id) => options.find((b) => b.id === id)?.name).join(', ') }}
                error={touched && !branchOk}
                helperText={touched && !branchOk ? t('En az bir şube seçin.') : t('Birden çok şube seçerseniz her şubeye ayrı yazışma açılır; yanıtlar karışmaz.')}
              >
                {options.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    <Checkbox size="small" checked={selected.includes(b.id)} />
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            ) : (
              options.length > 1 && (
                <TextField select label={t('Şube')} value={selected[0] ?? ''} onChange={(e) => setSelected([e.target.value])}>
                  {options.map((b) => (
                    <MenuItem key={b.id} value={b.id}>
                      {b.name}
                    </MenuItem>
                  ))}
                </TextField>
              )
            )}
            <TextField select label={t('Konu türü')} value={category} onChange={(e) => setCategory(e.target.value)}>
              {HQ_CATEGORY_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {t(o.label)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t('Konu')}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              error={touched && !subjectOk}
              helperText={touched && !subjectOk ? t('Konu 3 ile 150 karakter arasında olmalı.') : undefined}
            />
            <TextField label={t('Mesaj')} multiline minRows={4} value={body} onChange={(e) => setBody(e.target.value)} error={touched && !bodyOk} helperText={touched && !bodyOk ? t('Mesaj yazın.') : undefined} />
            <TextField
              label={t('Yanıt beklenen zaman (isteğe bağlı)')}
              type="datetime-local"
              value={due}
              onChange={(e) => setDue(e.target.value)}
              InputLabelProps={{ shrink: true }}
              helperText={t('Bu zamana kadar yanıt gelmezse yazışma iki yanda da gecikti olarak görünür.')}
            />
            {modern && (
              <TextField label={t('Çözüm hedefi (isteğe bağlı)')} type="datetime-local" value={resolveDue} onChange={(e) => setResolveDue(e.target.value)} InputLabelProps={{ shrink: true }} helperText={t('Konunun bitmesini beklediğiniz zaman; yanıt gelince silinmez.')} />
            )}
            <FormControlLabel control={<Checkbox checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />} label={t('Acil')} />
            <FilePicker files={files} onChange={setFiles} max={modern ? HQ_MAX_FILES : 1} maxMb={maxMb} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            {selected.length > 1 ? t('{length} şubeye gönder', { length: selected.length }) : t('Gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
