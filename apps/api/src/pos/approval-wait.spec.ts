import { panelOrder, waitInfo } from './approval-wait';

const at = (s: number) => new Date(Date.UTC(2026, 11, 21, 12, 0, s));
const row = (id: string, createdSec: number, decision = 'PENDING', windowSec = 300) => ({
  id,
  decision,
  createdAt: at(createdSec),
  smsAt: at(createdSec + windowSec),
  expiresAt: at(createdSec + windowSec * 2),
});

describe('POS onay talebi bekleme süresi', () => {
  it('bekleyen talepte saniye; eşik karar aralığının yarısı', () => {
    expect(waitInfo(row('a', 0), at(149))).toEqual({ waitedSeconds: 149, longWait: false });
    expect(waitInfo(row('a', 0), at(150))).toEqual({ waitedSeconds: 150, longWait: true });
  });

  it('kısa aralıkta eşik en az bir dakika', () => {
    expect(waitInfo(row('a', 0, 'PENDING', 20), at(30))).toEqual({ waitedSeconds: 30, longWait: false });
    expect(waitInfo(row('a', 0, 'PENDING', 20), at(39))).toEqual({ waitedSeconds: 39, longWait: false });
    // Aralık 20 sn ise süre 40. saniyede dolar; dolan talepte bekleme yok.
    expect(waitInfo(row('a', 0, 'PENDING', 20), at(40))).toEqual({ waitedSeconds: null, longWait: false });
  });

  it('karara bağlanmış talepte bekleme yok', () => {
    expect(waitInfo(row('a', 0, 'APPROVED'), at(200))).toEqual({ waitedSeconds: null, longWait: false });
  });

  it('panel sırası: bekleyenler en eskiden, sonra kalanlar en yeniden', () => {
    const rows = [row('yeni-bekleyen', 100), row('karar-eski', 10, 'APPROVED'), row('eski-bekleyen', 50), row('karar-yeni', 90, 'REJECTED'), row('dolmus', 0, 'PENDING', 10)];
    expect(panelOrder(rows, at(120)).map((r) => r.id)).toEqual(['eski-bekleyen', 'yeni-bekleyen', 'karar-yeni', 'karar-eski', 'dolmus']);
  });
});
