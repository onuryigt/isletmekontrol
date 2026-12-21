import { Access } from '../access/access';
import { dailyPriorities } from './business-brief';
import { revenueAnswer } from './business-day';
import { matchTool, suggestedQuestions, TOOL_CATALOG } from './catalog';
import { analysisTool, conversationScope, savedScope } from './conversation-scope';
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
    ['Geçen hafta hangi ürün en çok satıldı?', null],
    ['Dünkü ödemeler', null],
    ['Bugün stokta bitmek üzere olan neler var?', 'critical_stock'],
    ['Bugün kim çalışıyor?', 'working_now'],
  ])('%s', (q, key) => expect(matchTool(q as string)).toBe(key));

  it('rol sınırını, dar kapsamı ve iki modülün engellerini birleştirir, özgün yetkileri değiştirmez', () => {
    const scoped = access.withScopeCeiling('AI_USE');
    expect(access.scopeOf('SALES_VIEW')).toBe('ACCOUNT');
    expect(scoped.scopeOf('SALES_VIEW')).toBe('BRANCH');
    expect(scoped.scopeOf('ATTENDANCE_VIEW')).toBe('OWN');
    expect(scoped.coversBranch('SALES_VIEW', { id: 'a', businessId: 'x' })).toBe(true);
    expect(scoped.coversBranch('SALES_VIEW', { id: 'b', businessId: 'x' })).toBe(false);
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
