import { lookup, TRANSLATED_LANGUAGES } from '../i18n/dictionary';
import { PERMISSIONS } from './permissions';
import { ROLE_TEMPLATES } from './role-templates';
import { permissionLabel, permissionText, roleDescription, storedRoleDescription } from './role-text';

describe('hazır rol açıklaması ve izin adları', () => {
  const manager = ROLE_TEMPLATES.find((r) => r.key === 'BRANCH_MANAGER')!.description;

  it('bütün izinlerin ve hazır rollerin altı dilde karşılığı vardır', () => {
    for (const lang of TRANSLATED_LANGUAGES) {
      expect({ lang, missing: [...PERMISSIONS.flatMap((p) => [p.label, p.group]), ...ROLE_TEMPLATES.map((r) => r.description)].filter((text) => lookup(lang, text) === undefined) }).toEqual({ lang, missing: [] });
    }
  });

  it('çevrilen gruplar birbirine karışmaz', () => {
    const groups = [...new Set(PERMISSIONS.map((p) => p.group))];
    for (const lang of TRANSLATED_LANGUAGES) expect({ lang, count: new Set(groups.map((g) => lookup(lang, g))).size }).toEqual({ lang, count: groups.length });
  });

  it('yalnız hazır rolün değiştirilmemiş açıklaması çevrilir', () => {
    expect(roleDescription({ templateKey: 'BRANCH_MANAGER', description: manager }, 'en')).toBe('Manages the branches they are assigned to.');
    expect(roleDescription({ templateKey: 'BRANCH_MANAGER', description: manager }, 'tr')).toBe(manager);
    expect(roleDescription({ templateKey: 'BRANCH_MANAGER', description: 'Bizim müdür' }, 'en')).toBe('Bizim müdür');
    // Sözlükte karşılığı olan bir metin bile olsa işletmenin yazdığı çevrilmez.
    expect(roleDescription({ templateKey: 'BRANCH_MANAGER', description: 'Kasa' }, 'en')).toBe('Kasa');
    expect(roleDescription({ templateKey: null, description: manager }, 'en')).toBe(manager);
    expect(roleDescription({ templateKey: null, description: null }, 'en')).toBeNull();
    expect(permissionLabel('TASK_MANAGE', 'de')).toBe('Aufgaben und Checklisten verwalten');
    expect(permissionLabel('ESKI_IZIN', 'de')).toBe('ESKI_IZIN');
    expect(permissionText('POS_SELL', 'en')).toMatchObject({ group: 'Sales screen', groupKey: 'Satış ekranı' });
    expect(permissionText('ESKI_IZIN', 'en')).toEqual({ label: 'ESKI_IZIN', group: '', groupKey: '' });
  });

  it('formdan geri gelen çeviri hazır metin olarak saklanır, yazılan metin olduğu gibi', () => {
    expect(storedRoleDescription({ templateKey: 'BRANCH_MANAGER' }, 'Manages the branches they are assigned to.')).toBe(manager);
    expect(storedRoleDescription({ templateKey: 'BRANCH_MANAGER' }, 'Runs the shop')).toBe('Runs the shop');
    expect(storedRoleDescription({ templateKey: null }, 'Manages the branches they are assigned to.')).toBe('Manages the branches they are assigned to.');
    expect(storedRoleDescription({ templateKey: 'BRANCH_MANAGER' }, undefined)).toBeUndefined();
  });
});
