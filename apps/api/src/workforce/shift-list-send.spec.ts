import { periodText, personalList, shiftListMail, summaryText, workDays } from './shift-list-send';

describe('vardiya listesini personele gönderme (u-personel)', () => {
  const row = (id: string, name: string, cells: Record<string, { text: string; minutes: number }>) => ({
    membershipId: id,
    personName: name,
    roleName: 'Personel',
    shiftCount: Object.keys(cells).length,
    totalMinutes: Object.values(cells).reduce((s, c) => s + c.minutes, 0),
    cells,
  });
  const list = {
    from: '2027-03-01',
    to: '2027-03-07',
    timeZone: 'Europe/Istanbul',
    days: ['2027-03-01', '2027-03-02', '2027-03-03'],
    title: 'Kafe · Merkez',
    rows: [row('a', 'Ayşe', { '2027-03-01': { text: '09:00–17:00', minutes: 480 } }), row('b', 'Burak', { '2027-03-02': { text: '12:00–20:30', minutes: 510 } })],
    dayTotals: {},
    totals: { people: 2, shiftCount: 2, totalMinutes: 990 },
  };

  it('kişiye yalnız kendi satırı ve kendi toplamları', () => {
    const own = personalList(list, list.rows[1]);
    expect(own.rows.map((r) => r.personName)).toEqual(['Burak']);
    expect(own.totals).toEqual({ people: 1, shiftCount: 1, totalMinutes: 510 });
    expect(own.dayTotals['2027-03-01']).toEqual({ people: 0, minutes: 0 });
    expect(own.dayTotals['2027-03-02']).toEqual({ people: 1, minutes: 510 });
  });

  it('metinler', () => {
    expect(periodText(list)).toBe('01.03.2027 – 07.03.2027');
    expect(periodText({ from: '2027-03-01', to: '2027-03-01' })).toBe('01.03.2027');
    expect(summaryText(list.rows[1])).toBe('1 vardiya, toplam 8,5 sa');
    expect(workDays(list, list.rows[1])).toEqual([{ label: 'Salı 02.03', text: '12:00–20:30' }]);
    const m = shiftListMail({ name: 'Burak', title: 'Kafe · <Merkez>', period: '01.03.2027 – 07.03.2027', summary: '1 vardiya', days: workDays(list, list.rows[1]), note: null });
    expect(m.subject).toBe('Vardiya listeniz: 01.03.2027 – 07.03.2027');
    expect(m.text).toContain('Salı 02.03: 12:00–20:30');
    expect(m.html).toContain('Kafe · &lt;Merkez&gt;');
  });
});
