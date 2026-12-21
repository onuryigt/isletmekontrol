/**
 * Asistan (56. aşama): üst çubuktaki çekmecede ve Yapay zekâ sayfasında
 * aynı bileşen. Hazır sorular kişinin kendi yetkisiyle, kredi harcamadan
 * yanıtlanır; serbest soru ve belge bir sağlayıcı ve kredi ister.
 */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import CloseIcon from '@mui/icons-material/Close';
import ArchiveIcon from '@mui/icons-material/ArchiveOutlined';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import EditIcon from '@mui/icons-material/EditOutlined';
import ReceiptIcon from '@mui/icons-material/ReceiptLongOutlined';
import UnarchiveIcon from '@mui/icons-material/UnarchiveOutlined';
import HistoryIcon from '@mui/icons-material/History';
import AddCommentIcon from '@mui/icons-material/AddCommentOutlined';
import SendIcon from '@mui/icons-material/Send';
import MicIcon from '@mui/icons-material/Mic';
import ThumbDownIcon from '@mui/icons-material/ThumbDownOutlined';
import ThumbUpIcon from '@mui/icons-material/ThumbUpOutlined';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  ListSubheader,
  MenuItem,
  Select,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type ChangeEvent, type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import {
  AI_INVALIDATE,
  type AiCategory,
  type AiConversationRow,
  type AiMessage,
  type AskResponse,
  AttachmentError,
  type AiEffort,
  balanceTone,
  chartable,
  type ChartData,
  type ConversationTopic,
  EFFORT_LABEL,
  speechRecognitionCtor,
  filterPresets,
  fmtCredits,
  INVOICE_FILE_ACCEPT,
  type InvoiceDraftResponse,
  isInvoiceFile,
  modelsByProvider,
  multiplierLabel,
  readAttachment,
  TOPIC_KEYS,
  TOPIC_LABEL,
  useAiOverview,
  useConversation,
  useConversations,
} from '../../lib/ai';
import { fmtDateTime } from '../../lib/format';
import { can } from '../../lib/permissions';
import { useBranches } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { ConfirmDialog, ErrorAlert, Loading } from '../common';
import { StatusBadge } from '../ui';
import { ASSISTANT_CHART_COLORS } from '../../design/tokens';
import { currentLocale, t as translate } from '../../i18n';
import { AnswerText, GroundingNote, sourceLabel } from './AnswerSources';

/** Ses tanıma dili: panelin etkin dili (Arapçada bölge etiketi gerekir). */
const speechLocale = () => (currentLocale() === 'ar' ? 'ar-SA' : currentLocale());

type View = 'chat' | 'history';

/** Yanıt tablosunun basit çubuk grafiği (kütüphanesiz SVG). */
export function AnswerChart({ data }: { data: ChartData }) {
  const max = Math.max(...data.points.map((p) => Math.abs(p.value)), 1);
  const row = 22;
  const labelW = 120;
  const width = 360;
  const barW = width - labelW - 70;
  const fmt = new Intl.NumberFormat(currentLocale(), { maximumFractionDigits: 2 });
  return (
    <Box sx={{ mt: 1, overflowX: 'auto' }}>
      <svg role="img" aria-label={translate('{column} grafiği', { column: data.column })} viewBox={`0 0 ${width} ${data.points.length * row + 4}`} width="100%" style={{ maxWidth: width }}>
        {data.points.map((p, i) => {
          const w = Math.max(1, Math.round((Math.abs(p.value) / max) * barW));
          const y = i * row + 2;
          return (
            <g key={i}>
              <text x={labelW - 6} y={y + 14} textAnchor="end" fontSize="11" fill="currentColor">
                {p.label.length > 18 ? `${p.label.slice(0, 17)}…` : p.label}
              </text>
              <rect x={labelW} y={y + 3} width={w} height={row - 8} rx={3} fill={p.value < 0 ? ASSISTANT_CHART_COLORS.negative : ASSISTANT_CHART_COLORS.positive} />
              <text x={labelW + w + 4} y={y + 14} fontSize="11" fill="currentColor">
                {fmt.format(p.value)}
              </text>
            </g>
          );
        })}
      </svg>
    </Box>
  );
}

function MessageBubble({ m, onPick, onRate }: { m: AiMessage; onPick(key: string, question: string): void; onRate?(id: string, rating: 1 | -1): void }) {
  const mine = m.role === 'USER';
  const chart = mine ? null : chartable(m.table);
  const [asChart, setAsChart] = useState(false);
  return (
    <Box sx={{ alignSelf: mine ? 'flex-end' : 'stretch', maxWidth: mine ? '85%' : '100%' }} data-testid={mine ? 'ai-user-message' : 'ai-answer'}>
      <Box
        sx={(t) => ({
          px: 1.5,
          py: 1,
          borderRadius: 2,
          border: '1px solid',
          borderColor: 'divider',
          bgcolor: mine ? t.palette.action.hover : 'background.paper',
        })}
      >
        {m.attachmentName && (
          <Typography variant="caption" color="text.secondary" component="div">
            {translate('Eklenen belge:')}{' '}{m.attachmentName}
          </Typography>
        )}
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
          {mine ? m.content : <AnswerText content={m.content} sources={m.sources} />}
        </Typography>
        {!mine && <GroundingNote grounding={m.grounding} asOf={m.asOf} intent={m.intent} />}
        {chart && (
          <ToggleButtonGroup size="small" exclusive value={asChart ? 'chart' : 'table'} onChange={(_e, v) => v && setAsChart(v === 'chart')} sx={{ mt: 1 }} aria-label={translate('Yanıt görünümü')}>
            <ToggleButton value="table">{translate('Tablo')}</ToggleButton>
            <ToggleButton value="chart">{translate('Grafik')}</ToggleButton>
          </ToggleButtonGroup>
        )}
        {chart && asChart && <AnswerChart data={chart} />}
        {m.table && m.table.rows.length > 0 && !(chart && asChart) && (
          <TableContainer sx={{ mt: 1, maxHeight: 260 }}>
            <Table size="small" aria-label={translate('Yanıt tablosu')}>
              <TableHead>
                <TableRow>
                  {m.table.columns.map((c) => (
                    <TableCell key={c}>{c}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {m.table.rows.map((r, i) => (
                  <TableRow key={i}>
                    {r.map((c, j) => (
                      <TableCell key={j} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                        {c}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {m.suggestions && m.suggestions.length > 0 && (
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ mt: 1, flexWrap: 'wrap' }}>
            {m.suggestions.map((s) => (
              <Chip key={s.key} size="small" variant="outlined" label={s.question} onClick={() => onPick(s.key, s.question)} />
            ))}
          </Stack>
        )}
      </Box>
      {!mine && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {m.sources
            .filter((s) => s.path)
            .map((s) => (
              <Button key={s.path + s.label} size="small" component={RouterLink} to={s.path} sx={{ px: 0.5, minWidth: 0, fontWeight: s.cited ? 700 : undefined }}>
                {s.ref ? `${s.ref} · ${sourceLabel(s)}` : sourceLabel(s)}
              </Button>
            ))}
          <Typography variant="caption" color="text.secondary">
            {m.credits > 0 ? translate('{fmtCredits} harcandı', { fmtCredits: fmtCredits(m.credits) }) : translate('Kredi harcanmadı')}
          </Typography>
          {onRate && (
            <>
              <Tooltip title={translate('Yararlı')}>
                <IconButton size="small" aria-label={translate('Yanıt yararlı')} aria-pressed={m.rating === 1} color={m.rating === 1 ? 'primary' : 'default'} onClick={() => onRate(m.id, 1)}>
                  <ThumbUpIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
              <Tooltip title={translate('Yararlı değil')}>
                <IconButton size="small" aria-label={translate('Yanıt yararlı değil')} aria-pressed={m.rating === -1} color={m.rating === -1 ? 'error' : 'default'} onClick={() => onRate(m.id, -1)}>
                  <ThumbDownIcon fontSize="inherit" />
                </IconButton>
              </Tooltip>
            </>
          )}
        </Stack>
      )}
    </Box>
  );
}

type TopicTab = ConversationTopic | 'ALL' | 'ARCHIVE';

/** s-ai: konuşmayı yeniden adlandırma ve konusunu değiştirme penceresi. */
function EditConversationDialog({ row, onClose }: { row: AiConversationRow | null; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [title, setTitle] = useState('');
  const [topic, setTopic] = useState<ConversationTopic>('GENERAL');
  useEffect(() => {
    if (row) {
      setTitle(row.title);
      setTopic(row.topic);
    }
  }, [row]);
  const save = useMutation({
    mutationFn: () => api.patch(`/ai/conversations/${row!.id}`, { title: title.trim(), topic }),
    onSuccess: async () => {
      onClose();
      await Promise.all(['ai-conversations', 'ai-conversation'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  return (
    <Dialog open={!!row} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{translate('Konuşmayı düzenle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <ErrorAlert error={save.error} />
          <TextField label={translate('Başlık')} value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} autoFocus fullWidth />
          <TextField select label={translate('Konu')} value={topic} onChange={(e) => setTopic(e.target.value as ConversationTopic)} fullWidth>
            {TOPIC_KEYS.map((k) => (
              <MenuItem key={k} value={k}>
                {translate(TOPIC_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" onClick={() => save.mutate()} disabled={!title.trim() || save.isPending}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function History({ onOpen, activeId, onDeleted }: { onOpen(id: string): void; activeId: string | null; onDeleted(id: string): void }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [tab, setTab] = useState<TopicTab>('ALL');
  const term = useDebounced(q, 250);
  const list = useConversations({ q: term || undefined, sort, topic: tab === 'ALL' || tab === 'ARCHIVE' ? undefined : tab, archived: tab === 'ARCHIVE' });
  const { api } = useSession();
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const [editing, setEditing] = useState<AiConversationRow | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/conversations/${id}`),
    onSuccess: async (_r, id) => {
      setDeleting(null);
      onDeleted(id);
      await qc.invalidateQueries({ queryKey: ['ai-conversations'] });
    },
  });
  const archive = useMutation({
    mutationFn: (v: { id: string; archived: boolean }) => api.patch(`/ai/conversations/${v.id}`, { archived: v.archived }),
    onSuccess: async () => {
      await Promise.all(['ai-conversations', 'ai-conversation'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });
  const total = list.data?.topics?.reduce((a, t) => a + t.count, 0) ?? 0;
  const emptyText = term ? translate('Aramaya uyan konuşma yok.') : tab === 'ARCHIVE' ? translate('Arşivde konuşma yok.') : tab === 'ALL' ? translate('Henüz konuşma yok.') : translate('Bu konuda konuşma yok.');
  const topics = list.data?.topics ?? TOPIC_KEYS.map((k) => ({ key: k, label: translate(TOPIC_LABEL[k]), count: 0 }));
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} alignItems="center">
        <TextField size="small" fullWidth label={translate('Geçmişte ara')} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select size="small" value={sort} onChange={(e) => setSort(e.target.value as 'newest' | 'oldest')} inputProps={{ 'aria-label': translate('Sıralama') }}>
          <MenuItem value="newest">{translate('En yeni')}</MenuItem>
          <MenuItem value="oldest">{translate('En eski')}</MenuItem>
        </Select>
      </Stack>
      <Tabs value={tab} onChange={(_e, v: TopicTab) => setTab(v)} variant="scrollable" scrollButtons="auto" aria-label={translate('Konu sekmeleri')} sx={{ minHeight: 36 }}>
        <Tab value="ALL" label={translate('Hepsi ({total})', { total })} sx={{ minHeight: 36, py: 0.5 }} />
        {topics.map((t) => (
          <Tab key={t.key} value={t.key} label={`${t.label} (${t.count})`} sx={{ minHeight: 36, py: 0.5 }} />
        ))}
        <Tab value="ARCHIVE" label={translate('Arşiv ({v})', { v: list.data?.archivedCount ?? 0 })} sx={{ minHeight: 36, py: 0.5 }} />
      </Tabs>
      <ErrorAlert error={list.error ?? archive.error} />
      {list.isPending ? (
        <Loading rows={2} />
      ) : list.data!.items.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {emptyText}
        </Typography>
      ) : (
        <Stack spacing={0.5} component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }} aria-label={translate('Konuşma geçmişi')}>
          {list.data!.items.map((c) => (
            <Stack
              key={c.id}
              component="li"
              direction="row"
              alignItems="center"
              sx={{ border: '1px solid', borderColor: c.id === activeId ? 'text.primary' : 'divider', borderRadius: 2, pl: 1.5 }}
            >
              <Box sx={{ flex: 1, minWidth: 0, py: 0.75, cursor: 'pointer' }} onClick={() => onOpen(c.id)}>
                <Typography variant="body2" noWrap fontWeight={600}>
                  {c.title}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {translate(TOPIC_LABEL[c.topic] ?? c.topic)} · {fmtDateTime(c.lastMessageAt)} · {translate('{n} mesaj', { n: c.messageCount })} · {c.creditsUsed ? fmtCredits(c.creditsUsed) : translate('kredisiz')}
                </Typography>
              </Box>
              <Tooltip title={translate('Yeniden adlandır ya da konusunu değiştir')}>
                <IconButton aria-label={translate('{title} konuşmasını düzenle', { title: c.title })} onClick={() => setEditing(c)}>
                  <EditIcon fontSize="small" />
                </IconButton>
              </Tooltip>
              <Tooltip title={c.archivedAt ? translate('Arşivden çıkar') : translate('Arşivle')}>
                <span>
                  <IconButton
                    aria-label={c.archivedAt ? translate('{title} konuşmasını arşivden çıkar', { title: c.title }) : translate('{title} konuşmasını arşivle', { title: c.title })}
                    onClick={() => archive.mutate({ id: c.id, archived: !c.archivedAt })}
                    disabled={archive.isPending}
                  >
                    {c.archivedAt ? <UnarchiveIcon fontSize="small" /> : <ArchiveIcon fontSize="small" />}
                  </IconButton>
                </span>
              </Tooltip>
              <Tooltip title={translate('Konuşmayı sil')}>
                <IconButton aria-label={translate('{title} konuşmasını sil', { title: c.title })} onClick={() => setDeleting({ id: c.id, title: c.title })}>
                  <DeleteIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Stack>
          ))}
        </Stack>
      )}
      <Typography variant="caption" color="text.secondary">
        {translate('Konuşmalar yalnızca size görünür ve son mesajdan sonra {gun} gün saklanır (arşivdekiler dahil). Konu ilk sorudan kendiliğinden seçilir; değiştirebilirsiniz.', { gun: list.data?.retentionDays ?? 90 })}
      </Typography>
      <EditConversationDialog row={editing} onClose={() => setEditing(null)} />
      <ConfirmDialog
        open={!!deleting}
        title={translate('Konuşma silinsin mi?')}
        text={translate('"{v}" konuşması ve bütün mesajları kalıcı olarak silinir.', { v: deleting?.title ?? '' })}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(null)}
      />
    </Stack>
  );
}

export function AssistantPanel({ onClose, compact = false }: { onClose?: () => void; compact?: boolean }) {
  const overview = useAiOverview();
  const { api, user } = useSession();
  const access = useAccess();
  const qc = useQueryClient();
  const [view, setView] = useState<View>('chat');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversation = useConversation(conversationId);
  const [pending, setPending] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const [model, setModel] = useState('auto');
  const [effort, setEffort] = useState<AiEffort>('medium');
  const [listening, setListening] = useState(false);
  const [rated, setRated] = useState<Record<string, 1 | -1 | null>>({});
  const Speech = speechRecognitionCtor();
  const rate = useMutation({
    mutationFn: (v: { id: string; rating: 1 | -1 }) => api.post<{ rating: 1 | -1 | null }>(`/ai/messages/${v.id}/rating`, { rating: v.rating }),
    onSuccess: (res, v) => setRated((r) => ({ ...r, [v.id]: res.rating })),
  });
  const [attachment, setAttachment] = useState<{ name: string; text: string } | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [presetQ, setPresetQ] = useState('');
  const [category, setCategory] = useState<AiCategory | 'ALL'>('ALL');
  const fileRef = useRef<HTMLInputElement>(null);
  const invoiceRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // s-ai: sohbete yüklenen fotoğraf / PDF faturadan taslak.
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [invoiceBranch, setInvoiceBranch] = useState('');
  const [invoiceKind, setInvoiceKind] = useState<'PURCHASE' | 'SALES'>('PURCHASE');
  const canInvoice = can(access.data, 'INVOICE_CREATE');
  const branches = useBranches(canInvoice);
  const branchList = (branches.data ?? []).filter((b) => !b.archivedAt);
  const draftBranch = invoiceBranch || (branchList.length === 1 ? branchList[0]!.id : '');
  const invoiceDraft = useMutation({
    mutationFn: (v: { file: File; branchId: string; kind: 'PURCHASE' | 'SALES' }) => {
      const form = new FormData();
      form.append('file', v.file);
      const q = new URLSearchParams({ branchId: v.branchId, kind: v.kind, ...(conversationId ? { conversationId } : {}) });
      return api.upload<InvoiceDraftResponse>(`/ai/invoice-draft?${q.toString()}`, form);
    },
    onSuccess: async (res) => {
      setConversationId(res.conversation.id);
      setPending(res.messages);
      setInvoiceFile(null);
      await Promise.all([...AI_INVALIDATE, 'ledger-invoices'].map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  const ask = useMutation({
    mutationFn: (body: object) => api.post<AskResponse>('/ai/ask', body),
    onSuccess: async (res) => {
      setConversationId(res.conversation.id);
      setPending(res.messages);
      setText('');
      setAttachment(null);
      await Promise.all(AI_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  useEffect(() => {
    // Sunucudaki konuşma gelince geçici mesajlar bırakılır.
    if (conversation.data) setPending([]);
  }, [conversation.data]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [conversation.data, pending]);

  const messages = useMemo(() => {
    const saved = conversation.data?.messages ?? [];
    const ids = new Set(saved.map((m) => m.id));
    return [...saved, ...pending.filter((m) => !ids.has(m.id))];
  }, [conversation.data, pending]);

  if (overview.isPending) return <Loading rows={3} />;
  if (overview.error) return <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} />;
  const o = overview.data!;
  const featured = o.presets.filter((p) => p.featured);
  const filtered = filterPresets(o.presets, presetQ, category);
  const firstName = (user?.fullName ?? '').split(/\s+/)[0];
  const canFree = o.features.freeText;
  const canDoc = o.features.document;

  const send = (body: { text: string; tool?: string }) => {
    if (ask.isPending) return;
    ask.mutate({ ...body, ...(conversationId ? { conversationId } : {}), ...(model !== 'auto' ? { model } : {}), ...(effort !== 'medium' ? { effort } : {}), ...(attachment ? { attachment } : {}) });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    send({ text: t });
  };
  const onInvoiceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!isInvoiceFile(f)) {
      setAttachError(translate('Fatura için fotoğraf (JPEG, PNG, WebP), PDF ya da e-Fatura XML dosyası seçin.'));
      return;
    }
    setAttachError(null);
    invoiceDraft.reset();
    setInvoiceFile(f);
  };
  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    // Fotoğraf ve PDF metin olarak okunmaz: fatura taslağı yoluna gider.
    if (canInvoice && o.features.invoiceRead && isInvoiceFile(f) && !/\.xml$/i.test(f.name)) {
      setAttachError(null);
      invoiceDraft.reset();
      setInvoiceFile(f);
      return;
    }
    try {
      setAttachment(await readAttachment(f));
      setAttachError(null);
    } catch (err) {
      setAttachError(err instanceof AttachmentError ? err.message : translate('Belge okunamadı.'));
    }
  };
  const listen = () => {
    if (!Speech || listening) return;
    const rec = new Speech() as {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onend: (() => void) | null;
      onerror: (() => void) | null;
      start(): void;
    };
    rec.lang = speechLocale();
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const said = e.results[0]?.[0]?.transcript ?? '';
      if (said) setText((t) => `${t ? `${t} ` : ''}${said}`.slice(0, 2000));
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    setListening(true);
    rec.start();
  };
  const fresh = () => {
    setConversationId(null);
    setPending([]);
    setView('chat');
    ask.reset();
  };

  return (
    <Stack spacing={1.5} sx={{ height: '100%', minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1}>
        <Typography component="h2" variant="h6" sx={{ flex: 1 }}>
          {translate('Asistan')}
        </Typography>
        <Tooltip title={translate('Bu ay kalan: {fmtCredits} (aylık {fmtCredits2})', { fmtCredits: fmtCredits(o.balance.balance), fmtCredits2: fmtCredits(o.balance.monthly.granted) })}>
          <span>
            <StatusBadge status={balanceTone(o.balance)} label={fmtCredits(o.balance.balance)} />
          </span>
        </Tooltip>
        <Tooltip title={translate('Yeni konuşma')}>
          <IconButton aria-label={translate('Yeni konuşma')} onClick={fresh}>
            <AddCommentIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={translate('Geçmiş')}>
          <IconButton aria-label={translate('Konuşma geçmişi')} aria-pressed={view === 'history'} onClick={() => setView(view === 'history' ? 'chat' : 'history')}>
            <HistoryIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        {onClose && (
          <IconButton aria-label={translate('Asistanı kapat')} onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>

      {!o.features.assistant && <Alert severity="info">{translate('Asistan yapay zekâ ayarlarında kapatılmış.')}</Alert>}

      {view === 'history' ? (
        <History
          activeId={conversationId}
          onOpen={(id) => {
            setConversationId(id);
            setPending([]);
            setView('chat');
          }}
          onDeleted={(id) => id === conversationId && fresh()}
        />
      ) : (
        <>
          <Box sx={{ flex: 1, minHeight: compact ? 200 : 280, overflowY: 'auto' }}>
            {messages.length === 0 ? (
              <Stack spacing={1.5}>
                <Typography variant="h5" component="p">
                  {o.greeting}
                  {firstName ? `, ${firstName}` : ''}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {translate('İşletmenizle ilgili soruları kendi yetkinizle yanıtlarım. Hazır sorular kredi harcamaz.')}
                </Typography>
                {o.presets.length === 0 ? (
                  <Alert severity="info">{translate('Yetkinizde yanıtlayabileceğim hazır soru yok.')}</Alert>
                ) : (
                  <Stack spacing={0.75} aria-label={translate('Önerilen sorular')}>
                    {featured.map((p) => (
                      <Button key={p.key} variant="outlined" sx={{ justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => send({ text: p.question, tool: p.key })} disabled={!o.features.assistant}>
                        {p.question}
                      </Button>
                    ))}
                    <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => setMore((v) => !v)} aria-expanded={more}>
                      {more ? translate('Daha az soru') : translate('Daha fazla soru')}
                    </Button>
                  </Stack>
                )}
                {more && (
                  <Stack spacing={1}>
                    <TextField size="small" label={translate('Soru ara')} value={presetQ} onChange={(e) => setPresetQ(e.target.value)} />
                    <ToggleButtonGroup size="small" exclusive value={category} onChange={(_e, v) => v && setCategory(v)} aria-label={translate('Soru kategorisi')} sx={{ flexWrap: 'wrap' }}>
                      <ToggleButton value="ALL">{translate('Hepsi')}</ToggleButton>
                      {o.categories.map((c) => (
                        <ToggleButton key={c.key} value={c.key}>
                          {c.label}
                        </ToggleButton>
                      ))}
                    </ToggleButtonGroup>
                    {filtered.length === 0 ? (
                      <Typography variant="body2" color="text.secondary">
                        {translate('Bu kategoride yetkinize uyan soru yok.')}
                      </Typography>
                    ) : (
                      <Stack spacing={0.5} aria-label={translate('Bütün sorular')}>
                        {filtered.map((p) => (
                          <Button key={p.key} size="small" sx={{ justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => send({ text: p.question, tool: p.key })}>
                            {p.question}
                          </Button>
                        ))}
                      </Stack>
                    )}
                  </Stack>
                )}
              </Stack>
            ) : (
              <Stack spacing={1.5} aria-live="polite">
                {conversation.isFetching && !conversation.data && <Loading rows={2} />}
                {messages.map((m) => (
                  <MessageBubble
                    key={m.id}
                    m={m.id in rated ? { ...m, rating: rated[m.id] } : m}
                    onPick={(key, question) => send({ text: question, tool: key })}
                    onRate={m.role === 'ASSISTANT' ? (id, rating) => rate.mutate({ id, rating }) : undefined}
                  />
                ))}
                <div ref={endRef} />
              </Stack>
            )}
          </Box>

          <ErrorAlert error={ask.error ?? conversation.error ?? rate.error ?? invoiceDraft.error} />
          {attachError && <Alert severity="warning">{attachError}</Alert>}
          {!canFree && (
            <Typography variant="caption" color="text.secondary">
              {o.providerAvailable
                ? translate('Serbest soru yapay zekâ ayarlarında kapalı; hazır sorular çalışır.')
                : translate('Serbest soru ve belge okuma için bir yapay zekâ sağlayıcısı tanımlı değil; hazır sorular ve onlara benzeyen sorular yanıtlanır.')}
            </Typography>
          )}
          {o.features.invoiceRead && canInvoice && !invoiceFile && (
            <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap">
              <Button size="small" startIcon={<ReceiptIcon fontSize="small" />} onClick={() => invoiceRef.current?.click()} disabled={!o.features.assistant}>
                {translate('Fatura fotoğrafı ya da PDF\'inden taslak')}
              </Button>
              <Button size="small" component={RouterLink} to="/panel/finans/faturalar/yeni">
                {translate('Fatura formunda oku')}
              </Button>
            </Stack>
          )}
          {invoiceFile && (
            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }} data-testid="ai-invoice-draft">
              <Stack spacing={1}>
                <Chip size="small" sx={{ alignSelf: 'flex-start' }} icon={<ReceiptIcon fontSize="small" />} label={translate('Fatura: {name}', { name: invoiceFile.name })} onDelete={() => setInvoiceFile(null)} />
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <ToggleButtonGroup size="small" exclusive value={invoiceKind} onChange={(_e, v) => v && setInvoiceKind(v)} aria-label={translate('Fatura türü')}>
                    <ToggleButton value="PURCHASE">{translate('Alış')}</ToggleButton>
                    <ToggleButton value="SALES">{translate('Satış')}</ToggleButton>
                  </ToggleButtonGroup>
                  {branchList.length > 1 && (
                    <TextField select size="small" label={translate('Şube')} value={invoiceBranch} onChange={(e) => setInvoiceBranch(e.target.value)} sx={{ minWidth: 180 }}>
                      {branchList.map((b) => (
                        <MenuItem key={b.id} value={b.id}>
                          {b.name}
                        </MenuItem>
                      ))}
                    </TextField>
                  )}
                  <Button
                    variant="contained"
                    size="small"
                    onClick={() => invoiceDraft.mutate({ file: invoiceFile, branchId: draftBranch, kind: invoiceKind })}
                    disabled={!draftBranch || invoiceDraft.isPending}
                  >
                    {invoiceDraft.isPending ? translate('Okunuyor…') : translate('Taslak çıkar')}
                  </Button>
                </Stack>
                <Typography variant="caption" color="text.secondary">
                  {translate('Belge fatura okuyucusuyla okunur (kredi ya da hesabınızın kendi yapay zekâ anahtarı). Taslak kesinleşmez; açıp kontrol edersiniz, geri alınabilir.')}
                </Typography>
              </Stack>
            </Box>
          )}
          {o.balance.exhausted && <Alert severity="warning">{translate('Bu ayın kredisi bitti. Hazır sorular kredi harcamadan çalışmaya devam eder.')}</Alert>}

          <Box component="form" onSubmit={submit}>
            {attachment && (
              <Chip size="small" sx={{ mb: 1 }} label={translate('Belge: {name}', { name: attachment.name })} onDelete={() => setAttachment(null)} />
            )}
            <TextField
              fullWidth
              size="small"
              multiline
              maxRows={4}
              label={translate('Sorunuzu yazın')}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 2000))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) submit(e);
              }}
              disabled={!o.features.assistant}
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <Tooltip title={canDoc ? (canInvoice && o.features.invoiceRead ? translate('Belge ekle (.txt, .csv, .md, .json; fatura fotoğrafı ya da PDF)') : translate('Belge ekle (.txt, .csv, .md, .json)')) : translate('Belge okuma için sağlayıcı gerekir')}>
                        <span>
                          <IconButton aria-label={translate('Belge ekle')} onClick={() => fileRef.current?.click()} disabled={!o.features.assistant}>
                            <AttachFileIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      {Speech && (
                        <Tooltip title={listening ? translate('Dinleniyor…') : translate('Sesle sor')}>
                          <span>
                            <IconButton aria-label={translate('Sesle sor')} aria-pressed={listening} color={listening ? 'error' : 'default'} onClick={listen} disabled={!o.features.assistant || listening}>
                              <MicIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                      <IconButton type="submit" aria-label={translate('Gönder')} disabled={!text.trim() || ask.isPending || !o.features.assistant}>
                        <SendIcon fontSize="small" />
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />
            <input
              ref={fileRef}
              type="file"
              hidden
              accept={`.txt,.csv,.md,.json,text/plain,text/csv,application/json${canInvoice && o.features.invoiceRead ? ',.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf' : ''}`}
              onChange={onFile}
              data-testid="ai-file"
            />
            <input ref={invoiceRef} type="file" hidden accept={INVOICE_FILE_ACCEPT} onChange={onInvoiceFile} data-testid="ai-invoice-file" />
          </Box>
          {canFree && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">
                {translate('Yanıt')}
              </Typography>
              <ToggleButtonGroup size="small" exclusive value={effort} onChange={(_e, v: AiEffort | null) => v && setEffort(v)} aria-label={translate('Yanıt ayrıntısı')}>
                {(Object.keys(EFFORT_LABEL) as AiEffort[]).map((k) => (
                  <ToggleButton key={k} value={k}>
                    {translate(EFFORT_LABEL[k])}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </Stack>
          )}
          {o.models.length > 0 && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="caption" color="text.secondary">
                {translate('Model')}
              </Typography>
              <Select size="small" value={model} onChange={(e) => setModel(e.target.value)} inputProps={{ 'aria-label': translate('Model') }} sx={{ minWidth: 200 }}>
                <MenuItem value="auto">{translate('Otomatik')}</MenuItem>
                {modelsByProvider(o.models).flatMap((g) => [
                  <ListSubheader key={`h-${g.provider}`}>{g.label}</ListSubheader>,
                  ...g.models.map((m) => (
                    <MenuItem key={m.key} value={m.key}>
                      {m.label} · {multiplierLabel(m.creditMultiplier)}
                      {m.recommended ? translate(' · Önerilen') : ''}
                    </MenuItem>
                  )),
                ])}
              </Select>
            </Stack>
          )}
        </>
      )}
    </Stack>
  );
}
