import { LaborReportService } from '../payroll/labor-report.service';
import { WorkingHoursService } from './working-hours.service';
import { shiftListMail, summaryText, workDays } from './shift-list-send';
import { summaryLine } from './weekly-summary';
import { TaskReportsService } from './task-reports.service';

const LANGS = ['en', 'de', 'fr', 'es', 'ru', 'ar'] as const;

describe('personel: e-posta, bildirim ve dışa aktarım dili', () => {
  const mail = {
    name: 'Ayşe',
    title: 'Kafe · Merkez',
    period: '01.03.2027 – 07.03.2027',
    summary: '1 vardiya, toplam 8 sa',
    days: [{ label: 'Pazartesi 01.03', text: '09:00–17:00' }],
    note: 'İyi çalışmalar',
  };

  it('vardiya listesi e-postası Türkçede eskisiyle aynı', () => {
    const m = shiftListMail(mail, 'tr');
    expect(m.subject).toBe('Vardiya listeniz: 01.03.2027 – 07.03.2027');
    expect(m.text).toBe(
      'Merhaba Ayşe,\n\n' +
        'Kafe · Merkez için 01.03.2027 – 07.03.2027 vardiya listeniz ekte (PDF).\n1 vardiya, toplam 8 sa.\n\n' +
        'Pazartesi 01.03: 09:00–17:00\n\n' +
        'Yöneticinizin notu: İyi çalışmalar\n\n' +
        'Değişiklik olursa uygulamadaki Vardiyam ekranı güncel kalır.',
    );
    expect(m.html).toContain('<p>Kafe · Merkez için <strong>01.03.2027 – 07.03.2027</strong> vardiya listeniz ekte (PDF). 1 vardiya, toplam 8 sa.</p>');
    expect(shiftListMail(mail)).toEqual(m);
  });

  it.each(LANGS)('vardiya listesi e-postası alıcının dilinde (%s)', (lang) => {
    const m = shiftListMail(mail, lang);
    expect(m.subject).not.toContain('Vardiya listeniz');
    expect(m.subject).toContain('01.03.2027 – 07.03.2027');
    expect(m.text).not.toContain('Merhaba');
    expect(m.text).toContain('Ayşe');
    expect(m.text).toContain('İyi çalışmalar');
    expect(m.html).toContain('<strong>01.03.2027 – 07.03.2027</strong>');
  });

  it('özet satırları ve gün adları: Türkçe aynı, diğer dillerde çevrili', () => {
    expect(summaryText({ shiftCount: 2, totalMinutes: 990 })).toBe(summaryText({ shiftCount: 2, totalMinutes: 990 }, 'tr'));
    expect(summaryText({ shiftCount: 2, totalMinutes: 990 }, 'tr')).toMatch(/^2 vardiya, toplam /);
    const days = workDays({ days: ['2027-03-02'] }, { cells: { '2027-03-02': { text: '09:00', minutes: 60 } } } as never);
    expect(days[0].label).toBe('Salı 02.03');
    expect(summaryLine({ workedMinutes: 600, lateCount: 1, tasksCompleted: 3 })).toMatch(/^Geçen hafta .* çalıştınız/);
    for (const lang of LANGS) {
      expect(summaryText({ shiftCount: 2, totalMinutes: 990 }, lang)).not.toContain('vardiya, toplam');
      expect(workDays({ days: ['2027-03-02'] }, { cells: { '2027-03-02': { text: '09:00', minutes: 60 } } } as never, lang)[0].label).not.toContain('Salı');
      expect(summaryLine({ workedMinutes: 600, lateCount: 1, tasksCompleted: 3 }, lang)).not.toContain('Geçen hafta');
    }
  });

  const hours = {
    from: '2027-03-01',
    to: '2027-03-07',
    rows: [
      {
        personName: 'Ayşe',
        roleName: 'Garson',
        branchNames: ['Merkez'],
        shiftCount: 1,
        workedDays: 1,
        missedShifts: 0,
        plannedMinutes: 480,
        presenceMinutes: 480,
        breakMinutes: 30,
        activeMinutes: 450,
        limitedMinutes: 450,
        differenceMinutes: -30,
        days: [],
      },
    ],
  };
  const reportFile = (lang?: (typeof LANGS)[number] | 'tr') =>
    (WorkingHoursService.prototype.reportFile as (...a: unknown[]) => { body: string | Buffer; filename: string }).call({}, hours, 'csv', lang);

  it('çalışma saatleri CSV başlıkları: Türkçe eskisiyle aynı, diğer dillerde çevrili, dosya adı aynı', () => {
    const tr = reportFile('tr');
    expect(reportFile()).toEqual(tr);
    expect(String(tr.body).split(/\r?\n/)[0]).toContain('Kişi');
    expect(String(tr.body)).toContain('Tanımlı vardiya (saat)');
    for (const lang of LANGS) {
      const f = reportFile(lang);
      expect(f.filename).toBe(tr.filename);
      expect(String(f.body)).not.toContain('Tanımlı vardiya (saat)');
      expect(String(f.body)).toContain('Ayşe');
    }
  });

  it('personel maliyeti CSV başlıkları dile göre', () => {
    const r = {
      from: '2027-03-01',
      to: '2027-03-31',
      branches: [{ id: 'b1', name: 'Merkez', businessName: 'Kafe' }],
      periods: [
        {
          key: 'p',
          label: 'Mart 2027',
          from: '2027-03-01',
          to: '2027-03-31',
          branches: [{ id: 'b1', minutes: 600, cost: 10000, plannedMinutes: 600, plannedCost: 10000, net: 50000, ratio: 20 }],
          total: { minutes: 600, cost: 10000, plannedMinutes: 600, plannedCost: 10000, net: 50000, ratio: 20 },
        },
      ],
      people: [],
    };
    const csv = (lang?: string) => (LaborReportService.prototype.csv as (...a: unknown[]) => { csv: string; filename: string }).call({}, r, 'branch', lang);
    const tr = csv('tr');
    expect(csv()).toEqual(tr);
    expect(tr.csv).toContain('Personel maliyeti (TL)');
    expect(tr.csv).toContain('Toplam');
    for (const lang of LANGS) {
      const out = csv(lang);
      expect(out.filename).toBe(tr.filename);
      expect(out.csv).not.toContain('Personel maliyeti (TL)');
      expect(out.csv).toContain('Merkez');
    }
  });

  it('görev raporu CSV başlıkları dile göre', () => {
    const r = { from: '2027-03-01', to: '2027-03-07', branchId: null, people: [{ name: 'Ayşe', assigned: 1, assignedDone: 1, successRate: 100, completed: 1, onTime: 1, late: 0, onTimeRate: 100, reviewed: 0, averageRating: null, photos: 0 }] };
    const exp = (lang?: string) =>
      (TaskReportsService.prototype.generalExport as (...a: unknown[]) => { body: string; filename: string }).call({}, r, { format: 'csv' }, lang);
    const tr = exp('tr');
    expect(exp()).toEqual(tr);
    expect(tr.body).toContain('Atanan görev');
    for (const lang of LANGS) {
      const out = exp(lang);
      expect(out.filename).toBe(tr.filename);
      expect(out.body).not.toContain('Atanan görev');
      expect(out.body).toContain('Ayşe');
    }
  });
});
