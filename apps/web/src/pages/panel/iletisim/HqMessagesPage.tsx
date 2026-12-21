/**
 * Genel merkez ↔ şube yazışmaları: liste, süzgeçler (süren, yanıtınızı
 * bekleyen, okunmamış, kapanan) ve yeni yazışma penceresi. Genel merkez aynı
 * konuyu birden çok şubeye tek seferde açabilir.
 */
import AddIcon from '@mui/icons-material/Add';
import AttachFileIcon from '@mui/icons-material/AttachFile';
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
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import { ErrorAlert, PageHeader } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { fmtDateTime } from '../../../lib/format';
import {
  HQ_CATEGORY_OPTIONS,
  HQ_KEYS,
  HQ_PATH,
  HqConversation,
  SIDE_LABEL,
  useHqBranches,
  useHqList,
  waitText,
} from '../../../lib/iletisim';
import { fileSizeText, SUPPORT_FILE_ACCEPT, useSupportLimitMb } from '../../../lib/phase54';
import { useSession } from '../../../lib/session';
import { t, tx } from '../../../i18n';

const FILTERS = [
  { key: 'active', label: tx('Süren') },
  { key: 'waiting', label: tx('Yanıtınızı bekleyen') },
  { key: 'unread', label: tx('Okunmamış') },
  { key: 'closed', label: tx('Kapanan|durum') },
  { key: 'all', label: tx('Hepsi') },
];

function filterLabel(key: string, label: string, c: { open: number; unread: number; waitingOnMe: number } | undefined) {
  if (!c) return t(label);
  const n = key === 'active' ? c.open : key === 'waiting' ? c.waitingOnMe : key === 'unread' ? c.unread : null;
  return n === null ? t(label) : `${t(label)} (${n})`;
}

function StatusChips({ c }: { c: HqConversation }) {
  const wait = waitText(c);
  return (
    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
      {c.unread && <Chip size="small" color="info" label={t('Yeni mesaj')} />}
      {c.urgent && <Chip size="small" color="error" variant="outlined" label={t('Acil')} />}
      {c.status === 'CLOSED' && <Chip size="small" label={t('Kapandı')} />}
      {wait && <Chip size="small" variant="outlined" color={c.overdue && c.waitingOnMe ? 'error' : c.waitingOnMe ? 'warning' : 'default'} label={wait} />}
    </Stack>
  );
}

export function HqMessagesPage() {
  const [params, setParams] = useSearchParams();
  const status = FILTERS.find((f) => f.key === params.get('durum'))?.key ?? 'active';
  const branchId = params.get('sube') ?? undefined;
  const [q, setQ] = useState('');
  const list = useHqList(status, branchId, q.trim() || undefined);
  const branches = useHqBranches();
  const navigate = useNavigate();
  const creating = params.get('yeni') === '1';
  const counts = list.data?.counts;
  const rows = list.data?.items ?? [];
  const isHq = (branches.data?.items ?? []).some((b) => b.side === 'HQ');

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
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
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setParam('yeni', '1')} disabled={!branches.data?.items.length}>
            {t('Yeni yazışma')}
          </Button>
        }
      />
      {counts && counts.overdue > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('{n} yazışmada sizden beklenen yanıt gecikti.', { n: counts.overdue })}
        </Alert>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mb: 1 }} data-tour="k-hq-suzgec">
        <TextField size="small" label={t('Konu ya da kişi ara')} value={q} onChange={(e) => setQ(e.target.value)} sx={{ minWidth: 220 }} />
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
      </Stack>
      <Tabs value={status} onChange={(_, v: string) => setParam('durum', v === 'active' ? null : v)} variant="scrollable" sx={{ mb: 2 }}>
        {FILTERS.map((f) => (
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
        empty={status === 'active' ? t('Süren yazışma yok. Yeni yazışma açabilirsiniz.') : t('Bu süzgece uyan yazışma yok.')}
        card={(c) => ({
          title: `#${c.number} ${c.subject}`,
          subtitle: `${c.branchName} · ${c.categoryLabel}`,
          badge: <StatusChips c={c} />,
          fields: [
            { label: t('Son mesaj'), value: `${fmtDateTime(c.lastMessageAt)} · ${t(SIDE_LABEL[c.lastMessageSide])}` },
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
                <TableCell>{t('Konu')}</TableCell>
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
                      {c.categoryLabel} · {c.createdByName}
                      {c.taskId ? ' · ' + t('göreve çevrildi') : ''}
                      {c.supportTicketId ? ' · ' + t('destek talebi açıldı') : ''}
                    </Typography>
                  </TableCell>
                  <TableCell>{c.branchName}</TableCell>
                  <TableCell>
                    <StatusChips c={c} />
                  </TableCell>
                  <TableCell>
                    {fmtDateTime(c.lastMessageAt)}
                    <Typography variant="caption" color="text.secondary" component="div">
                      {t(SIDE_LABEL[c.lastMessageSide])}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">{c.messageCount}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </ResponsiveTable>
      {creating && branches.data && (
        <NewConversationDialog
          branches={branches.data.items}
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
  defaultBranch,
  onClose,
  onCreated,
}: {
  branches: { id: string; name: string; side: 'HQ' | 'BRANCH' }[];
  defaultBranch?: string;
  onClose(): void;
  onCreated(id: string | null): void;
}) {
  const { api } = useSession();
  const qc = useQueryClient();
  const maxMb = useSupportLimitMb();
  const hqBranches = branches.filter((b) => b.side === 'HQ');
  const isHq = hqBranches.length > 0;
  const options = isHq ? hqBranches : branches;
  const [selected, setSelected] = useState<string[]>(defaultBranch && options.some((b) => b.id === defaultBranch) ? [defaultBranch] : options.length === 1 ? [options[0].id] : []);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('GENERAL');
  const [urgent, setUrgent] = useState(false);
  const [due, setDue] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const create = useMutation({
    mutationFn: () => {
      const form = new FormData();
      form.append('branchIds', JSON.stringify(selected));
      form.append('subject', subject.trim());
      form.append('body', body.trim());
      form.append('category', category);
      form.append('urgent', String(urgent));
      if (due) form.append('replyDueAt', new Date(due).toISOString());
      if (file) form.append('file', file);
      return api.upload<{ items: HqConversation[]; count: number }>('/hq-messages', form);
    },
    onSuccess: async (r) => {
      await Promise.all(HQ_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onCreated(r.count === 1 ? r.items[0].id : null);
    },
  });
  const subjectOk = subject.trim().length >= 3 && subject.trim().length <= 150;
  const bodyOk = body.trim().length >= 1;
  const branchOk = selected.length > 0;

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!f) return;
    if (f.size > maxMb * 1024 ** 2) {
      setFile(null);
      setFileError(t('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }));
      return;
    }
    setFileError(null);
    setFile(f);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!subjectOk || !bodyOk || !branchOk) return;
    create.mutate();
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{isHq ? t('Şubelere yazın') : t('Genel merkeze yazın')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={create.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            {isHq ? (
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
                  {o.label}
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
            <FormControlLabel control={<Checkbox checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />} label={t('Acil')} />
            <Stack direction="row" spacing={1} alignItems="center">
              <Button startIcon={<AttachFileIcon />} onClick={() => input.current?.click()}>
                {file ? t('Dosyayı değiştir') : t('Dosya ekle')}
              </Button>
              {file && <Chip label={`${file.name} (${fileSizeText(file.size)})`} onDelete={() => setFile(null)} />}
              <input ref={input} type="file" accept={SUPPORT_FILE_ACCEPT} hidden onChange={pick} data-testid="hq-file" />
            </Stack>
            {fileError && <Alert severity="error">{fileError}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose}>{t('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            {selected.length > 1 ? t('{length} şubeye gönder', { length: selected.length }) : t('Gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
