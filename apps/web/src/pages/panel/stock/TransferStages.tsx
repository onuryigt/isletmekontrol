/**
 * Sevkiyat aşamaları: hazırlama ve plan, gönderme, gönderenin teslim farkı
 * kararı, açık işler. Sözleşme: docs/sozlesme/sevkiyat-asamalari-ve-sube-fiyati.md.
 * Sunucu bu alanları bilmiyorsa (`acceptsPreparing` yok) hiçbiri görünmez.
 */
import { Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, Radio, RadioGroup, Stack, Switch, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { ApiError } from '../../../api/client';
import { ErrorAlert } from '../../../components/common';
import { t } from '../../../i18n';
import { dayKey, fmtDateTime, timeOf } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { fmtQty } from '../../../lib/stock';
import { SHORTAGE_ACTION_LABEL, type ShortageAction, STOCK2_INVALIDATE, type TransferDetail, type TransferRow, useTransfers, useTransferTargets } from '../../../lib/stock2';
import { REQUEST_PATH } from '../../../lib/stockRequests';
import { DayField, todayKey, useWarehouseDay } from './common';
import { ShortLifeAlert, shortLifeOf } from './LotPick';

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

export interface PlanDraft {
  /** `datetime-local` alanının yerel değeri. */
  at: string;
  vehicle: string;
  route: string;
}

const localInput = (iso: string) => `${dayKey(new Date(iso))}T${timeOf(iso)}`;

export const planOf = (r?: Pick<TransferRow, 'plannedAt' | 'vehicle' | 'route'>): PlanDraft => ({ at: r?.plannedAt ? localInput(r.plannedAt) : '', vehicle: r?.vehicle ?? '', route: r?.route ?? '' });

/** Kayıttan farklı alanlar; dokunulmayan alan gönderilmez, boşaltılan `null` gider. */
export function planBody(d: PlanDraft, saved?: Pick<TransferRow, 'plannedAt' | 'vehicle' | 'route'>) {
  const old = planOf(saved);
  return {
    ...(d.at !== old.at ? { plannedAt: d.at ? new Date(d.at).toISOString() : null } : {}),
    ...(d.vehicle.trim() !== old.vehicle ? { vehicle: d.vehicle.trim() || null } : {}),
    ...(d.route.trim() !== old.route ? { route: d.route.trim() || null } : {}),
  };
}

export function PlanFields({ value, onChange }: { value: PlanDraft; onChange(v: PlanDraft): void }) {
  const set = (patch: Partial<PlanDraft>) => onChange({ ...value, ...patch });
  return (
    <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' } }} role="group" aria-label={t('Sevkiyat planı')}>
      <TextField size="small" type="datetime-local" label={t('Planlanan teslim')} value={value.at} onChange={(e) => set({ at: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
      <TextField size="small" label={t('Araç|taşıt')} value={value.vehicle} onChange={(e) => set({ vehicle: e.target.value })} slotProps={{ htmlInput: { maxLength: 80 } }} />
      <TextField size="small" label={t('Güzergâh')} value={value.route} onChange={(e) => set({ route: e.target.value })} slotProps={{ htmlInput: { maxLength: 120 } }} />
    </Box>
  );
}

export interface StageDraft {
  prepare: boolean;
  plan: PlanDraft;
  /** Kişi dokunmadıysa boş: hazırlanan sevkiyatta işaretli görünür. */
  sourceDecides: boolean | null;
}
export const emptyStage = (): StageDraft => ({ prepare: false, plan: planOf(), sourceDecides: null });

export const stageBody = (d: StageDraft, otherBranch: boolean) => ({
  ...(d.prepare ? { prepare: true } : {}),
  ...planBody(d.plan),
  // Ekranda ne işaretliyse o gider: sunucunun varsayılanına bırakılmaz.
  ...(otherBranch ? { sourceDecides: d.sourceDecides ?? d.prepare } : {}),
});

/** Yeni transferde ve talepten sevkte: şimdi mi gönderilecek, önce hazırlanacak mı. */
export function StageFields({ value, onChange, otherBranch }: { value: StageDraft; onChange(v: StageDraft): void; otherBranch: boolean }) {
  const [planning, setPlanning] = useState(false);
  return (
    <Stack spacing={1.5}>
      <Box>
        <FormControlLabel control={<Switch checked={value.prepare} onChange={(e) => onChange({ ...value, prepare: e.target.checked })} />} label={t('Önce hazırla, sonra gönder')} />
        <Typography variant="body2" color="text.secondary">
          {value.prepare ? t('Stok şimdi düşmez; sevkiyat listede "Hazırlanıyor" durur ve gönderince düşer.') : t('Kapalıyken ürünler kaydedince kaynak depodan çıkar.')}
        </Typography>
      </Box>
      {value.prepare || planning ? (
        <PlanFields value={value.plan} onChange={(plan) => onChange({ ...value, plan })} />
      ) : (
        <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => setPlanning(true)}>
          {t('Teslim zamanı ve araç ekle')}
        </Button>
      )}
      {otherBranch && (
        <FormControlLabel
          control={<Checkbox checked={value.sourceDecides ?? value.prepare} onChange={(e) => onChange({ ...value, sourceDecides: e.target.checked })} />}
          label={t('Teslimde fark çıkarsa kararı gönderen versin')}
        />
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Liste işaretleri ve açık işler
// ---------------------------------------------------------------------------

export function StageMarks({ row }: { row: TransferRow }) {
  return (
    <>
      {row.late && <Chip size="small" color="error" variant="outlined" label={t('Gecikti')} sx={{ ml: 0.5 }} />}
      {row.differenceDecision === 'PENDING' && <Chip size="small" color="warning" label={t('Karar bekliyor')} sx={{ ml: 0.5 }} />}
    </>
  );
}

/** "Plan: 4 Mar Per 09:00 · 34 ABC 12 · Anadolu yakası"; plan yoksa boş. Plaka ve adlar sağdan sola dilde karışmasın diye ayrık yazılır. */
export function planText(row: Pick<TransferRow, 'plannedAt' | 'vehicle' | 'route'>): string | null {
  const parts = [row.plannedAt ? fmtDateTime(row.plannedAt) : null, row.vehicle, row.route].filter(Boolean);
  return parts.length ? t('Plan: {plan}', { plan: parts.map((p) => `\u2068${p}\u2069`).join(' · ') }) : null;
}

/** Durum süzgecinin açık iş değerleri: tarih sınırı olmadan sorulur. */
export const OPEN_WORK = { PREPARING: { status: 'PREPARING' }, LATE: { late: true }, PENDING: { decision: 'PENDING' } } as const;
export type OpenWork = keyof typeof OPEN_WORK;
export const isOpenWork = (v: string): v is OpenWork => v in OPEN_WORK;

export function OpenWorkChips({ filter, value, onChange }: { filter: { branchId?: string; warehouseId?: string }; value: string; onChange(v: string): void }) {
  const preparing = useTransfers({ ...filter, ...OPEN_WORK.PREPARING });
  const late = useTransfers({ ...filter, ...OPEN_WORK.LATE });
  const pending = useTransfers({ ...filter, ...OPEN_WORK.PENDING });
  const chips = [
    { key: 'PREPARING', n: preparing.data?.total.count, label: (n: number) => t('Hazırlanan {n}', { n }), color: 'info' },
    { key: 'LATE', n: late.data?.total.count, label: (n: number) => t('Geciken {n}', { n }), color: 'error' },
    { key: 'PENDING', n: pending.data?.total.count, label: (n: number) => t('Karar bekleyen {n}', { n }), color: 'warning' },
  ] as const;
  const shown = chips.filter((c) => c.n || value === c.key);
  if (!shown.length) return null;
  return (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Açık sevkiyat işleri')}>
      {shown.map((c) => (
        <Chip key={c.key} color={c.color} variant={value === c.key ? 'filled' : 'outlined'} label={c.label(c.n ?? 0)} onClick={() => onChange(value === c.key ? '' : c.key)} aria-pressed={value === c.key} sx={{ minHeight: 44, borderRadius: 22, px: 0.5 }} />
      ))}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Eksik miktarın akıbeti (teslim penceresi ve gönderenin kararı)
// ---------------------------------------------------------------------------

const ACTION_TEXT: Record<ShortageAction, () => string> = {
  RETURN_TO_SOURCE: () => t('Kaynağa geri al (gönderilmemiş say, kaynak depoya geri girer)'),
  WRITE_OFF: () => t('Yolda kayıp say (kaynağa dönmez, kayıp değerine yazılır)'),
  NEXT_SHIPMENT: () => t('Sonraki sevkiyata bırak (kaynağa döner, sevke hazır talep açılır)'),
};

/** `SOURCE_DECIDES`: teslim alan kararı gönderene bırakır. */
export type ShortagePick = ShortageAction | 'SOURCE_DECIDES' | '';

export function ShortageChoice({ title, value, onChange, stages, canLeave }: { title: string; value: ShortagePick; onChange(v: ShortagePick): void; /** Sunucu sonraki sevkiyatı biliyor mu. */ stages: boolean; canLeave?: boolean }) {
  return (
    <Box>
      <Typography variant="subtitle2" id="eksik-akibet">
        {title}
      </Typography>
      <RadioGroup aria-labelledby="eksik-akibet" value={value} onChange={(e) => onChange(e.target.value as ShortagePick)}>
        {(Object.keys(ACTION_TEXT) as ShortageAction[])
          .filter((k) => stages || k !== 'NEXT_SHIPMENT')
          .map((k) => (
            <FormControlLabel key={k} value={k} control={<Radio />} label={ACTION_TEXT[k]()} />
          ))}
        {canLeave && <FormControlLabel value="SOURCE_DECIDES" control={<Radio />} label={t('Kararı gönderene bırak')} />}
      </RadioGroup>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Ayrıntı
// ---------------------------------------------------------------------------

export function StageSummary({ transfer: x }: { transfer: TransferDetail }) {
  if (x.plannedAt === undefined) return null;
  const plan = planText(x);
  return (
    <Stack spacing={1}>
      {x.status === 'PREPARING' && <Alert severity="info">{t('{kisi} hazırlıyor. Stok, sevkiyat gönderilince düşer.', { kisi: x.preparedByName ?? '' })}</Alert>}
      {plan && (
        <Typography variant="body2">
          {plan}
          {x.deliveredLate ? ` · ${t('Planlanandan geç teslim edildi')}` : ''}
        </Typography>
      )}
      {x.late && <Alert severity="error">{t('Planlanan teslim zamanı geçti, mal henüz teslim alınmadı.')}</Alert>}
      {x.differenceDecision === 'PENDING' && (
        <Alert severity="warning">
          {t('Teslim farkı gönderenin kararını bekliyor. Karara kadar eksik miktar iki depoda da görünmez.')}
          {x.shortageProposal && ` ${t('Teslim alanın önerisi: {oneri}', { oneri: t(SHORTAGE_ACTION_LABEL[x.shortageProposal]) })}`}
        </Alert>
      )}
      {x.differenceDecision === 'DECIDED' && x.differenceDecidedAt && (
        <Typography variant="body2">
          {t('{kisi} {zaman} farkı karara bağladı.', { kisi: x.differenceDecidedByName ?? '', zaman: fmtDateTime(x.differenceDecidedAt) })}
          {x.differenceDecisionNote ? ` ${x.differenceDecisionNote}` : ''}
        </Typography>
      )}
      {x.nextShipment && (
        <Typography variant="body2">
          {t('Eksik sonraki sevkiyata bırakıldı:')}{' '}
          <Link component={RouterLink} to={`${REQUEST_PATH}?ara=${encodeURIComponent(x.nextShipment.documentNo)}`}>
            {x.nextShipment.documentNo}
          </Link>
        </Typography>
      )}
    </Stack>
  );
}

function PlanDialog({ transfer, onClose }: { transfer: TransferDetail; onClose(): void }) {
  const [plan, setPlan] = useState(() => planOf(transfer));
  const save = useAccountMutation((api, body: object) => api.patch<TransferDetail>(`/stock/transfers/${transfer.id}/plan`, body), STOCK2_INVALIDATE);
  const body = planBody(plan, transfer);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Sevkiyat planı')}</DialogTitle>
      <DialogContent inert={save.isPending}>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <PlanFields value={plan} onChange={setPlan} />
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || !Object.keys(body).length} onClick={() => save.mutate(body, { onSuccess: onClose })}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DispatchDialog({ transfer, onClose }: { transfer: TransferDetail; onClose(): void }) {
  const qc = useQueryClient();
  const targets = useTransferTargets(transfer.sourceWarehouseId);
  const target = targets.data?.items.find((x) => x.id === transfer.targetWarehouseId);
  const sameBranch = transfer.sourceBranchId === transfer.targetBranchId;
  const ownDay = useWarehouseDay(transfer.sourceWarehouseId);
  // Gün seçilmediyse deponun şubesinde süren iş günüdür.
  const [pickedDay, setDay] = useState<string | null>(null);
  const day = pickedDay ?? ownDay;
  const [receive, setReceive] = useState<boolean | null>(null);
  const [invoiced, setInvoiced] = useState(false);
  const [forced, setForced] = useState(false);
  const send = useAccountMutation((api, body: object) => api.post<TransferDetail>(`/stock/transfers/${transfer.id}/dispatch`, body), STOCK2_INVALIDATE);
  const run = (force: boolean, confirmShortLife = false) => {
    setForced(force);
    send.mutate(
      { transferDate: day, confirmShortLife, ...(receive !== null ? { receiveNow: receive } : {}), ...(invoiced ? { invoiced: true } : {}), ...(force ? { force: true } : {}) },
      {
        onSuccess: onClose,
        onError: (e) => {
          // Bu arada başkası göndermiş ya da iptal etmiş olabilir: ayrıntı yeniden okunur.
          if (e instanceof ApiError && e.code === 'TRANSFER_NOT_PREPARING') for (const k of STOCK2_INVALIDATE) void qc.invalidateQueries({ queryKey: [k] });
        },
      },
    );
  };
  const shortLife = shortLifeOf(send.error);
  const short = send.error instanceof ApiError && send.error.code === 'INSUFFICIENT_STOCK' ? send.error.message : null;
  const busy = send.isPending || !day;
  return (
    <Dialog open onClose={send.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Sevkiyatı gönder: {belge}', { belge: transfer.documentNo })}</DialogTitle>
      <DialogContent inert={send.isPending}>
        <Stack spacing={1.5} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t('Gönderince {n} ürün kaynak depodan düşer. Fiyatlar hazırlanırken yazıldığı gibi kalır.', { n: transfer.lines.length })}
          </Typography>
          <DayField label={t('Transfer günü')} value={day} onChange={setDay} max={todayKey()} required fullWidth />
          {target?.canReceive && (
            <FormControlLabel control={<Checkbox checked={receive ?? sameBranch} onChange={(e) => setReceive(e.target.checked)} />} label={sameBranch ? t('Hedef depoya hemen gir') : t('Hedef şube teslim almış say (beklemeden girer)')} />
          )}
          {!sameBranch && targets.data?.financeActive && (
            <FormControlLabel control={<Checkbox checked={invoiced} onChange={(e) => setInvoiced(e.target.checked)} />} label={t('İrsaliye ve faturaları da oluştur (kaynakta satış faturası ve irsaliye, hedefte alış faturası)')} />
          )}
          {shortLife ? (
            <ShortLifeAlert warnings={shortLife} disabled={busy} onConfirm={() => run(forced, true)} />
          ) : short ? (
            <Alert
              severity="warning"
              action={
                <Button color="inherit" size="small" disabled={busy} onClick={() => run(true)}>
                  {t('Yine de gönder')}
                </Button>
              }
            >
              {short} {t('Kaynak depoda kayıtlı stok yetersiz görünüyor. Ürün gerçekten gönderildiyse yine de kaydedebilirsiniz; bakiye eksiye düşer ve sayımla düzeltilir.')}
            </Alert>
          ) : (
            <ErrorAlert error={send.error ?? targets.error} />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={send.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={() => run(false)} disabled={busy || !!short || !!shortLife}>
          {t('Gönder')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DecisionDialog({ transfer, onClose }: { transfer: TransferDetail; onClose(): void }) {
  const missing = transfer.lines.filter((l) => l.receivedQuantity != null && l.receivedQuantity < l.quantity);
  const [action, setAction] = useState<ShortagePick>(transfer.shortageProposal ?? '');
  const [note, setNote] = useState('');
  const save = useAccountMutation((api, body: object) => api.post<TransferDetail>(`/stock/transfers/${transfer.id}/difference-decision`, body), STOCK2_INVALIDATE);
  return (
    <Dialog open onClose={save.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('Teslim farkını karara bağla')}</DialogTitle>
      <DialogContent inert={save.isPending}>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {missing.length > 0 ? (
            <>
              <Box component="ul" sx={{ m: 0, paddingInlineStart: 2.5 }} aria-label={t('Eksik ürünler')}>
                {missing.map((l) => (
                  <Typography component="li" variant="body2" key={l.id}>
                    {t('{urun}: {miktar} eksik', { urun: l.productName, miktar: `${fmtQty(l.quantity - l.receivedQuantity!)} ${l.unit}` })}
                  </Typography>
                ))}
              </Box>
              <ShortageChoice title={t('Eksik miktar ne olsun?')} value={action} onChange={setAction} stages />
              {transfer.shortageProposal && (
                <Typography variant="body2" color="text.secondary">
                  {t('Teslim alanın önerisi seçili geldi; değiştirebilirsiniz.')}
                </Typography>
              )}
            </>
          ) : (
            <Typography variant="body2">{t('Eksik yok; yalnız hasarlı ya da fazla gelen var. Onaylayınca fark görülmüş ve kapanmış sayılır.')}</Typography>
          )}
          <TextField size="small" label={t('Karar notu')} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline slotProps={{ htmlInput: { maxLength: 500 } }} />
          <Typography variant="body2" color="text.secondary">
            {t('Karar bir kez verilir; geri almak için transfer iptal edilir.')}
          </Typography>
          <ErrorAlert error={save.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>
          {t('Vazgeç')}
        </Button>
        <Button
          variant="contained"
          disabled={save.isPending || (missing.length > 0 && !action)}
          onClick={() => save.mutate({ ...(missing.length ? { shortageAction: action } : {}), ...(note.trim() ? { note: note.trim() } : {}) }, { onSuccess: onClose })}
        >
          {t('Kararı kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Ayrıntı penceresinin düğmeleri; hepsi sunucunun `can` yanıtıyla görünür. */
export function StageActions({ transfer }: { transfer: TransferDetail }) {
  const [open, setOpen] = useState<'plan' | 'dispatch' | 'decide' | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      {transfer.can.plan && <Button onClick={() => setOpen('plan')}>{t('Planı değiştir|sevkiyat')}</Button>}
      {transfer.can.dispatch && (
        <Button variant="contained" onClick={() => setOpen('dispatch')}>
          {t('Gönder')}
        </Button>
      )}
      {transfer.can.decideDifference && (
        <Button variant="contained" onClick={() => setOpen('decide')}>
          {t('Farkı karara bağla')}
        </Button>
      )}
      {open === 'plan' && <PlanDialog transfer={transfer} onClose={close} />}
      {open === 'dispatch' && <DispatchDialog transfer={transfer} onClose={close} />}
      {open === 'decide' && <DecisionDialog transfer={transfer} onClose={close} />}
    </>
  );
}
