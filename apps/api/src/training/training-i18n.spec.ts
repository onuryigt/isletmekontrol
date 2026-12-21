import { TRANSLATED_LANGUAGES, type Lang } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';
import type { NotificationsService } from '../notifications/notifications.service';
import { toCsv } from '../reports/csv';
import { dayIn } from '../workforce/dates';
import { t } from '../i18n/dictionary';
import { sessionIcs } from './training-sessions';
import { STATE_LABEL } from './training';
import { TrainingService } from './training.service';

/** Eğitim dışa aktarımı ve bildirimlerinin dili: Türkçe eskisiyle aynı, öbür diller çevrili. */

const report = {
  timeZone: 'Europe/Istanbul',
  generatedAt: new Date('2027-03-10T09:00:00Z'),
  people: [
    {
      name: 'Ayşe Yılmaz',
      roleName: 'Garson',
      branchNames: [],
      courseTitle: 'Hijyen',
      state: 'IN_PROGRESS',
      overdue: true,
      stateLabel: 'Süresi geçti',
      percent: 40,
      bestScore: null,
      dueDay: '2027-03-01',
      completedAt: null,
      certificate: null,
    },
    {
      name: 'Mehmet Kaya',
      roleName: 'Aşçı',
      branchNames: ['Kadıköy'],
      courseTitle: 'Hijyen',
      state: 'COMPLETED',
      overdue: false,
      stateLabel: STATE_LABEL.COMPLETED,
      percent: 100,
      bestScore: 90,
      dueDay: null,
      completedAt: new Date('2027-03-05T10:00:00Z'),
      certificate: { number: 'EGT-1', expiresAt: null },
    },
  ],
};

/** Değişiklikten önceki Türkçe CSV (karşılaştırma için birebir kopya). */
function oldCsv(r: typeof report) {
  type P = (typeof r.people)[number];
  const day = (d: Date | string | null | undefined) => (d ? dayIn(new Date(d), r.timeZone) : '');
  return toCsv<P>(
    [
      { header: 'Kişi', value: (p) => p.name },
      { header: 'Rol', value: (p) => p.roleName },
      { header: 'Şube', value: (p) => p.branchNames.join(', ') || 'Tümü' },
      { header: 'Kurs', value: (p) => p.courseTitle },
      { header: 'Durum', value: (p) => p.stateLabel },
      { header: 'İlerleme (%)', value: (p) => p.percent },
      { header: 'En iyi puan', value: (p) => p.bestScore ?? '' },
      { header: 'Son gün', value: (p) => p.dueDay ?? '' },
      { header: 'Tamamlama', value: (p) => day(p.completedAt) },
      { header: 'Sertifika no', value: (p) => p.certificate?.number ?? '' },
      { header: 'Sertifika bitişi', value: (p) => day(p.certificate?.expiresAt) },
    ],
    r.people,
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const csv = (lang?: Lang) => TrainingService.prototype.reportCsv.call({} as TrainingService, report as any, lang).body;
const firstLine = (s: string) => s.replace(/^\uFEFF/, '').split(/\r?\n/)[0];

const session = {
  id: '00000000-0000-0000-0000-000000000001',
  title: 'Yangın tatbikatı',
  description: null,
  location: 'Merkez',
  trainerName: 'Ali Demir',
  startsAt: new Date('2027-03-12T09:00:00Z'),
  endsAt: new Date('2027-03-12T10:00:00Z'),
  status: 'PLANNED',
  updatedAt: new Date('2027-03-01T00:00:00Z'),
};
const icsLine = (body: string, prefix: string) => body.split(/\r?\n/).find((l) => l.startsWith(prefix)) ?? '';

describe('eğitim dışa aktarımı dili', () => {
  it('Türkçe CSV eskisiyle bayt bayt aynı', () => {
    expect(csv()).toBe(oldCsv(report));
    expect(csv('tr')).toBe(oldCsv(report));
  });

  it('Türkçe takvim daveti eskisiyle aynı', () => {
    const now = new Date('2027-03-02T00:00:00Z');
    const a = sessionIcs(session, { branchName: 'Kadıköy', now });
    const b = sessionIcs(session, { branchName: 'Kadıköy', now, lang: 'tr' });
    expect(b.body).toBe(a.body);
    expect(icsLine(a.body, 'SUMMARY:')).toBe('SUMMARY:Eğitim: Yangın tatbikatı');
    expect(a.body).toContain('Eğitmen: Ali Demir');
  });

  it.each(TRANSLATED_LANGUAGES)('%s: CSV başlıkları ve durum metni çevrili', (lang) => {
    const head = firstLine(csv(lang));
    expect(head).not.toBe(firstLine(oldCsv(report)));
    expect(head.trim()).not.toBe('');
    expect(csv(lang)).toContain(t(lang, 'Süresi geçti'));
    expect(t(lang, 'Süresi geçti')).not.toBe('Süresi geçti');
  });

  it.each(TRANSLATED_LANGUAGES)('%s: takvim davetinin başlığı çevrili', (lang) => {
    const body = sessionIcs(session, { branchName: 'Kadıköy', now: new Date('2027-03-02T00:00:00Z'), lang }).body;
    const summary = icsLine(body, 'SUMMARY:');
    expect(summary).not.toBe('SUMMARY:Eğitim: Yangın tatbikatı');
    expect(summary).toContain('Yangın tatbikatı');
  });
});

describe('eğitim bildirimi dili', () => {
  function fakes(langs: Record<string, string | null>, defaultLanguage = 'tr') {
    const calls: { recipients: (string | null | undefined)[]; title: string; body?: string | null }[] = [];
    const notifications = {
      notify: jest.fn(async (_tx: unknown, _acc: string, n: { recipients: (string | null | undefined)[]; title: string; body?: string | null }) => {
        calls.push(n);
        return n.recipients.length;
      }),
    } as unknown as NotificationsService;
    const tx = {
      account: { findUnique: jest.fn(async () => ({ defaultLanguage, languages: ['tr', 'en', 'de', 'fr', 'es', 'ru', 'ar'] })) },
      membership: { findMany: jest.fn(async () => Object.entries(langs).map(([id, language]) => ({ id, language }))) },
    };
    return { calls, notifications, tx };
  }

  const send = (f: ReturnType<typeof fakes>, recipients: string[]) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    notifyLocalized(f.notifications, f.tx as any, 'acc', {
      kind: 'TRAINING_SESSION',
      title: (l) => t(l, 'Eğitim daveti: {oturum}', { oturum: session.title }),
      body: (l) => t(l, 'Bekleme listesindeydiniz; oturuma katılımınız onaylandı. Gelemeyecekseniz Eğitimlerim ekranından bildirin.'),
      link: '/m/egitim',
      recipients,
    });

  it('Türkçe hesapta tek bildirim ve metin eskisiyle aynı', async () => {
    const f = fakes({ m1: null, m2: 'tr' });
    expect(await send(f, ['m1', 'm2'])).toBe(2);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].title).toBe(`Eğitim daveti: ${session.title}`);
    expect(f.calls[0].body).toBe('Bekleme listesindeydiniz; oturuma katılımınız onaylandı. Gelemeyecekseniz Eğitimlerim ekranından bildirin.');
    expect(f.calls[0].recipients).toEqual(['m1', 'm2']);
  });

  it.each(TRANSLATED_LANGUAGES)('%s: alıcı kendi dilinde alır', async (lang) => {
    const f = fakes({ m1: 'tr', m2: lang });
    await send(f, ['m1', 'm2']);
    expect(f.calls).toHaveLength(2);
    const mine = f.calls.find((c) => c.recipients.includes('m2'))!;
    expect(mine.title).not.toBe(`Eğitim daveti: ${session.title}`);
    expect(mine.title).toContain(session.title);
    expect(mine.body).toBeTruthy();
    expect(mine.body).not.toBe('Bekleme listesindeydiniz; oturuma katılımınız onaylandı. Gelemeyecekseniz Eğitimlerim ekranından bildirin.');
  });
});
