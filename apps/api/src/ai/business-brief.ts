import type { Access } from '../access/access';
import type { Tx } from '../db/prisma.service';
import { progress } from '../onboarding/steps';
import { readiness } from '../pos/onboarding/readiness.controller';
import { say } from './say';
import type { ToolResult, ToolSource } from './tools';

type Answer = Omit<ToolResult, 'tool'>;
const SETUP_PATH = '/panel/satis-ekrani/kurulum';
const STEP: Record<string, string> = { business: 'isletme', catalog: 'menu', staff: 'ekip', terminals: 'ekip', payments: 'cihazlar' };
const CHECK_LIMIT = 3;

/** Only wizard progress and required trial steps leave this function. In
 * particular, never serialize readiness configuration or the owner's profile. */
export async function setupStatus(tx: Tx, access: Access, now: Date, branches: { id: string; name: string }[]): Promise<Answer> {
  const rows: string[][] = [];
  const sources: ToolSource[] = [];
  const attention: string[] = [];
  if (access.isOwner) {
    const state = await tx.accountOnboarding.findUnique({ where: { accountId: access.accountId }, select: { completed: true, skipped: true } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: access.userId }, select: { emailVerifiedAt: true } });
    const wizard = progress({ completed: state?.completed ?? [], skipped: state?.skipped ?? [], emailVerified: !!user.emailVerifiedAt, dismissed: false });
    for (const step of wizard.steps.filter(s => s.status !== 'DONE')) {
      const action = step.key === 'BUSINESS' ? say('İşletme bilgilerini gözden geçirin') : step.title;
      rows.push([say('Hesap'), step.status === 'SKIPPED' ? say('Atlandı') : say('Bekliyor'), action]);
      if (step.status === 'TODO') attention.push(action);
    }
    sources.push({ label: say('Kurulum rehberi'), path: '/panel?kurulum=1' });
  }
  // Each readiness check inspects devices, products and roles. Bound the work
  // of one chat request and show the exact coverage for larger chains.
  for (const b of branches.slice(0, CHECK_LIMIT)) {
    const result = await readiness(tx, access, b.id, now);
    const missing = result.checks.filter(c => c.required && c.status !== 'configured');
    const next = missing[0];
    if (next) {
      attention.push(b.name + ' · ' + say(next.title));
      rows.push([b.name, missing.map(c => say(c.title)).join(', '), say(next.detail)]);
    } else {
      rows.push([b.name, say('Deneme adımları tamam'), say('Kasa provasını örnek verilerle yapın.')]);
    }
    const step = next ? (STEP[next.key] ?? 'isletme') : 'prova';
    sources.push({ label: b.name + ' · ' + say(next?.title ?? 'Kasa provası'), path: SETUP_PATH + '?sube=' + encodeURIComponent(b.id) + '&adim=' + step });
  }
  if (!sources.length) return { text: say('Kurulumunu yönetebildiğiniz etkin şube yok.'), sources: [], denied: true };
  let text = attention.length ? say('İlk adımınız “{part}”.', { part: attention[0] }) : say('İncelenen adımlarda bekleyen işlem yok.');
  if (branches.length) text += ' ' + say('Kasa kontrolleri deneme satışı içindir. Canlı ödeme ve mali cihazlar ayrıca doğrulanmalı.');
  else text += ' ' + say('Yalnızca hesap adımlarını kontrol ettim. Şube kurulumu için etkin şube ve POS yönetim yetkisi gerekir.');
  if (branches.length > CHECK_LIMIT) {
    text += ' ' + say('{count} şubenin ilk {CHECK_LIMIT} tanesi kontrol edildi. Diğerleri için şube kurulumunu açın.', { count: branches.length, CHECK_LIMIT });
    sources.push({ label: say('Tüm şubelerin kurulumu'), path: SETUP_PATH });
  }
  return {
    text,
    table: rows.length ? { columns: [say('Kapsam'), say('Kurulum durumu'), say('Sonraki adım')], rows } : undefined,
    sources,
  };
}

// Run the same scoped tools as the single-question path. Only aggregates and
// module-level links are copied: no person names, party IDs or ticket details.
const areas = [
  ['working_now', 'Ekip', 'Başlayan vardiyalardaki eksikleri kontrol edin.'],
  ['critical_stock', 'Stok', 'Önce kritik ürünlerin kalan miktarlarını kontrol edin.'],
  ['overdue_invoices', 'Finans', 'Vadesi geçen ödemeleri ve tahsilatları inceleyin.'],
  ['overdue_tasks', 'Görevler', 'Süresi geçen işleri sorumlularıyla gözden geçirin.'],
  ['pending_approvals', 'Onaylar', 'Bekleyen talepleri inceleyin.'],
  ['revenue_today', 'Satış', 'Şube cirolarını karşılaştırın.'],
] as const;
export const PRIORITY_KEYS = areas.map(([key]) => key);

function urgent(r: ToolResult): boolean {
  const d = r.data as { notArrived?: number; count?: number; total?: number; overduePayable?: { count: number }; overdueReceivable?: { count: number } } | undefined;
  return !!(d?.notArrived || d?.count || d?.total || d?.overduePayable?.count || d?.overdueReceivable?.count);
}

/** `run` raporu okuyamazsa null döner: öteki alanlar yine özetlenir, okunamayan alan adıyla söylenir. */
export async function dailyPriorities(run: (key: string) => Promise<ToolResult | null>): Promise<Answer> {
  const items: { key: string; label: string; action: string; text: string; priority: boolean; source: ToolSource }[] = [];
  const unread: string[] = [];
  for (const [key, area, advice] of areas) {
    const label = say(area);
    const action = say(advice);
    const r = await run(key);
    if (!r) {
      unread.push(label);
      continue;
    }
    if (r.denied || !r.sources.length) continue;
    items.push({ key, label, action, text: r.text, priority: urgent(r), source: r.sources[0] });
  }
  const missing = unread.length ? say('Şu an okunamayan alanlar: {unread}. Biraz sonra yeniden sorun.', { unread: unread.join(', ') }) : '';
  if (!items.length && missing) return { text: missing, sources: [], denied: true };
  if (!items.length) return { text: say('Günlük özet için görüntüleyebildiğiniz bir alan yok.'), sources: [], denied: true };
  items.sort((a, b) => Number(b.priority) - Number(a.priority));
  const pending = items.filter(i => i.priority);
  return {
    text: [
      pending.length ? say('{count} alanda takip gereken kayıt var. {action}', { count: pending.length, action: pending[0].action }) :
        say('{part} alanlarda bu kontrollerin işaretlediği acil bir kayıt yok.', { part: missing ? say('Okunabilen') : say('Görüntüleyebildiğiniz') }),
      missing,
    ].filter(Boolean).join(' '),
    table: { columns: [say('Bölüm'), say('Güncel durum'), say('Öneri')], rows: items.map(i => [i.label, i.text, i.priority || i.key === 'revenue_today' ? i.action : '—']) },
    sources: items.map(i => i.source),
    followUps: items.map(i => i.key),
  };
}
