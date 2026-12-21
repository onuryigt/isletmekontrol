import { reminderDue, sessionIcs } from './training-sessions';

describe('eğitim oturumu: takvim daveti ve hatırlatma (u-personel)', () => {
  const H = 3_600_000;
  const now = new Date('2027-03-10T08:00:00Z');
  const base = { status: 'PLANNED', reminderSentAt: null, startsAt: new Date(now.getTime() + 20 * H), createdAt: new Date(now.getTime() - 3 * 24 * H) };

  it('hatırlatma: yalnız 24 saat içinde başlayan, planlı ve damgasız oturuma', () => {
    expect(reminderDue(base, now)).toBe(true);
    expect(reminderDue({ ...base, startsAt: new Date(now.getTime() + 25 * H) }, now)).toBe(false);
    expect(reminderDue({ ...base, startsAt: new Date(now.getTime() - H) }, now)).toBe(false);
    expect(reminderDue({ ...base, reminderSentAt: now }, now)).toBe(false);
    expect(reminderDue({ ...base, status: 'CANCELLED' }, now)).toBe(false);
    // 24 saatten kısa süre önce açılan oturum: davet bildirimi yeterli.
    expect(reminderDue({ ...base, createdAt: new Date(now.getTime() - H) }, now)).toBe(false);
  });

  const s = {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'Alerjen, hijyen; ilk yardım',
    description: 'Satır 1\nSatır 2',
    location: 'Salon, üst kat',
    trainerName: 'Şef',
    startsAt: new Date('2027-03-11T07:00:00Z'),
    endsAt: new Date('2027-03-11T08:30:00Z'),
    status: 'PLANNED',
    updatedAt: new Date('2027-03-01T10:00:00Z'),
  };

  it('ics: UTC saatler, kaçış, iki uyarı, CRLF ve 75 sekizli satır sınırı', () => {
    const f = sessionIcs(s, { branchName: 'Merkez', now });
    expect(f.filename).toBe('egitim-alerjen-hijyen-ilk-yardim.ics');
    expect(f.body).toContain('DTSTART:20270311T070000Z\r\n');
    expect(f.body).toContain('DTEND:20270311T083000Z\r\n');
    expect(f.body).toContain('SUMMARY:Eğitim: Alerjen\\, hijyen\\; ilk yardım\r\n');
    expect(f.body).toContain('LOCATION:Salon\\, üst kat\r\n');
    expect(f.body).toContain('METHOD:PUBLISH');
    expect(f.body.match(/BEGIN:VALARM/g)).toHaveLength(2);
    expect(f.body.endsWith('END:VCALENDAR\r\n')).toBe(true);
    for (const line of f.body.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    const long = sessionIcs({ ...s, description: 'ç'.repeat(200) }, { now });
    const unfolded = long.body.replace(/\r\n /g, '');
    expect(unfolded).toContain(`DESCRIPTION:${'ç'.repeat(200)}\\nEğitmen: Şef`);
  });

  it('ics: iptal edilen oturum takvimden düşer', () => {
    const f = sessionIcs({ ...s, status: 'CANCELLED' }, { now });
    expect(f.body).toContain('METHOD:CANCEL');
    expect(f.body).toContain('STATUS:CANCELLED');
    expect(f.body).not.toContain('VALARM');
  });
});
