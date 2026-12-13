/**
 * Demo verisi: görev derinliği (43. aşama).
 *
 * Ana kurulumun sonunda bir kez çağrılır; her şey diğer veriler gibi API
 * üzerinden yazılır, içerik uydurmadır. Ana kurulum "bitti" kaydını bundan
 * sonra yazdığı için ikinci çalıştırmada bu adım da tekrarlanmaz.
 *
 * Ne ekler: madde havuzu, iki kontrol listesi şablonu, her şubeye günde
 * birkaç kez tekrarlanan bir görev ile ayın belirli günlerinde role verilen
 * bir görev, şablondan açılmış bir görev, açıklaması zorunlu tamamlanmış bir
 * görev, puanlanmış görevler ve bir acil görev.
 */

interface DemoSession {
  token: string;
  accountId: string;
}

export interface DemoTaskDepthContext {
  call<T = any>(session: DemoSession, method: string, path: string, body?: unknown): Promise<T>;
  owner: DemoSession;
  /** Her şube ve o şubede çalışan (yönetici olmayan) kişiler. */
  branches: { branchId: string; staff: { membershipId: string; session: DemoSession }[] }[];
  /** Bugün (şubenin yerel günü, YYYY-AA-GG). */
  today: string;
  bump(key: string, n?: number): void;
  log(line: string): void;
}

const POOL: { category: string; photoRequired?: boolean; texts: string[] }[] = [
  { category: 'Açılış', texts: ['Kahve makinesi kalibrasyonu', 'Kasa avansı kontrolü', 'Masa ve sandalye düzeni'] },
  { category: 'Kapanış', texts: ['Kasayı say ve kilitle', 'Işıkları ve klimayı kapat', 'Çöpleri çıkar'] },
  { category: 'Hijyen', photoRequired: true, texts: ['Buzdolabı sıcaklık kaydı', 'Tezgah ve ekipman temizliği', 'Lavabo ve tuvalet kontrolü'] },
];

const REVIEWS: { rating: number; comment?: string }[] = [
  { rating: 5, comment: 'Eksiksiz ve zamanında, teşekkürler.' },
  { rating: 4 },
  { rating: 4, comment: 'Gayet iyi. Fotoğrafı biraz daha yakından çekebilirsiniz.' },
  { rating: 3, comment: 'Tamamlandı ama son zamanı geçti; bir dahaki sefere erken başlayalım.' },
];

const item = (text: string, photoRequired = false) => ({ text, photoRequired });

export async function seedDemoTaskDepth(ctx: DemoTaskDepthContext) {
  const { call, owner, branches, today, bump, log } = ctx;
  if (!branches.length) return;
  log('Görev şablonları, çoklu günlük görevler ve değerlendirmeler…');

  // ---- Madde havuzu ve şablonlar ------------------------------------------
  for (const group of POOL) {
    await call(owner, 'POST', '/task-pool-items', { texts: group.texts, category: group.category, photoRequired: !!group.photoRequired });
    bump('havuz maddesi', group.texts.length);
  }
  const opening = await call(owner, 'POST', '/task-templates', {
    name: 'Açılış kontrolü',
    description: 'Kapılar açılmadan önce tamamlanır.',
    items: [item('Kahve makinesi kalibrasyonu'), item('Kasa avansı kontrolü'), item('Vitrin dolumu', true), item('Masa ve sandalye düzeni')],
  });
  const closing = await call(owner, 'POST', '/task-templates', {
    name: 'Kapanış ve hijyen',
    description: 'Gün sonunda vardiya sorumlusu tamamlar; eksik kalan madde açıklamaya yazılır.',
    items: [item('Buzdolabı sıcaklık kaydı', true), item('Tezgah ve ekipman temizliği'), item('Kasayı say ve kilitle'), item('Işıkları ve klimayı kapat')],
    noteRequired: true,
  });
  bump('görev şablonu', 2);

  for (const [i, b] of branches.entries()) {
    // ---- Günde birkaç kez ve ayın günlerinde tekrarlanan görevler ----------
    await call(owner, 'POST', '/task-recurrences', {
      branchId: b.branchId,
      title: 'Lavabo ve tuvalet kontrolü',
      frequency: 'MULTI_DAILY',
      times: ['10:00', '14:00', '18:00', '22:00'],
      checklist: [item('Sabun ve kağıt havlu tamam'), item('Zemin kuru ve temiz', true)],
      startsOn: today,
    });
    const people = await call<{ membershipId: string; roleId?: string }[]>(owner, 'GET', `/branches/${b.branchId}/staff`);
    const staffIds = new Set(b.staff.map((s) => s.membershipId));
    const roleId = people.find((p) => staffIds.has(p.membershipId) && p.roleId)?.roleId;
    await call(owner, 'POST', '/task-recurrences', {
      branchId: b.branchId,
      title: 'Ay ortası ve ay başı stok sayımı',
      frequency: 'MONTHLY',
      monthDays: [1, 15],
      dueTime: '16:00',
      ...(roleId ? { targetKind: 'ROLE', roles: [{ roleId }] } : {}),
      noteRequired: true,
      startsOn: today,
    });
    bump('tekrarlı görev', 2);

    // ---- Şablondan açılan görev ------------------------------------------
    await call(owner, 'POST', '/tasks', { branchId: b.branchId, title: i % 2 ? 'Kapanış ve hijyen kontrolü' : 'Açılış kontrolü', templateId: (i % 2 ? closing : opening).id });
    bump('görev');

    // ---- Açıklaması zorunlu, tamamlanmış ve puanlanmış görev ---------------
    const worker = b.staff[0];
    if (worker) {
      const task = await call(owner, 'POST', '/tasks', {
        branchId: b.branchId,
        title: 'Haftalık tedarik teslimatını kontrol et',
        assigneeId: worker.membershipId,
        noteRequired: true,
      });
      await call(worker.session, 'POST', `/tasks/${task.id}/complete`, { done: true, note: 'Teslimat tam geldi; iki koli süt son kullanma tarihi yakın, öne aldım.' });
      await call(owner, 'POST', `/tasks/${task.id}/review`, { rating: 5, comment: 'Notunuz çok işe yaradı, teşekkürler.' });
      bump('görev');
      bump('görev tamamlandı');
      bump('görev değerlendirmesi');
    }

    // ---- Tamamlanmış görevlerin bir kısmı puanlanır; kalanı sırada bekler --
    const queue = await call<{ tasks: { id: string }[] }>(owner, 'GET', `/tasks/review-queue?branchId=${b.branchId}`);
    for (const [k, t] of queue.tasks.slice(0, REVIEWS.length).entries()) {
      await call(owner, 'POST', `/tasks/${t.id}/review`, REVIEWS[k]);
      bump('görev değerlendirmesi');
    }
  }

  // ---- Acil görev: hedefteki herkese hemen bildirilir ----------------------
  await call(owner, 'POST', '/tasks/urgent', {
    branchId: branches[0].branchId,
    title: 'Buz makinesi su kaçırıyor',
    description: 'Fişi çekin, zemini kurulayın ve uyarı levhasını koyun.',
    photoRequired: true,
  });
  bump('acil görev');
}
