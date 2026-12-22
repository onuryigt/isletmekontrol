/**
 * Asistan (56. aşama): üst çubuktaki çekmecede ve Yapay zekâ sayfasında
 * aynı bileşen. Hazır sorular kişinin kendi yetkisiyle, kredi harcamadan
 * yanıtlanır; serbest soru ve belge bir sağlayıcı ve kredi ister.
 */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DocumentIcon from '@mui/icons-material/FindInPageOutlined';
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
  ButtonBase,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  ListSubheader,
  Menu,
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
  AI_PATH,
  type AiConversationRow,
  type AiMessage,
  type AskResponse,
  AttachmentError,
  type AiEffort,
  balanceTone,
  chartSeries,
  type ChartData,
  type ConversationTopic,
  EFFORT_LABEL,
  speechRecognitionCtor,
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
import { fold } from '../../lib/shellIndex';
import { useBranches } from '../../lib/queries';
import { useAccess, useSession } from '../../lib/session';
import { useDebounced } from '../../lib/useDebounced';
import { ConfirmDialog, ErrorAlert, Loading } from '../common';
import { StatusBadge } from '../ui';
import { ASSISTANT_CHART_COLORS } from '../../design/tokens';
import { currentLocale, t as translate } from '../../i18n';
import { AssistantActions, AssistantStart } from './AssistantStart';
import { DocumentQuestion } from './DocumentQuestion';
import { documentLimits, pendingApproval, questionLabel } from './documentRequest';
import { AnswerText, GroundingNote, isPanelSource, sourceLabel } from './AnswerSources';

/** Ses tanıma dili: panelin etkin dili (Arapçada bölge etiketi gerekir). */
const speechLocale = () => (currentLocale() === 'ar' ? 'ar-SA' : currentLocale());

type View = 'chat' | 'history';

/** Yanıt tablosunun basit çubuk grafiği (kütüphanesiz SVG). */
export function AnswerChart({ data, display }: { data: ChartData; display?: string[] }) {
  const values = data.points.map((p) => p.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const x = (value: number) => 0.5 + ((value - min) / (max - min || 1)) * 99;
  const zero = x(0);
  const fmt = new Intl.NumberFormat(currentLocale(), { maximumSignificantDigits: 15 });
  return (
    <Stack spacing={1.25} role="img" aria-label={translate('{column} grafiği', { column: data.column })} sx={{ mt: 1 }}>
      {data.points.map((p, i) => {
        const end = x(p.value);
        const value = display?.[i] ?? fmt.format(p.value);
        return (
          <Box key={i}>
            <Stack direction="row" gap={1} justifyContent="space-between" alignItems="baseline">
              <Typography variant="body2" noWrap title={p.label}>{p.label}</Typography>
              <Typography variant="body2" fontWeight={600} dir="auto"
                sx={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0, maxWidth: '64%', overflowWrap: 'anywhere' }}>
                {value}
              </Typography>
            </Stack>
            <svg aria-hidden="true" width="100%" height="14" style={{ display: 'block' }}>
              <rect x={Math.min(end, zero) + '%'} y="3" width={Math.abs(end - zero) + '%'} height="8" rx="2"
                fill={p.value < 0 ? ASSISTANT_CHART_COLORS.negative : ASSISTANT_CHART_COLORS.positive} />
              <line x1={zero + '%'} x2={zero + '%'} y1="1" y2="13" stroke="currentColor" strokeOpacity={0.6} />
            </svg>
          </Box>
        );
      })}
    </Stack>
  );
}

function MessageBubble({ m, onPick, onRate, disabled }: { m: AiMessage; disabled: boolean; onPick(key: string, question: string): void; onRate?(id: string, rating: 1 | -1): void }) {
  const linked = m.sources.filter((s) => isPanelSource(s.path));
  const mine = m.role === 'USER';
  const locale = currentLocale();
  const series = useMemo(() => mine ? [] : chartSeries(m.table), [mine, m.table, locale]);
  const [column, setColumn] = useState('');
  const selected = series.find((s) => s.data.column === column) ?? series[0];
  const chart = selected?.data;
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
          <Typography variant="caption" color="text.secondary" component="div" sx={{ overflowWrap: 'anywhere' }}>
            {translate('Eklenen belge:')}{' '}{m.attachmentName}
          </Typography>
        )}
        <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {mine ? m.content : <AnswerText content={m.content} sources={m.sources} />}
        </Typography>
        {!mine && <GroundingNote grounding={m.grounding} asOf={m.asOf} intent={m.intent} />}
        {chart && (
          <ToggleButtonGroup size="small" exclusive value={asChart ? 'chart' : 'table'} onChange={(_e, v) => v && setAsChart(v === 'chart')} sx={{ mt: 1 }} aria-label={translate('Yanıt görünümü')}>
            <ToggleButton value="table">{translate('Tablo')}</ToggleButton>
            <ToggleButton value="chart">{translate('Grafik')}</ToggleButton>
          </ToggleButtonGroup>
        )}
        {chart && asChart && (
          <>
            {series.length > 1 ? (
              <TextField select fullWidth size="small" sx={{ mt: 1.5 }} label={translate('Ölçü')}
                value={chart.column} onChange={(e) => setColumn(e.target.value)}>
                {series.map(({ data }) => <MenuItem key={data.column} value={data.column}>{data.column}</MenuItem>)}
              </TextField>
            ) : (
              <Typography variant="subtitle2" sx={{ mt: 1, overflowWrap: 'anywhere' }}>{chart.column}</Typography>
            )}
            <AnswerChart data={chart} display={selected?.display} />
            {m.table && chart.points.length < m.table.rows.length && (
              <Typography variant="caption" color="text.secondary">
                {translate('Grafik ilk {n} satırı gösteriyor. Tümü için tabloya geçin.', { n: chart.points.length })}
              </Typography>
            )}
          </>
        )}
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
              <Chip key={s.key} disabled={disabled} variant="outlined" label={s.question} onClick={() => onPick(s.key, s.question)}
                sx={{ minHeight: 44, height: 'auto', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.5 } }} />
            ))}
          </Stack>
        )}
      </Box>
      {!mine && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          {linked.length > 0 && (
            <Stack role="group" aria-label={translate('Kaynaklar')} direction="row" spacing={0.75} useFlexGap
              sx={{ width: '100%', flexWrap: 'wrap', alignItems: 'center' }}>
              <Typography variant="caption" color="text.secondary">{translate('Kaynaklar')}</Typography>
              {linked.map((s) => (
                <Button key={s.path + s.label + s.ref} size="small" component={RouterLink} to={s.path}
                  sx={{ minWidth: 0, minHeight: 44, overflowWrap: 'anywhere', fontWeight: s.cited ? 700 : undefined }}>
                  {s.ref ? `${s.ref} · ${sourceLabel(s)}` : sourceLabel(s)}
                </Button>
              ))}
            </Stack>
          )}
          {m.intent === 'invoice_draft' && (
            <Button size="small" component={RouterLink} to={AI_PATH + '?sekme=baglantilar'}>{translate('Son yazma işlemleri')}</Button>
          )}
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

/** Yalnız bu konuşmada art arda tamamlanmış metin çiftlerini kullan.
 * Belge, fatura ve eksik yanıtlar yeniden gönderilemez. */
function questionPair(messages: AiMessage[], offset: number) {
  const answer = messages.at(-1 - offset);
  const question = messages.at(-2 - offset);
  if (question?.role !== 'USER' || answer?.role !== 'ASSISTANT' || !question.content.trim()
      || question.attachmentName || answer.attachmentName || answer.intent === 'invoice_draft' || answer.intent === 'document') return null;
  return { question, answer };
}

function CompareAnswers({ messages, models }: { messages: AiMessage[]; models: { key: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const previous = questionPair(messages, 2);
  const latest = questionPair(messages, 0);
  if (!previous || !latest) return null;
  const title = translate('Son iki yanıtı karşılaştır');
  return (
    <>
      <Button sx={{ minHeight: 44 }} onClick={() => setOpen(true)}>{title}</Button>
      <Dialog open={open} onClose={() => setOpen(false)} aria-label={title} maxWidth="lg" fullWidth
        sx={{ '& .MuiDialog-paper': { m: { xs: 1, sm: 4 }, width: { xs: 'calc(100% - 16px)', sm: '100%' } } }}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent dividers sx={{ px: { xs: 1.5, sm: 3 } }}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' } }}>
            {[previous, latest].map(({ question, answer }, i) => (
              <Stack component="section" key={answer.id} spacing={1} sx={{ minWidth: 0 }}>
                <Typography component="h3" variant="subtitle2">
                  {i === 0 ? translate('Önceki yanıt') : translate('Son yanıt')}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  {fmtDateTime(answer.createdAt)}
                  {answer.model && ' · ' + (models.find((m) => m.key === answer.model)?.label ?? answer.model)}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{question.content}</Typography>
                <MessageBubble m={{ ...answer, suggestions: null }} disabled onPick={() => {}} />
              </Stack>
            ))}
          </Box>
        </DialogContent>
        <DialogActions><Button sx={{ minHeight: 44 }} onClick={() => setOpen(false)}>{translate('Kapat')}</Button></DialogActions>
      </Dialog>
    </>
  );
}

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
      {list.error ? null : list.isPending ? (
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
              <ButtonBase sx={{ flex: 1, minWidth: 0, minHeight: 44, py: 0.75, display: 'block', textAlign: 'start' }} onClick={() => onOpen(c.id)}>
                <Typography component="span" variant="body2" noWrap fontWeight={600} sx={{ display: 'block' }}>
                  {c.title}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  {translate(TOPIC_LABEL[c.topic] ?? TOPIC_LABEL.GENERAL)} · {fmtDateTime(c.lastMessageAt)} · {translate('{n} mesaj', { n: c.messageCount })} · {c.creditsUsed ? fmtCredits(c.creditsUsed) : translate('kredisiz')}
                </Typography>
              </ButtonBase>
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

type PanelProps = { onClose?: () => void; compact?: boolean };

export function AssistantPanel(props: PanelProps) {
  const { user, accountId, view } = useSession();
  // Bir hesaptaki metni, eki veya seçili şubeyi diğerine taşımayın.
  return <PanelSession key={JSON.stringify([accountId, user?.id, !!view])} {...props} />;
}

function PanelSession({ onClose, compact = false }: PanelProps) {
  const overview = useAiOverview();
  // Başka bir sekmede ödeme kaynağı değişmiş olabilir. Devam eden isteği paylaş.
  const refreshOverview = overview.refetch;
  useEffect(() => { void refreshOverview({ cancelRefetch: false }); }, [refreshOverview]);
  const { api, user, accountId, view: supportView } = useSession();
  const access = useAccess();
  const qc = useQueryClient();
  const [view, setView] = useState<View>('chat');
  const [conversationId, setConversationId] = useState<string | null>(null);
  const conversation = useConversation(conversationId);
  const [pending, setPending] = useState<AiMessage[]>([]);
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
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
  const [readingFile, setReadingFile] = useState(false);
  const [documentOpen, setDocumentOpen] = useState(false);
  const [otherAnswer, setOtherAnswer] = useState(false);
  const [attachAnchor, setAttachAnchor] = useState<HTMLElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const invoiceRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  // s-ai: sohbete yüklenen fotoğraf / PDF faturadan taslak.
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [invoiceBranch, setInvoiceBranch] = useState('');
  const [invoiceKind, setInvoiceKind] = useState<'PURCHASE' | 'SALES'>('PURCHASE');
  const canInvoice = !supportView && can(access.data, 'INVOICE_CREATE') && !!overview.data?.features.invoiceRead;
  const branches = useBranches(canInvoice && !!invoiceFile);
  const branchList = (branches.data ?? []).filter((b) => !b.archivedAt);
  const draftBranch = branchList.length === 1 ? branchList[0]!.id : branchList.find((b) => b.id === invoiceBranch)?.id ?? '';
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
    mutationFn: ({ body }: { body: { text: string; tool?: string }; fromInput: boolean }) => api.post<AskResponse>('/ai/ask', body),
    onSuccess: async (res, { fromInput }) => {
      setConversationId(res.conversation.id);
      setPending(res.messages);
      setEditingId(null);
      if (fromInput) {
        setText('');
        setAttachment(null);
      }
      await Promise.all(AI_INVALIDATE.map((k) => qc.invalidateQueries({ queryKey: [k] })));
    },
  });

  useEffect(() => {
    // Sunucudaki konuşma gelince geçici mesajlar bırakılır.
    const saved = conversation.data?.messages;
    if (saved) setPending((items) => items.length && items.every((m) => saved.some((s) => s.id === m.id)) ? [] : items);
  }, [conversation.data]);

  useEffect(() => {
    if (conversationId || invoiceFile || ask.error || attachError) endRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [conversationId, conversation.data, pending, invoiceFile, ask.error, invoiceDraft.error, attachError]);

  const messages = useMemo(() => {
    const saved = conversation.data?.messages ?? [];
    const ids = new Set(saved.map((m) => m.id));
    return [...saved, ...pending.filter((m) => !ids.has(m.id))];
  }, [conversation.data, pending]);

  const fileScope = !supportView && !access.error && can(access.data, 'AI_USE') && accountId && user?.id
    && access.data?.account.id === accountId && access.data.membershipId && overview.data?.fileQuestion && !overview.error
    ? 'ik.document.' + JSON.stringify([accountId, user.id, access.data.membershipId]) : null;
  const limits = fileScope && overview.data ? documentLimits(overview.data) : null;
  const resume = fileScope && pendingApproval(fileScope);
  // Bekleyen onay sonuçlanınca kayıt silinir. Sonucu, kullanıcı kapatana kadar koru.
  const keepQuestion = !!fileScope && !invoiceFile && !attachment && !editingId && !listening
    && !ask.isPending && !invoiceDraft.isPending && !readingFile && view === 'chat';
  const allowQuestion = keepQuestion && !!(limits || resume);
  useEffect(() => {
    if (!keepQuestion) {
      setDocumentOpen(false);
      setAttachAnchor(null);
    }
  }, [keepQuestion]);

  if (overview.isPending || overview.error) {
    return (
      <Stack spacing={1}>
        {onClose && (
          <IconButton sx={{ alignSelf: 'flex-end' }} aria-label={translate('Asistanı kapat')} onClick={onClose}>
            <CloseIcon />
          </IconButton>
        )}
        {overview.error ? <ErrorAlert error={overview.error} onRetry={() => overview.refetch()} /> : <Loading rows={3} />}
      </Stack>
    );
  }
  const o = overview.data!;
  const firstName = (user?.fullName ?? '').split(/\s+/)[0];
  const canFree = o.features.freeText;
  const canDoc = o.features.document;
  const busy = ask.isPending || invoiceDraft.isPending || readingFile;
  const disabled = busy || !o.features.assistant || !!supportView;
  const composingInvoice = !!invoiceFile && canInvoice;
  const last = questionPair(messages, 0);
  const editing = last && editingId === last.question.id ? last : null;
  const repeatTool = editing && text.trim() === editing.question.content.trim() && !attachment
    ? o.presets.find((p) => p.key === editing.answer.intent)?.key : undefined;
  const answer = messages.at(-1);
  const question = messages.at(-2);
  const needsFile = answer?.role === 'ASSISTANT' && question?.role === 'USER' && !attachment && !invoiceFile &&
    !!(question.attachmentName || answer.attachmentName || answer.intent === 'invoice_draft' || answer.intent === 'document');
  const duplicateWithoutFile = needsFile && text.trim() === question?.content.trim();
  // Fiş numarası ve cari adı gibi hazır düğmesi olmayan metinleri de sunucu
  // ücretsiz eşleştirebilir. Serbest soru yetkisini yalnız sunucu değerlendirir.
  // Kapalıyken yalnız birebir yazılan hazır soruya anahtar ekle.
  // Açıkken yazım farkı yüzünden ücretsiz bir soruyu ücretli göndermeyin.
  const matchText = (value: string) => canFree ? fold(value) : value.trim();
  const normalized = !attachment && matchText(text);
  const inputTool = repeatTool ?? (normalized ? o.presets.find(p => matchText(p.question) === normalized)?.key : undefined);
  const cannotSubmit = duplicateWithoutFile || (!!attachment && !canDoc);
  const canReattach = answer?.intent === 'invoice_draft' ? canInvoice : canDoc;

  const ownBilling = o.ownKey ? translate('{saglayici} hesabınız ücretlendirilebilir. Paket kredisi kullanılmaz.', { saglayici: o.ownKey.label }) : null;
  const usageHint = ownBilling ?? (o.me?.limit != null ? <>
    <span>{translate('Kişisel kullanımınız {kullanilan} / {sinir} kredi.', { kullanilan: o.me.used, sinir: o.me.limit })}</span>{' '}
    {o.me.used >= o.me.limit
      ? translate('Kişisel sınırınız doldu. Hazır soruları ücretsiz kullanabilirsiniz.')
      : translate('Serbest sorular ortak paketinizden kredi harcayabilir.')}
  </> : translate('Serbest sorular ortak paketinizden kredi harcayabilir.'));
  const send = (body: { text: string; tool?: string }, fromInput = false) => {
    if (disabled || composingInvoice || (fromInput && cannotSubmit)) return;
    // Hazır soruyu daima kredisiz çalıştır. Eki sadece yazılı soruyla gönder.
    if (body.tool && !o.presets.some((p) => p.key === body.tool)) return;
    ask.mutate({ fromInput, body: {
      ...body,
      ...(conversationId ? { conversationId } : {}),
      ...(!body.tool && (canFree || attachment) && !o.ownKey && model !== 'auto' && o.models.some(m => m.key === model) ? { model } : {}),
      ...(!body.tool && (canFree || attachment) && effort !== 'medium' ? { effort } : {}),
      ...(!body.tool && attachment ? { attachment } : {}),
    } });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || cannotSubmit) return;
    send({ text: t, ...(inputTool ? { tool: inputTool } : {}) }, true);
  };
  const onInvoiceFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || disabled || !canInvoice) return;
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
    if (!f || disabled) return;
    // Yeni sunucuda fatura okuma yalnızca açıkça seçilen fatura yolunda başlar.
    if (!limits && canInvoice && isInvoiceFile(f)) {
      setAttachError(null);
      invoiceDraft.reset();
      setInvoiceFile(f);
      return;
    }
    if (!canDoc) {
      setAttachError(translate('Fatura için fotoğraf (JPEG, PNG, WebP), PDF ya da e-Fatura XML dosyası seçin.'));
      return;
    }
    setReadingFile(true);
    try {
      setAttachment(await readAttachment(f));
      setAttachError(null);
    } catch (err) {
      setAttachError(err instanceof AttachmentError ? err.message : translate('Belge okunamadı.'));
    } finally {
      setReadingFile(false);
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
  const selectConversation = (id: string | null) => {
    setModel('auto');
    setEffort('medium');
    setConversationId(id);
    setEditingId(null);
    setText('');
    setAttachment(null);
    setAttachError(null);
    setInvoiceFile(null);
    setOtherAnswer(false);
    setDocumentOpen(false);
    setAttachAnchor(null);
    setInvoiceBranch('');
    setInvoiceKind('PURCHASE');
    invoiceDraft.reset();
    rate.reset();
    setPending([]);
    setView('chat');
    ask.reset();
  };

  return (
    <Stack spacing={1.25} sx={{ height: '100%', minHeight: 0, minWidth: 0 }}>
      <Stack direction="row" alignItems="center" spacing={0.5} useFlexGap flexWrap="wrap">
        <Typography component="h2" variant="h6" sx={{ flex: 1 }}>
          {translate('Asistan')}
        </Typography>
        {!o.ownKey && <Tooltip disableInteractive placement="top" title={translate('Bu ay kalan: {fmtCredits} (aylık {fmtCredits2})', { fmtCredits: fmtCredits(o.balance.balance), fmtCredits2: fmtCredits(o.balance.monthly.granted) })}>
          <span>
            <StatusBadge status={balanceTone(o.balance)} label={fmtCredits(o.balance.balance)} />
          </span>
        </Tooltip>}
        {!supportView && (
          <>
            <Tooltip title={translate('Yeni konuşma')}>
              <span>
                <IconButton aria-label={translate('Yeni konuşma')} disabled={busy} onClick={() => selectConversation(null)}>
                  <AddCommentIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={translate('Geçmiş')}>
              <span>
                <IconButton aria-label={translate('Konuşma geçmişi')} disabled={busy} aria-pressed={view === 'history'} onClick={() => setView(view === 'history' ? 'chat' : 'history')}>
                  <HistoryIcon fontSize="small" />
                </IconButton>
              </span>
            </Tooltip>
          </>
        )}
        {onClose && (
          <IconButton aria-label={translate('Asistanı kapat')} onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        )}
      </Stack>

      {supportView && <Alert severity="info">{translate('Salt okunur görüntüleme')}</Alert>}
      {!o.features.assistant && <Alert severity="info">{translate('Asistan yapay zekâ ayarlarında kapatılmış.')}</Alert>}

      {view === 'history' ? (
        <Box sx={{ minHeight: 0, overflowY: 'auto' }}>
          <History activeId={conversationId} onOpen={selectConversation}
            onDeleted={(id) => id === conversationId && selectConversation(null)} />
        </Box>
      ) : (
        <>
          <Stack spacing={1.5} useFlexGap sx={{ flex: 1, minHeight: compact ? 0 : 280, overflowY: 'auto', overflowX: 'hidden',
            overscrollBehavior: compact ? 'contain' : 'auto', '& > *': { flexShrink: 0 } }}>
            {!!messages.length && (
              <Stack spacing={1.5} aria-live="polite">
                {messages.map((m) => (
                  <MessageBubble
                    key={m.id}
                    disabled={disabled || composingInvoice || !!editing}
                    m={{
                      ...m,
                      rating: m.id in rated ? rated[m.id] : m.rating,
                      suggestions: m.suggestions?.filter((s) => o.presets.some((p) => p.key === s.key)) ?? null,
                    }}
                    onPick={(key, question) => send({ text: question, tool: key })}
                    onRate={!supportView && m.role === 'ASSISTANT' ? (id, rating) => rate.mutate({ id, rating }) : undefined}
                  />
                ))}
              </Stack>
            )}
            {last && !supportView && !conversation.error && (
              <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
                {!invoiceFile && !attachment && !text && !listening && (
                  <Button startIcon={<EditIcon />} disabled={disabled} sx={{ minHeight: 44 }} onClick={() => {
                    setText(last.question.content);
                    setEditingId(last.question.id);
                    inputRef.current?.focus();
                  }}>{translate('Soruyu düzenle')}</Button>
                )}
                <CompareAnswers key={last.answer.id} messages={messages} models={o.models} />
              </Stack>
            )}
            <AssistantActions compact={compact} enabled={o.features.assistant} />
            {!messages.length && (conversationId && conversation.isFetching ? <Loading rows={2} /> : (
              <AssistantStart overview={o} name={firstName} disabled={disabled || composingInvoice}
                onAsk={(p) => send({ text: p.question, tool: p.key })} />
            ))}
            {ask.isPending && <Typography variant="body2" role="status">{translate('Hazırlanıyor…')}</Typography>}

            <ErrorAlert error={ask.error ?? conversation.error ?? rate.error} />
            {attachError && <Alert severity="warning">{attachError}</Alert>}
            {!canFree && o.features.assistant && (
              <Typography variant="caption" color="text.secondary">
                {o.providerAvailable
                  ? translate('Serbest soru yapay zekâ ayarlarında kapalı; hazır sorular çalışır.')
                  : translate('Serbest soru ve belge okuma için bir yapay zekâ sağlayıcısı tanımlı değil; hazır sorular ve onlara benzeyen sorular yanıtlanır.')}
              </Typography>
            )}
            {fileScope && !limits && (o.fileQuestion?.message || !globalThis.crypto?.subtle) && (
              <Typography variant="body2" color="text.secondary">
                {o.fileQuestion?.message || translate('Belge soruları için güvenli bağlantı gerekiyor.')}
              </Typography>
            )}
            {(limits || resume) && !invoiceFile && !attachment && !editing && (
              <Button startIcon={<DocumentIcon />} onClick={() => setDocumentOpen(true)}
                disabled={!allowQuestion} sx={{ minHeight: 44, alignSelf: 'flex-start' }}>
                {resume || !limits ? translate('Sonucu tekrar kontrol et') : questionLabel(limits)}
              </Button>
            )}
            {canInvoice && !invoiceFile && !attachment && (
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Button size="small" startIcon={<ReceiptIcon fontSize="small" />} onClick={() => invoiceRef.current?.click()} disabled={disabled}>
                  {translate('Fatura fotoğrafı ya da PDF\'inden taslak')}
                </Button>
                <Button size="small" component={RouterLink} to="/panel/finans/faturalar/yeni">
                  {translate('Fatura formunda oku')}
                </Button>
              </Stack>
            )}
            {composingInvoice && (
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5 }} data-testid="ai-invoice-draft">
                <Stack spacing={1}>
                  <Typography variant="subtitle2">{translate('Önizleme')}</Typography>
                  <Chip size="small" sx={{ maxWidth: '100%', alignSelf: 'flex-start' }} icon={<ReceiptIcon fontSize="small" />} label={translate('Fatura: {name}', { name: invoiceFile.name })} disabled={busy} onDelete={() => { setInvoiceFile(null); invoiceDraft.reset(); }} />
                  <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                    <ToggleButtonGroup size="small" disabled={busy} exclusive value={invoiceKind} onChange={(_e, v) => v && setInvoiceKind(v)} aria-label={translate('Fatura türü')}>
                      <ToggleButton value="PURCHASE">{translate('Alış')}</ToggleButton>
                      <ToggleButton value="SALES">{translate('Satış')}</ToggleButton>
                    </ToggleButtonGroup>
                    <ErrorAlert error={branches.error} onRetry={() => branches.refetch()} />
                    {branches.isPending && <Loading rows={1} />}
                    {!branches.isPending && !branches.error && !branchList.length && <Alert severity="warning">{translate('Şube yok')}</Alert>}
                    {branchList.length === 1 && <Typography variant="body2">{translate('Şube')} · {branchList[0]!.name}</Typography>}
                    {branchList.length > 1 && (
                      <TextField select size="small" label={translate('Şube')} disabled={busy} value={draftBranch} onChange={(e) => setInvoiceBranch(e.target.value)} sx={{ minWidth: 180 }}>
                        {branchList.map((b) => (
                          <MenuItem key={b.id} value={b.id}>
                            {b.name}
                          </MenuItem>
                        ))}
                      </TextField>
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    {translate('Belge fatura okuyucusuyla okunur (kredi ya da hesabınızın kendi yapay zekâ anahtarı). Taslak kesinleşmez; açıp kontrol edersiniz, geri alınabilir.')}
                  </Typography>
                  {invoiceKind === 'PURCHASE' && <Alert severity="info">{translate('Alış faturasında tedarikçi bulunamazsa yeni cari kart açılabilir.')}</Alert>}
                  <ErrorAlert error={invoiceDraft.error} />
                  <Button variant="contained" onClick={() => invoiceDraft.mutate({ file: invoiceFile, branchId: draftBranch, kind: invoiceKind })}
                    disabled={!draftBranch || disabled || !!branches.error || branches.isFetching}>
                    {invoiceDraft.isPending ? translate('Okunuyor…') : translate('Taslak çıkar')}
                  </Button>
                </Stack>
              </Box>
            )}
            {o.balance.exhausted && !o.ownKey && <Alert severity="warning">{translate('Bu ayın kredisi bitti. Hazır sorular kredi harcamadan çalışmaya devam eder.')}</Alert>}

            {canFree && !composingInvoice && (
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="caption" color="text.secondary">
                  {translate('Yanıt')}
                </Typography>
                <ToggleButtonGroup size="small" exclusive value={effort} onChange={(_e, v: AiEffort | null) => v && setEffort(v)} aria-label={translate('Yanıt ayrıntısı')} sx={{ flexWrap: 'wrap' }}>
                  {(Object.keys(EFFORT_LABEL) as AiEffort[]).map((k) => (
                    <ToggleButton key={k} value={k}>
                      {translate(EFFORT_LABEL[k])}
                    </ToggleButton>
                  ))}
                </ToggleButtonGroup>
              </Stack>
            )}
            {!o.ownKey && o.models.length > 0 && !composingInvoice && (
              <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
                <Typography variant="caption" color="text.secondary">
                  {translate('Model')}
                </Typography>
                <Select size="small" value={o.models.some(m => m.key === model) ? model : 'auto'} onChange={(e) => setModel(e.target.value)} inputProps={{ 'aria-label': translate('Model') }} sx={{ minWidth: 160, maxWidth: '100%' }}>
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
            <div ref={endRef} />
          </Stack>
          {fileScope && keepQuestion && documentOpen && (
            <DocumentQuestion key={JSON.stringify([fileScope, conversationId, limits, model])}
              storageKey={fileScope} model={o.models.some(m => m.key === model) ? model : 'auto'}
              limits={limits} conversationId={conversationId} initialText={text}
              onClose={() => setDocumentOpen(false)}
              onAnswer={(id, resumed) => {
                setDocumentOpen(false);
                // Önceki bir işlemin sonucu, yeni taslağın sohbetini değiştirmesin.
                if (resumed && id !== conversationId && text.trim()) {
                  setOtherAnswer(true);
                  return;
                }
                setOtherAnswer(false);
                setConversationId(id);
                setPending([]);
                if (!resumed) setText('');
                setAttachError(null);
                ask.reset();
              }} />
          )}
          {limits && <Menu anchorEl={attachAnchor} open={!!attachAnchor} onClose={() => setAttachAnchor(null)}>
            <MenuItem disabled={!allowQuestion} onClick={() => { setAttachAnchor(null); setDocumentOpen(true); }}>
              {resume ? translate('Sonucu tekrar kontrol et') : questionLabel(limits)}
            </MenuItem>
            <MenuItem disabled={disabled} onClick={() => { setAttachAnchor(null); fileRef.current?.click(); }}>
              {translate('Metin dosyası ekle')}
            </MenuItem>
            {canInvoice && <MenuItem disabled={disabled} onClick={() => { setAttachAnchor(null); invoiceRef.current?.click(); }}>
              {translate("Fatura fotoğrafı ya da PDF'inden taslak")}
            </MenuItem>}
          </Menu>}
          {otherAnswer && <Alert severity="success" onClose={() => setOtherAnswer(false)}>
            {translate('Belge yanıtı hazır. Taslağınız burada kaldı. Yanıtı konuşma geçmişinden açabilirsiniz.')}
          </Alert>}
          <Box component="form" onSubmit={submit} sx={{ flexShrink: 0 }}>
            {o.features.assistant && !supportView && !composingInvoice && !editing && !duplicateWithoutFile && (!!text.trim() || !!attachment) &&
              (inputTool || canFree || (attachment && canDoc)) && (
              <Typography variant="caption" display="block" sx={{ mb: 1 }} color="text.secondary">
                {inputTool ? translate('Hazır sorular kredi harcamaz.') : usageHint}
              </Typography>
            )}
            {needsFile && !supportView && !conversation.error && (
              <Typography variant="caption" display="block" role="status" sx={{ mb: 1 }}
                color={duplicateWithoutFile ? 'warning.main' : 'text.secondary'}>
                {canReattach ? translate('Bu soruyu tekrar sormak için belgeyi yeniden ekleyin.')
                  : translate('Bu belgeli soru mevcut izinlerle tekrarlanamıyor. Başka bir soru yazabilirsiniz.')}
              </Typography>
            )}
            {editing && text && !composingInvoice && (
              <Stack direction="row" alignItems="center" sx={{ mb: 1, gap: 1 }}>
                <Typography variant="caption" role="status" color="text.secondary" sx={{ flex: 1 }}>
                  {inputTool ? translate('Hazır sorular kredi harcamaz.') : !canFree && !attachment
                    ? translate('Soru ücretsiz eşleştirme için kontrol edilir.')
                    : ownBilling ?? translate('Önceki yanıt korunur. Tekrar göndermek kredi harcayabilir.')}
                </Typography>
                <Button sx={{ minHeight: 44 }} disabled={busy} onClick={() => { setEditingId(null); setText(''); }}>
                  {translate('Vazgeç')}
                </Button>
              </Stack>
            )}
            {attachment && (
              <Chip size="small" sx={{ mb: 1, maxWidth: '100%' }} disabled={busy} label={translate('Belge: {name}', { name: attachment.name })} onDelete={() => setAttachment(null)} />
            )}
            <TextField
              fullWidth
              size="small"
              multiline
              maxRows={4}
              inputRef={inputRef}
              label={translate('Sorunuzu yazın')}
              value={text}
              onChange={(e) => {
                setText(e.target.value.slice(0, 2000));
                if (!e.target.value) setEditingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e);
              }}
              disabled={disabled || composingInvoice}
              slotProps={{
                input: {
                  endAdornment: (
                    <InputAdornment position="end">
                      <Tooltip title={limits ? translate('Belge ekle') : canDoc ? (canInvoice ? translate('Belge ekle (.txt, .csv, .md, .json; fatura fotoğrafı ya da PDF)') : translate('Belge ekle (.txt, .csv, .md, .json)')) : canInvoice ? translate('Fatura fotoğrafı ya da PDF\'inden taslak') : translate('Belge okuma için sağlayıcı gerekir')}>
                        <span>
                          <IconButton aria-label={translate('Belge ekle')} onClick={e => limits ? setAttachAnchor(e.currentTarget) : fileRef.current?.click()} disabled={disabled || composingInvoice || !!editing || (!canDoc && !canInvoice) || !!attachment}>
                            <AttachFileIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                      {Speech && (
                        <Tooltip title={listening ? translate('Dinleniyor…') : translate('Sesle sor')}>
                          <span>
                            <IconButton aria-label={translate('Sesle sor')} aria-pressed={listening} color={listening ? 'error' : 'default'} onClick={listen} disabled={disabled || composingInvoice || listening}>
                              <MicIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                      <IconButton type="submit" aria-label={translate('Gönder')} disabled={!text.trim() || disabled || composingInvoice || cannotSubmit}>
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
              accept={[canDoc && '.txt,.csv,.md,.json,text/plain,text/csv,application/json', !limits && canInvoice && INVOICE_FILE_ACCEPT].filter(Boolean).join(',')}
              onChange={onFile}
              data-testid="ai-file"
            />
            <input ref={invoiceRef} type="file" hidden accept={INVOICE_FILE_ACCEPT} onChange={onInvoiceFile} data-testid="ai-invoice-file" />
          </Box>
        </>
      )}
    </Stack>
  );
}
