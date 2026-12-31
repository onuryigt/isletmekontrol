import { Access } from '../access/access';
import { dailyPriorities } from './business-brief';
import { revenueAnswer } from './business-day';
import { matchTool, suggestedQuestions, TOOL_CATALOG } from './catalog';
import { analysisTool, answeredScope, conversationScope, savedScope } from './conversation-scope';
import { AiToolsService } from './tools';

const access = new Access({
  userId: 'user', accountId: 'account', membershipId: 'member', roleId: 'role', isOwner: false,
  permissions: [
    { permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'SALES_VIEW', scope: 'ACCOUNT' },
    { permission: 'POS_MANAGE', scope: 'BUSINESS' }, { permission: 'ATTENDANCE_VIEW', scope: 'OWN' },
  ],
  unitBusinessIds: [], unitBranches: [{ branchId: 'a', businessId: 'x' }, { branchId: 'b', businessId: 'x' }],
  branchBlocks: [{ branchId: 'b', blocked: ['AI'] }, { branchId: 'c', blocked: ['SALES'] }],
});

describe('İşletme asistanı', () => {
  it.each([
    ['Bugün neler yapmalıyım?', 'daily_priorities'],
    ['Günlük özet verir misin?', 'daily_priorities'],
    ['Kasam satışa hazır mı?', 'setup_status'],
    ['Kurulumda ne kaldı?', 'setup_status'],
    ['BUGÜNKÜ cirom ne kadar?', 'revenue_today'],
    ['Bugün en çok ne sattık?', 'top_products_today'],
    ['Nakit ve kart tutarları nasıl?', 'payments_today'],
    ['Bugün kaç kuver yaptık?', 'covers_today'],
    ['Geçen hafta hangi ürün en çok satıldı?', 'top_products'],
    ['Dünkü ödemeler', null],
    ['Bugün stokta bitmek üzere olan neler var?', 'critical_stock'],
    ['Bugün kim çalışıyor?', 'working_now'],
    // Tek gün kendi raporundan okunur, bugünün rakamı verilmez.
    ['15 Ocak en çok satan ürünler', 'top_products'],
    ['Pazar günü ciro ne kadardı?', 'revenue_period'],
    ['15 Mart garson satışları', 'staff_sales'],
  ])('%s', (q, key) => expect(matchTool(q as string)).toBe(key));

  it.each([
    '15 Mart ile 20 Mart arası şube cirosu', 'Ocak ortasında en çok satan ürünler',
    'Geçen sene ciro ne kadardı?', 'Pazartesi ciro ne kadardı?', 'Pazar günleri ciro ne kadardı?',
    'Önceki gün ciro ne kadar?', 'Evvelsi gün ciro ne kadardı?', 'Ramazanda ciro ne kadardı?',
    'En çok satan şube hangisi?',
  ])('bugünün rakamını başka dönem ya da konu için vermez: %s', (q) => expect(matchTool(q)).toBeNull());

  it.each([
    ['Dünkü ciro ne kadar?', 'revenue_yesterday'], ['Dünkü fiş sayısı', 'revenue_yesterday'], ['Bugün en çok ne sattık?', 'top_products_today'],
    ['En çok satan ürün hangisi?', 'top_products_today'], ['Bu şubede en çok satan ürün hangisi?', 'top_products_today'], ['Şube cirolarını karşılaştır', 'revenue_today'], ['Bugünkü satış nasıl?', 'revenue_today'],
    ['1234 numaralı fiş', 'find_sale'], ['En çok satış yapan garson kim?', 'staff_sales'],
    ['Mart ayında ciro ne kadar?', 'revenue_period'], ['Ekim şube ciroları', 'revenue_period'], ['Aralıkta ciro ne kadardı?', 'revenue_period'], ['Bu sene ciro ne kadar?', 'revenue_period'], ['Geçen ay ciro ne kadar?', 'revenue_period'],
  ])('dönem denetimi doğru soruyu engellemez: %s', (q, key) => expect(matchTool(q)).toBe(key));

  it('kapsam özeti şubelerin veritabanından geliş sırasına bağlı değildir', () => {
    const member = (ids: string[], blocked: string[]) => new Access({
      userId: 'user', accountId: 'account', membershipId: 'member', roleId: 'role', isOwner: false,
      permissions: [{ permission: 'AI_USE', scope: 'BRANCH' }, { permission: 'SALES_VIEW', scope: 'BUSINESS' }],
      unitBusinessIds: [], unitBranches: ids.map((id) => ({ branchId: id, businessId: 'i-' + id })),
      branchBlocks: blocked.map((branchId) => ({ branchId, blocked: ['SALES' as const] })),
    });
    const scope = conversationScope(member(['a', 'b'], ['c', 'd']));
    expect(conversationScope(member(['b', 'a'], ['d', 'c']))).toBe(scope);
    expect(conversationScope(member(['a'], ['c', 'd']))).not.toBe(scope);
    expect(conversationScope(member(['a', 'b'], ['c']))).not.toBe(scope);
  });

  it('rol sınırını, dar kapsamı ve iki modülün engellerini birleştirir, özgün yetkileri değiştirmez', () => {
    const scoped = access.withScopeCeiling('AI_USE');
    expect(access.scopeOf('SALES_VIEW')).toBe('ACCOUNT');
    expect(scoped.scopeOf('SALES_VIEW')).toBe('BRANCH');
    expect(scoped.scopeOf('ATTENDANCE_VIEW')).toBe('OWN');
    expect(scoped.coversBranch('SALES_VIEW', { id: 'a', businessId: 'x' })).toBe(true);
    expect(scoped.coversBranch('SALES_VIEW', { id: 'b', businessId: 'x' })).toBe(false);
    expect(access.scopeCoversBranch('SALES_VIEW', { id: 'b', businessId: 'x' })).toBe(true);
    expect(scoped.scopeCoversBranch('SALES_VIEW', { id: 'b', businessId: 'x' })).toBe(false);
    expect(scoped.coversBranch('SALES_VIEW', { id: 'outside', businessId: 'x' })).toBe(false);
    expect(scoped.branchWhere('SALES_VIEW')).toMatchObject({ AND: [expect.anything(), { id: { notIn: ['b', 'c'] } }] });
  });

  it('karma özetleri sınırlı MCP gruplarından, kapalı alanları önerilerden çıkarır', () => {
    const fake = {} as never;
    const tools = new AiToolsService(fake, fake, fake, fake, fake, fake, fake, fake, fake);
    const combined = TOOL_CATALOG.filter(t => t.combined);
    expect(combined).toHaveLength(2);
    expect(tools.available(access).filter(t => t.combined)).toEqual(combined);
    expect(tools.available(access, ['OPERATIONS']).filter(t => t.combined)).toEqual([]);
    expect(suggestedQuestions('daily_priorities', tools.presets(access), ['critical_stock', 'working_now', 'revenue_today']))
      .toEqual([{ key: 'revenue_today', question: 'Bugünkü ciro ne kadar?' }]);
  });

  it('üst sıraya yalnızca acil konuyu alır, ad, kimlik ve kayda özel kaynakları özetten çıkarır', async () => {
    const answer = await dailyPriorities(async tool => ['working_now', 'critical_stock'].includes(tool) ?
      { tool, text: 'Özet', sources: [{ label: 'Panel', path: '/panel' }, { label: 'Gizli ad', path: '/panel/kisiler/123' }],
        data: tool === 'critical_stock' ? { count: 1 } : { people: ['Gizli ad'], notArrived: 0 } } :
      { tool, text: 'Gösterilmemeli', sources: [], denied: true });
    expect(answer.followUps).toEqual(['critical_stock', 'working_now']);
    expect(JSON.stringify(answer)).not.toMatch(/Gizli ad|kisiler|Gösterilmemeli/);
  });

  it('kapsam değişince geçmiş yanıtı modele taşımaz, yalnızca toplu raporlar yorumlanabilir', () => {
    const scope = conversationScope(access);
    expect(scope).not.toBe(conversationScope(access.withScopeCeiling('AI_USE')));
    expect(savedScope({ scope })).toBe(scope);
    expect(savedScope({})).toBeUndefined();
    expect(analysisTool('Buna göre ne önerirsin?', 'revenue_today')).toBe('revenue_today');
    expect(analysisTool('Yorumla', 'find_party')).toBeNull();
    expect(analysisTool('Neden?', 'working_now')).toBeNull();
    expect(analysisTool('Hava nasıl?', 'revenue_today')).toBeNull();
  });

  it('yanıtın kapsamı eksik ya da bozuksa tahmin etmez; anlık özet yalnız aynı gün yorumlanır', () => {
    const now = new Date('2026-12-31T21:30:00Z');
    const asOf = '2026-12-31T20:30:00.000Z';
    const answered = { period: { label: 'Geçen ay', from: '2026-11-01', to: '2026-11-30', running: false, previous: { from: '2026-10-01', to: '2026-10-31' } }, units: 'x' };
    const full = { asOf, grounding: 'data', answered };
    expect(answeredScope('sales_by_category', full, now)).toEqual({ at: new Date(asOf), answered });
    for (const data of [null, {}, { asOf, grounding: 'data' }, { ...full, grounding: 'none' }, { ...full, asOf: 'dün' }, { ...full, answered: { ...answered, period: { ...answered.period, from: '2026-12-01' } } }]) {
      expect(answeredScope('sales_by_category', data, now)).toBeNull();
    }
    const daily = { asOf, grounding: 'data', answered: { units: 'x' } };
    expect(answeredScope('payments_today', daily, now)).toEqual({ at: new Date(asOf), answered: { units: 'x' } });
    // Kapsadığı şubeler bilinmeyen günlük yanıt da yorumlanmaz.
    expect(answeredScope('payments_today', { asOf, grounding: 'data' }, now)).toBeNull();
    // Ciro yanıtının dönemi de saklanır; dönemi ya da şubeleri bilinmeyen ciro yanıtı yorumlanmaz.
    for (const tool of ['revenue_today', 'revenue_yesterday', 'revenue_week', 'revenue_period']) {
      expect(answeredScope(tool, full, now)).toEqual({ at: new Date(asOf), answered });
      expect(answeredScope(tool, daily, now)).toBeNull();
      expect(answeredScope(tool, { asOf, grounding: 'data' }, now)).toBeNull();
    }
    // İstanbul'da gün değişti.
    expect(answeredScope('overdue_invoices', daily, now)).toBeNull();
    expect(answeredScope('overdue_invoices', daily, new Date('2026-12-31T20:40:00Z'))).not.toBeNull();
  });

  it('farklı para birimlerini toplamaz ve yalnız iade olan günü atlamaz', () => {
    const a = revenueAnswer([
      { branch: 'A', day: '2026-12-21', currency: 'TRY', net: -500, returns: 500, receipts: 0, last_count: 0, last_week: 0 },
      { branch: 'B', day: '2026-12-21', currency: 'EUR', net: 400, returns: 0, receipts: 1, last_count: 1, last_week: 250 },
    ]);
    expect(a.text).toContain('-5,00 TL');
    expect(a.text).toContain('4,00 EUR');
    expect(a.text).toContain('1,50 EUR daha yüksek');
  });
});
