/** s-rapor: tarihli oran, hakediş özeti, gün maliyeti, abonelik eki ve posta eki (saf işlevler). */
import { costOnDay, groupCostHistory } from '../overview/pano-home';
import { ResendMailSender, PostmarkMailSender, BrevoMailSender } from '../mail/providers';
import { attachmentName } from '../report-delivery/digest';
import { rateOnDay } from './network-reports';
import { settlementSummary } from './sales-depth.service';

describe('tarihli royalty oranı', () => {
  const h = [{ validFrom: '2000-01-01', rateBp: 500 }, { validFrom: '2026-03-01', rateBp: 1000 }];
  it('günü kapsayan son oran', () => {
    expect(rateOnDay(h, '2026-02-28')).toBe(500);
    expect(rateOnDay(h, '2026-03-01')).toBe(1000);
    expect(rateOnDay([{ validFrom: '2026-03-01', rateBp: 300 }], '2026-02-01')).toBeUndefined();
  });
});

describe('hakediş özeti', () => {
  it('dönemin içindeki kayıtları platforma toplar, taşanları sayar', () => {
    const s = settlementSummary(
      [
        { platform: 'Yemeksepeti', from: '2026-03-01', to: '2026-03-07', payout: 1000, commission: 200 },
        { platform: 'yemeksepeti ', from: '2026-03-08', to: '2026-03-14', payout: 500, commission: null },
        { platform: 'Getir', from: '2026-02-20', to: '2026-03-05', payout: 9, commission: 1 },
      ],
      { fromDay: '2026-03-01', toDay: '2026-03-31' },
    );
    expect(s.partial).toBe(1);
    expect([...s.byPlatform.values()]).toEqual([expect.objectContaining({ payout: 1500, count: 2 })]);
  });
});

describe('stok kartının gün maliyeti', () => {
  const rows = [
    { productId: 'k', day: '2026-03-10', unitCost: 2000, previousCost: 1500 },
    { productId: 'k', day: '2026-03-01', unitCost: 1500, previousCost: 1000 },
  ];
  const by = groupCostHistory(rows).get('k');
  it('o güne kadarki son kayıt; öncesinde ilk kaydın önceki maliyeti', () => {
    expect(costOnDay(by, '2026-03-05')).toBe(1500);
    expect(costOnDay(by, '2026-03-12')).toBe(2000);
    expect(costOnDay(by, '2026-02-01')).toBe(1000);
    expect(costOnDay(undefined, '2026-03-05')).toBeUndefined();
  });
});

describe('abonelik eki adı', () => {
  it('Türkçe harfleri sadeleştirir, dönemi ekler', () => {
    expect(attachmentName('Günlük ciro', { from: '2026-03-01', to: '2026-03-01' })).toBe('Gunluk-ciro_2026-03-01.xlsx');
    expect(attachmentName('Şube özeti', { from: '2026-03-01', to: '2026-03-07' })).toBe('Sube-ozeti_2026-03-01_2026-03-07.xlsx');
  });
});

describe('posta eki sağlayıcılara gider (sahte istekle)', () => {
  const from = { email: 'bildirim@ornek.app' };
  const msg = { to: 'a@ornek.app', subject: 'K', text: 'M', attachments: [{ filename: 'ozet.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content: Buffer.from('PK') }] };
  const fake = () => {
    const bodies: any[] = [];
    const impl = (async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    return { bodies, impl };
  };
  it('Resend, Postmark, Brevo', async () => {
    const r = fake();
    await new ResendMailSender({ apiKey: 'x', from }, r.impl).send(msg);
    expect(r.bodies[0].attachments).toEqual([expect.objectContaining({ filename: 'ozet.xlsx', content: Buffer.from('PK').toString('base64') })]);
    const p = fake();
    await new PostmarkMailSender({ serverToken: 'x', stream: 'outbound', from }, p.impl).send(msg);
    expect(p.bodies[0].Attachments).toEqual([expect.objectContaining({ Name: 'ozet.xlsx', Content: 'UEs=' })]);
    const b = fake();
    await new BrevoMailSender({ apiKey: 'x', from }, b.impl).send(msg);
    expect(b.bodies[0].attachment).toEqual([{ name: 'ozet.xlsx', content: 'UEs=' }]);
  });
});
