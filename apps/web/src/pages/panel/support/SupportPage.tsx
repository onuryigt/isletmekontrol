/**
 * Destek talepleri (54. aşama). Liste, yeni talep penceresi ve yazışma.
 * Yeni talebe açıldığı sayfa, ekran boyutu, saat dilimi ve sürüm
 * kendiliğinden eklenir; hesap, rol ve tarayıcıyı sunucu ekler. Destek
 * ekibinin yanıtı bildirim ve e-postayla gelir.
 */
import AddIcon from '@mui/icons-material/Add';
import AttachFileIcon from '@mui/icons-material/AttachFile';
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom';

import type { SupportTicketDetail, SupportTicketList } from '../../../api/phase54';
import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { fmtDateTime } from '../../../lib/format';
import {
  fileSizeText,
  SUPPORT_CATEGORY_OPTIONS,
  SUPPORT_FILE_ACCEPT,
  useSupportLimitMb,
  SUPPORT_KEYS,
  SUPPORT_STATUS_LABEL,
  supportContext,
  durationText,
  timingText,
  useSupportTickets,
} from '../../../lib/phase54';
import { useSession } from '../../../lib/session';
import { supportLink } from '../../../lib/phase54';
import { SupportAccess } from './SupportAccess';
import { t as translate, tx } from '../../../i18n';

export { supportLink };

export const STATUS_COLOR: Record<string, 'warning' | 'success' | 'default'> = { OPEN: 'warning', ANSWERED: 'success', CLOSED: 'default', CANCELLED: 'default' };

const FILTERS = [
  { key: 'active', label: tx('Süren') },
  { key: 'closed', label: tx('Kapanan|durum') },
  { key: 'cancelled', label: tx('İptal edilen') },
  { key: 'all', label: tx('Hepsi') },
];

/** Başlık: "Destek talepleri (2 açık / 12)". Sayaç yoksa (eski sunucu) düz başlık. */
export function supportTitle(counts: { open: number; answered: number; total: number } | undefined) {
  if (!counts) return translate('Destek talepleri');
  const active = counts.open + counts.answered;
  return active ? translate('Destek talepleri ({active} süren / {total})', { active, total: counts.total }) : translate('Destek talepleri ({total})', { total: counts.total });
}

/** Sekme etiketinde sayı: "Süren (2)". */
function filterLabel(key: string, label: string, counts: SupportTicketList['counts']) {
  if (!counts) return translate(label);
  const n = key === 'active' ? counts.open + counts.answered : key === 'closed' ? counts.closed : key === 'cancelled' ? (counts.cancelled ?? 0) : counts.total;
  return `${translate(label)} (${n})`;
}

export function SupportPage() {
  const [params, setParams] = useSearchParams();
  const status = FILTERS.find((f) => f.key === params.get('durum'))?.key ?? 'active';
  const tickets = useSupportTickets(status);
  const counts = tickets.data?.counts;
  const creating = params.get('yeni') === '1';
  const fromPage = params.get('sayfa') ?? '/panel/destek';
  const navigate = useNavigate();

  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  /** Bağlantıdan gelen ön bilgi de silinir: yeniden açılan form boştur. */
  const closeForm = () => {
    const next = new URLSearchParams(params);
    for (const k of ['yeni', 'tur', 'konu', 'aciklama']) next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <Box sx={{ maxWidth: 900 }}>
      <PageHeader
        title={supportTitle(counts)}
        subtitle={translate('Destek ekibine yazın; yanıt geldiğinde bildirim ve e-postayla haber verilir.')}
        action={
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setParam('yeni', '1')}>
            {translate('Yeni destek talebi')}
          </Button>
        }
      />
      <SupportAccess />
      {tickets.data?.avgFirstReplyMinutes != null && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }} data-tour="destek-yanit-suresi">
          {translate('Son 90 günde destek ekibinin ortalama ilk yanıt süresi:')}{' '}{durationText(tickets.data.avgFirstReplyMinutes)}
        </Typography>
      )}
      <Tabs value={status} onChange={(_, v: string) => setParam('durum', v === 'active' ? null : v)} sx={{ mb: 2 }}>
        {FILTERS.map((f) => (
          <Tab key={f.key} value={f.key} label={filterLabel(f.key, f.label, counts)} />
        ))}
      </Tabs>
      <ErrorAlert error={tickets.error} />
      {tickets.isPending ? (
        <Loading />
      ) : (tickets.data?.items.length ?? 0) === 0 ? (
        <EmptyState title={translate('Talep yok')} text={status === 'cancelled' ? translate('İptal ettiğiniz talep yok.') : status === 'closed' ? translate('Kapanmış talebiniz yok.') : translate('Süren destek talebiniz yok. Bir sorun ya da sorunuz varsa yeni talep açın.')} />
      ) : (
        <Card>
          {tickets.data!.seesAll && (
            <Typography variant="body2" color="text.secondary" sx={{ px: 2, pt: 1.5 }}>
              {translate('Hesaptaki bütün talepleri görüyorsunuz.')}
            </Typography>
          )}
          <List aria-label={translate('Destek talepleri')}>
            {tickets.data!.items.map((t) => (
              <ListItemButton key={t.id} component={RouterLink} to={`/panel/destek/${t.id}`}>
                <ListItemText
                  primary={
                    <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                      <Typography component="span" fontWeight={600}>
                        #{t.number} {t.subject}
                      </Typography>
                      <Chip size="small" color={STATUS_COLOR[t.status]} label={translate(SUPPORT_STATUS_LABEL[t.status])} />
                      {t.category === 'URGENT' && <Chip size="small" color="error" variant="outlined" label={translate('Acil')} />}
                      {timingText(t.timing) && (
                        <Chip size="small" variant="outlined" color={t.timing?.overdue ? 'error' : 'default'} label={timingText(t.timing)} />
                      )}
                    </Stack>
                  }
                  secondary={translate('{categoryLabel} · {createdByName} · Son mesaj {fmtDateTime} · {messageCount} mesaj', { categoryLabel: t.categoryLabel, createdByName: t.createdByName, fmtDateTime: fmtDateTime(t.lastMessageAt), messageCount: t.messageCount })}
                />
              </ListItemButton>
            ))}
          </List>
        </Card>
      )}
      {creating && (
        <NewTicketDialog
          fromPage={fromPage}
          prefill={{ category: params.get('tur'), subject: params.get('konu'), body: params.get('aciklama') }}
          onClose={closeForm}
          onCreated={(t) => navigate(`/panel/destek/${t.id}`)}
        />
      )}
    </Box>
  );
}

/**
 * Bağlantıdaki ön bilgi: `tur` (TECHNICAL, TRAINING…), `konu` ve `aciklama`.
 * Yalnız formu doldurur; talebi kişi gönderir.
 */
export interface TicketPrefill { category?: string | null; subject?: string | null; body?: string | null }

export function NewTicketDialog({ fromPage, prefill, onClose, onCreated }: { fromPage: string; prefill?: TicketPrefill; onClose(): void; onCreated(t: SupportTicketDetail): void }) {
  const { api, user } = useSession();
  const maxMb = useSupportLimitMb();
  const qc = useQueryClient();
  const asked = SUPPORT_CATEGORY_OPTIONS.find((o) => o.value === prefill?.category?.toUpperCase())?.value;
  const [category, setCategory] = useState(asked ?? (fromPage === 'partners' ? 'SETUP' : 'TECHNICAL'));
  const [subject, setSubject] = useState(prefill?.subject?.slice(0, 150) ?? (fromPage === 'partners' ? translate('Bayi ve iş ortaklığı başvurusu') : ''));
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [body, setBody] = useState(prefill?.body?.slice(0, 5000) ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const context = supportContext(fromPage);
  const create = useMutation({
    networkMode: 'always',
    mutationFn: () => {
      const form = new FormData();
      form.append('category', category);
      form.append('subject', subject.trim());
      form.append('body', body.trim());
      if (phone.trim()) form.append('phone', phone.trim());
      form.append('context', JSON.stringify(context));
      if (file) form.append('file', file);
      return api.upload<SupportTicketDetail>('/support/tickets', form);
    },
    onSuccess: async (t) => {
      await Promise.all(SUPPORT_KEYS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
      onCreated(t);
    },
  });
  const subjectOk = subject.trim().length >= 3 && subject.trim().length <= 150;
  const bodyOk = body.trim().length >= 5;
  const phoneOk = !phone.trim() || /^\+?[0-9 ()-]{7,20}$/.test(phone.trim());

  function pick(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!f) return;
    if (f.size > maxMb * 1024 ** 2) {
      setFile(null);
      setFileError(translate('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }));
      return;
    }
    setFileError(null);
    setFile(f);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!subjectOk || !bodyOk || !phoneOk) return;
    if (file && file.size > maxMb * 1024 ** 2) {
      setFile(null);
      setFileError(translate('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }));
      return;
    }
    create.mutate();
  }

  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <form onSubmit={submit} noValidate>
        <DialogTitle>{translate('Yeni destek talebi')}</DialogTitle>
        <DialogContent>
          <ErrorAlert error={create.error} />
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              select
              label={translate('Talep türü')}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              helperText={translate(SUPPORT_CATEGORY_OPTIONS.find((o) => o.value === category)?.hint ?? '')}
            >
              {SUPPORT_CATEGORY_OPTIONS.map((o) => (
                <MenuItem key={o.value} value={o.value}>
                  {translate(o.label)}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={translate('Konu')}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              error={touched && !subjectOk}
              helperText={touched && !subjectOk ? translate('Konu 3 ile 150 karakter arasında olmalı.') : undefined}
            />
            <TextField
              label={translate('Telefon (isteğe bağlı)')}
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              error={touched && !phoneOk}
              helperText={touched && !phoneOk ? translate('Telefon numarası geçersiz.') : translate('Gerekirse sizi arayabilmemiz için.')}
            />
            <TextField
              label={translate('Açıklama')}
              multiline
              minRows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              error={touched && !bodyOk}
              helperText={touched && !bodyOk ? translate('Sorunu birkaç kelimeyle anlatın.') : translate('Ne yapmak istediğinizi ve ne olduğunu yazın.')}
            />
            <Stack direction="row" spacing={1} alignItems="center">
              <Button startIcon={<AttachFileIcon />} onClick={() => input.current?.click()}>
                {file ? translate('Dosyayı değiştir') : translate('Dosya ekle')}
              </Button>
              {file && (
                <Chip label={`${file.name} (${fileSizeText(file.size)})`} onDelete={() => setFile(null)} />
              )}
              <input ref={input} type="file" accept={SUPPORT_FILE_ACCEPT} hidden onChange={pick} data-testid="support-file" />
            </Stack>
            {fileError && <Alert severity="error">{fileError}</Alert>}
            <Typography variant="body2" color="text.secondary">
              {translate('Ekran görüntüsü ya da PDF ekleyebilirsiniz (en fazla {mb} MB). Talebe kendiliğinden eklenecekler: açık olan sayfa ({sayfa}), hesap ve rolünüz, tarayıcı ve ekran bilgisi.', { mb: maxMb, sayfa: context.page })}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={create.isPending}>{translate('Vazgeç')}</Button>
          <Button type="submit" variant="contained" disabled={create.isPending}>
            {translate('Talebi gönder')}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
