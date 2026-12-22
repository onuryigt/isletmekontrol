/**
 * E-postası olmayan kasa personeli (#203): kişi listesi, arama, sıralama,
 * dışa aktarma, kişi kartı ve Hesap sekmesi. Yanıtlar gerçek sunucudan.
 */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Member, PersonCard } from '../../api/types';
import { ALL_LANGUAGES, setLanguage, t } from '../../i18n';
import { ACCOUNT_ID, accountSummary, ownerAccess, reply, user } from '../../test/fakeApi';
import { answer, expectNoRawEmpty, peopleRoutes, posAccess, refusal, TILL_ID, TILL_NAME, tillCard, tillMembers } from '../../test/kasaPersoneli';
import { signedIn } from '../../test/personnelFixtures';
import { renderApp } from '../../test/render';
import { PLATFORM_SESSION_KEY } from '../platform/platformApi';
import { matchesSearch, PEOPLE_SORT_LABEL, sortMembers, type PeopleSort } from './PeoplePage';

const list = () => screen.findByRole('list', { name: 'Ekip' });
const row = async (name: string) => within(await list()).findByRole('button', { name: `${name} kartını aç` });
const names = async () => within(await list()).getAllByRole('button', { name: /kartını aç/ }).map((b) => b.getAttribute('aria-label')!.replace(' kartını aç', ''));
const open = (path = '/panel/kisiler', over = {}) => renderApp(path, { ...signedIn, routes: peopleRoutes(posAccess(), over) });
const accountTab = `/panel/kisiler/${TILL_ID}?sekme=hesap`;
/** Eski sunucunun satırı: giriş türü alanı yok. */
const old = (m: Member): Member => {
  const { loginType: _type, ...rest } = m;
  return rest;
};

afterEach(() => vi.restoreAllMocks());

describe('kasa personeli: kişi listesi', () => {
  it('e-posta yerine "Kasa personeli" yazar; panel üyesinin e-postası durur', async () => {
    open();
    expect(await row(TILL_NAME)).toHaveTextContent('Kasa personeli');
    expect(await row(TILL_NAME)).not.toHaveTextContent('@');
    const panel = await row('Panelci Can');
    expect(panel).toHaveTextContent(/@ornek\.test/);
    expect(panel).not.toHaveTextContent('Kasa personeli');
    expectNoRawEmpty();
  });

  it('giriş türünü söylemeyen eski sunucuda herkes panel üyesi kalır; boş e-posta çizgiyle gösterilir', async () => {
    const people = tillMembers().map(old);
    people.find((m) => m.user.fullName === 'Can Elle')!.user.email = null as unknown as string;
    open('/panel/kisiler', { 'GET /members': people });
    expect(await row('Panelci Can')).toHaveTextContent(/@ornek\.test/);
    for (const name of [TILL_NAME, 'Can Elle']) expect(await row(name)).toHaveTextContent('—');
    expect(within(await list()).queryByText('Kasa personeli')).not.toBeInTheDocument();
    expectNoRawEmpty();
  });

  it('ad, "kasa personeli" ve başkasının e-postasıyla arama yapılır; boş e-posta aramayı bozmaz', async () => {
    const ui = userEvent.setup();
    open();
    await row(TILL_NAME);
    const search = screen.getByLabelText('Ara');
    const find = async (text: string) => {
      await ui.clear(search);
      await ui.type(search, text);
      return names();
    };
    expect(await find('ali dem')).toEqual([TILL_NAME]);
    expect((await find('KASA pers')).sort()).toEqual([TILL_NAME, 'Can Elle']);
    expect((await find('@ornek')).sort()).toEqual(['Mine Müdür', 'Panelci Can', 'Selin Aydın']);
    // Telefonu olmayan kişi rakam aramasında ne eşleşir ne de listeyi düşürür.
    expect(await find('0555')).toEqual(['Selin Aydın']);
    await ui.clear(search);
    await ui.type(search, 'null');
    expect(await screen.findByText('Bu süzgece uyan kişi yok')).toBeInTheDocument();
  });

  it('arama kuralı: null, boş ve tanımsız e-posta ile eski kayıt', () => {
    const person = (over: object) => ({ user: { id: 'u', fullName: 'Işıl Çağlar', email: '', phone: null }, ...over }) as Pick<Member, 'user' | 'loginType'>;
    for (const email of ['', null, undefined]) {
      const m = person({ loginType: 'TILL', user: { id: 'u', fullName: 'Işıl Çağlar', email, phone: null } });
      expect(matchesSearch(m, 'caglar')).toBe(true);
      expect(matchesSearch(m, 'kasa')).toBe(true);
      expect(matchesSearch(m, 'undefined')).toBe(false);
      expect(matchesSearch(m, '@')).toBe(false);
    }
    expect(matchesSearch(person({}), 'kasa personeli')).toBe(false);
    expect(matchesSearch(person({ loginType: 'PANEL' }), 'kasa personeli')).toBe(false);
  });

  it('bütün sıralamalar kişiyi kaybetmeden çalışır', async () => {
    const ui = userEvent.setup();
    const all = tillMembers();
    for (const key of Object.keys(PEOPLE_SORT_LABEL) as PeopleSort[]) expect(sortMembers(all, key)).toHaveLength(all.length);
    open();
    await row(TILL_NAME);
    await ui.click(screen.getByLabelText('Sırala'));
    await ui.click(await screen.findByRole('option', { name: 'Ad (A–Z)' }));
    await waitFor(async () => expect(await names()).toEqual([TILL_NAME, 'Can Elle', 'Mine Müdür', 'Panelci Can', 'Selin Aydın']));
    await ui.click(screen.getByLabelText('Sırala'));
    await ui.click(await screen.findByRole('option', { name: 'Ad (Z–A)' }));
    await waitFor(async () => expect((await names())[0]).toBe('Selin Aydın'));
  });

  it('dışa aktarmada e-posta sütunu boş kalır, sütunlar kaymaz', async () => {
    const ui = userEvent.setup();
    let file: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (b: Blob) => ((file = b), 'blob:x'), revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const people = tillMembers();
    people.find((m) => m.user.fullName === 'Can Elle')!.user.email = null as unknown as string;
    open('/panel/kisiler', { 'GET /members': people });
    await row(TILL_NAME);
    await ui.click(screen.getByRole('button', { name: /CSV|Dışa aktar|indir/i }));
    expect(file).toBeDefined();
    const text = await new Promise<string>((done) => {
      const r = new FileReader();
      r.onload = () => done(String(r.result));
      r.readAsText(file!);
    });
    const rows = text.replace(/^\ufeff/, '').split('\r\n').map((l) => l.split(';').map((c) => c.replace(/^"|"$/g, '')));
    expect(rows[0].slice(0, 4)).toEqual(['Ad soyad', 'E-posta', 'Telefon', 'Rol']);
    for (const name of [TILL_NAME, 'Can Elle']) {
      const line = rows.find((r) => r[0] === name)!;
      expect(line).toHaveLength(rows[0].length);
      expect(line.slice(1, 4)).toEqual(['', '', 'Personel']);
    }
    expect(text).not.toMatch(/null|undefined/);
  });

  it('ayrılanlar arşivinde de e-posta yerine "Kasa personeli" görünür', async () => {
    const people = tillMembers();
    Object.assign(people.find((m) => m.id === TILL_ID)!, { status: 'DISABLED', leftOn: '2026-12-20', leaveReason: 'RESIGNED' });
    open('/panel/kisiler?sekme=ayrilanlar', { 'GET /members': people });
    const table = await screen.findByRole('table', { name: 'Ayrılanlar' });
    expect(within(table).getByRole('link', { name: TILL_NAME })).toBeInTheDocument();
    expect(within(table).getByText('Kasa personeli')).toBeInTheDocument();
    expectNoRawEmpty(table);
  });

  it('kaydı olan kişiyi silmeyi sunucu reddederse neden pencerede okunur, kişi listede kalır', async () => {
    const ui = userEvent.setup();
    const { api } = open('/panel/kisiler', { [`DELETE /members/${TILL_ID}`]: refusal('hasHistory') });
    await row(TILL_NAME);
    await ui.click(screen.getByRole('button', { name: `${TILL_NAME} çıkar` }));
    const dialog = await screen.findByRole('dialog');
    await ui.click(within(dialog).getByRole('button', { name: 'Çıkar' }));
    expect(await within(dialog).findByText(/Silmek yerine işten ayrılışını kaydedin/)).toBeInTheDocument();
    expect(api.find('DELETE', `/members/${TILL_ID}`)).toHaveLength(1);
    await ui.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    expect(await row(TILL_NAME)).toBeInTheDocument();
  });

  it('klavyeyle satıra gidilir ve Enter kartı açar', async () => {
    const ui = userEvent.setup();
    open();
    const button = await row(TILL_NAME);
    for (let i = 0; i < 80 && document.activeElement !== button; i += 1) await ui.tab();
    expect(button).toHaveFocus();
    await ui.keyboard('{Enter}');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(`/panel/kisiler/${TILL_ID}`));
    expect(await screen.findByRole('heading', { name: TILL_NAME, level: 1 })).toBeInTheDocument();
  });
});

describe('kasa personeli: kişi kartı', () => {
  it('künyede e-posta yerine "Kasa personeli" yazar; genel görünüm boş değer göstermez', async () => {
    open(`/panel/kisiler/${TILL_ID}`);
    const title = await screen.findByRole('heading', { name: TILL_NAME, level: 1 });
    expect(title.closest('.MuiBox-root')).toHaveTextContent(/Kasa personeli · İşe giriş 5 Oca 2026/);
    expect(await screen.findByRole('tabpanel', { name: 'Genel görünüm' })).toBeInTheDocument();
    expectNoRawEmpty();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  it('Hesap sekmesi giriş biçimini söyler; sahiplik devri, e-posta ve parola işlemi sunmaz', async () => {
    // Sunucu yanlışlıkla izin verse bile sahiplik önerilmez.
    const card = tillCard();
    card.can.transferOwnership = true;
    open(accountTab, { [`GET /personnel/people/${TILL_ID}`]: card });
    const panel = await screen.findByRole('tabpanel', { name: 'Hesap' });
    expect(await within(panel).findByText('Yalnızca kasada PIN ile')).toBeInTheDocument();
    expect(within(panel).queryByText('E-posta')).not.toBeInTheDocument();
    expect(await within(panel).findByText('PIN var')).toBeInTheDocument();
    expect(within(panel).queryByText('Hesap sahipliği')).not.toBeInTheDocument();
    const actions = [...within(panel).queryAllByRole('button'), ...within(panel).queryAllByRole('link')].map((b) => b.textContent ?? '');
    expect(actions.length).toBeGreaterThan(3);
    for (const a of actions) expect(a).not.toMatch(/sahipliği|parola|e-posta|davet|doğrula|PIN'im sayfası/i);
    expectNoRawEmpty();
  });

  it('panel üyesinde e-posta ve sahiplik devri eskisi gibi; eski sunucunun kartı da panel üyesi sayılır', async () => {
    const card = tillCard();
    delete (card.person as Partial<PersonCard['person']>).loginType;
    card.person.user.email = 'ali@ornek.test';
    card.can.transferOwnership = true;
    open(accountTab, { [`GET /personnel/people/${TILL_ID}`]: card });
    const panel = await screen.findByRole('tabpanel', { name: 'Hesap' });
    expect(await within(panel).findByText('ali@ornek.test')).toBeInTheDocument();
    expect(within(panel).getByRole('button', { name: `Sahipliği ${TILL_NAME} adlı kişiye devret` })).toBeInTheDocument();
    expect(within(panel).queryByText('Yalnızca kasada PIN ile')).not.toBeInTheDocument();
  });

  it('kullanılan PIN verilemez: neden okunur, PIN ekrana yazılmaz, ikinci PIN gönderilir', async () => {
    const ui = userEvent.setup();
    let n = 0;
    const { api } = open(accountTab, { [`PUT /pos/staff/${TILL_ID}/pin`]: () => (n++ ? { ok: true, pin: null } : refusal('pinTakenOnRenew')) });
    await ui.click(await screen.findByRole('button', { name: "PIN'i yenile" }));
    const dialog = await screen.findByRole('dialog');
    const write = async (pin: string) => {
      for (const input of dialog.querySelectorAll('input')) {
        await ui.clear(input);
        await ui.type(input, pin);
        expect(input).toHaveAttribute('type', 'password');
      }
      await ui.click(within(dialog).getByRole('button', { name: /Kaydet|PIN/ }));
    };
    await write('5829');
    expect(await within(dialog).findByText(/Bu PIN kullanılamıyor/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('5829');
    await write('7402');
    expect(await screen.findByText(`${TILL_NAME} için PIN kaydedildi.`)).toBeInTheDocument();
    expect(api.find('PUT', `/pos/staff/${TILL_ID}/pin`).map((c) => c.body)).toEqual([{ pin: '5829' }, { pin: '7402' }]);
  });
});

describe('kasa personeli: altı dil', () => {
  const parts = import.meta.glob<{ default: Record<string, string> }>('../../i18n/locales/*/kasa-personeli.ts', { eager: true });
  const texts = ['Kasa personeli', 'Yalnızca kasada PIN ile'];

  it('sözlükler aynı anahtarları taşır, boş ya da çevrilmemiş karşılık yok', () => {
    const dicts = Object.values(parts).map((p) => p.default);
    expect(dicts).toHaveLength(6);
    const keys = Object.keys(dicts[0]).sort();
    for (const d of dicts) {
      expect(Object.keys(d).sort()).toEqual(keys);
      for (const k of texts) expect(d[k]?.trim()).toBeTruthy();
      expect(d['Kasa personeli']).not.toBe('Kasa personeli');
    }
  });

  it.each(ALL_LANGUAGES.filter((l) => l !== 'tr'))('%s: liste, arama ve Hesap sekmesi çevrilir', async (lang) => {
    await setLanguage(lang);
    const ui = userEvent.setup();
    const access = posAccess({ language: lang });
    const show = (path: string) => renderApp(path, { ...signedIn, routes: peopleRoutes(access) });
    const { unmount } = show('/panel/kisiler');
    const label = t('Kasa personeli');
    expect(label).not.toBe('Kasa personeli');
    expect((await screen.findAllByText(label)).length).toBe(2);
    await ui.type(screen.getByLabelText(t('Ara')), label);
    const found = within(screen.getByRole('list', { name: t('Ekip') }));
    expect(found.getAllByText(label)).toHaveLength(2);
    expect(found.queryByText('Panelci Can')).not.toBeInTheDocument();
    unmount();
    show(accountTab);
    expect(await screen.findByText(t('Yalnızca kasada PIN ile'))).toBeInTheDocument();
    expect(t('Yalnızca kasada PIN ile')).not.toBe('Yalnızca kasada PIN ile');
    expect(document.documentElement.dir || 'ltr').toBe(lang === 'ar' ? 'rtl' : 'ltr');
    expectNoRawEmpty();
  });
});

describe('kasa personeli: aynı kişinin göründüğü öteki ekranlar', () => {
  it('toplu davet taslağı boş e-postalı kişiler varken çalışır, geçerli adresi "zaten üye" saymaz', async () => {
    const { draftProblem } = await import('./teamDraft');
    const taken = new Set(tillMembers().map((m) => m.user.email.trim().toLowerCase()));
    expect(taken.has('')).toBe(true);
    const draft = (email: string) => ({ id: 1, label: 'Ece', email, roleId: 'r' });
    expect(draftProblem(draft('ece@ornek.test'), [draft('ece@ornek.test')], taken)).toBeNull();
    expect(draftProblem(draft(''), [draft('')], taken)).toBe('invalid');
  });

  it('sahiplik penceresinin adaylarında kasa personeli yoktur; doğrudan istek de reddedilir', () => {
    const options = answer<{ candidates: { membershipId: string; email: string }[] }>('ownershipOptions');
    expect(options.candidates.map((c) => c.membershipId)).not.toContain(TILL_ID);
    for (const c of options.candidates) expect(c.email).toContain('@');
    expect(refusal('ownershipRefused')).toEqual(reply(400, expect.objectContaining({ code: 'TILL_CANNOT_OWN' })));
  });

  it('izin istisnaları sekmesi açılır; ekranın sunduğu izni sunucu sonradan reddederse neden yazar, pencere ve seçim kalır', async () => {
    const ui = userEvent.setup();
    const { api } = open(`/panel/kisiler/${TILL_ID}?sekme=izin-istisnalari`, {
      'GET /permissions': [{ key: 'POS_REFUND', label: 'İade yap', group: 'Satış ekranı', scopes: ['ACCOUNT', 'BUSINESS', 'BRANCH'] }],
      [`PUT /members/${TILL_ID}/permission-overrides/POS_REFUND`]: refusal('overrideRefused'),
    });
    await ui.click(await screen.findByRole('button', { name: 'İstisna ekle' }));
    const dialog = await screen.findByRole('dialog');
    await ui.click(within(dialog).getByLabelText('İzin'));
    await ui.click(await screen.findByRole('option', { name: /İade yap/ }));
    await ui.click(within(dialog).getByLabelText('Kapsam'));
    await ui.click(await screen.findByRole('option', { name: 'Bağlı şubeleri' }));
    const sure = within(dialog).queryByRole('checkbox');
    if (sure) await ui.click(sure);
    await ui.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    expect(await within(dialog).findByText(/Bu izin kasa personeline verilemez/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('İzin')).toHaveTextContent('İade yap');
    expect(within(dialog).getByLabelText('Kapsam')).toHaveTextContent('Bağlı şubeleri');
    const sent = api.find('PUT', `/members/${TILL_ID}/permission-overrides/POS_REFUND`);
    expect(sent.map((r) => r.body)).toEqual([expect.objectContaining({ effect: 'GRANT', scope: 'BRANCH' })]);
  });

  it('destek ekibinin hesap sayfası kasa personelini boş e-postayla bozulmadan listeler', async () => {
    const members = [
      { id: 'm1', userId: 'u1', loginType: 'PANEL', fullName: 'Selin Aydın', email: 'selin@ornek.test', phone: null, emailVerified: true, role: 'Hesap Sahibi', isOwner: true, createdAt: '2026-12-01T10:00:00Z' },
      { id: TILL_ID, userId: 'u2', loginType: 'TILL', fullName: TILL_NAME, email: '', phone: null, emailVerified: false, role: 'Personel', isOwner: false, createdAt: '2026-12-22T10:00:00Z' },
    ];
    sessionStorage.setItem(PLATFORM_SESSION_KEY, JSON.stringify({ token: 'platform', expiresAt: new Date(Date.now() + 600_000).toISOString() }));
    renderApp(`/yonetim/hesaplar/${ACCOUNT_ID}`, {
      token: 'tok',
      routes: {
        'GET /me': { user, accounts: [accountSummary(ownerAccess())] },
        'GET /platform/me': { isPlatformAdmin: true, role: 'SUPPORT', twoFactorEnabled: true, sessionMinutes: 120 },
        [`GET /platform/accounts/${ACCOUNT_ID}`]: {
          account: { id: ACCOUNT_ID, name: 'Liman Kafe', status: 'ACTIVE', trialEndsAt: null, accessEndsAt: null, trialDeniedReason: null, deletionScheduledFor: null, suspendedAt: null, suspendedReason: null, createdAt: '2026-12-01T10:00:00Z', effective: { status: 'ACTIVE' } },
          businesses: [], branches: [], members, subscription: null, billingProfile: null, payments: [], invoices: [], notices: [], audits: [], views: [], providerEnabled: false,
        },
      },
    });
    const cell = await screen.findByRole('cell', { name: TILL_NAME });
    const line = cell.closest('tr')!;
    expect(line).toHaveTextContent('Personel');
    expectNoRawEmpty(line);
    expect(screen.getByRole('cell', { name: 'selin@ornek.test' })).toBeInTheDocument();
    sessionStorage.clear();
  });
});
