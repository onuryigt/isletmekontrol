/**
 * Bir üyenin bir hesaptaki yetkisi ve bu yetkinin neleri kapsadığı.
 *
 * Saf mantık: veritabanına dokunmaz, böylece birim testiyle her durumu
 * denemek kolay. Veri `access.service.ts` içinde yüklenir.
 */
import { PermissionScope } from '@prisma/client';

import { MODULE_KEYS, ModuleKey, moduleOfPermission } from '../modules/modules';
import { PERMISSIONS, SCOPE_RANK } from './permissions';
import { applyTillCeiling } from './till-permissions';

export interface AccessInput {
  userId: string;
  accountId: string;
  membershipId: string;
  roleId: string;
  isOwner: boolean;
  permissions: { permission: string; scope: PermissionScope }[];
  /** Üyenin doğrudan bağlı olduğu işletmeler. */
  unitBusinessIds: string[];
  /** Üyenin doğrudan bağlı olduğu şubeler ve işletmeleri. */
  unitBranches: { branchId: string; businessId: string }[];
  /**
   * Hesabın açık modülleri. Kapalı modülün izinleri rolde olsa da etkisizdir.
   * Verilmezse bütün modüller açık sayılır (yalnızca birim testleri için).
   */
  modules?: readonly string[];
  branchBlocks?: {branchId:string;blocked:ModuleKey[]}[];
  /**
   * Kişiye özel izin istisnaları (54. aşama). GRANT rolde olmayan izni verir
   * ya da kapsamını genişletir; REVOKE rolde olan izni kaldırır. Süresi
   * dolanlar yükleyici tarafından gönderilmez. Hesap sahibinde yok sayılır.
   */
  overrides?: { permission: string; effect: 'GRANT' | 'REVOKE'; scope?: PermissionScope | null }[];
  /**
   * Kasa personeli (users.till_account_id dolu): rol ve istisnalar birleştikten
   * sonra yalnız kasa izinleri, en çok şube kapsamıyla kalır. Üyelikten yetki
   * kuran her yer bunu verir.
   */
  tillOnly?: boolean;
  /** Gözünden görme: bakan ve görülen kişi. Bkz. `Access.isAbout`. */
  about?: readonly string[];
}

export interface BranchRef {
  id: string;
  businessId: string;
}

export interface UnitRef {
  businessId?: string | null;
  branchId?: string | null;
}

/**
 * Şube süzgeçlerinden (`branchWhere`) herhangi biri. Boş süzgeç bütün hesaptır;
 * OR içinde yazılırsa Prisma onu atar ve yalnız dar süzgeç kalır.
 */
export const anyBranchWhere = (wheres: Record<string, unknown>[]): Record<string, unknown> => (wheres.some((w) => !Object.keys(w).length) ? {} : { OR: wheres });

export class Access {
  readonly userId: string;
  readonly accountId: string;
  readonly membershipId: string;
  readonly roleId: string;
  readonly isOwner: boolean;
  /** Etkin izinler: rolün izinleri, kapalı modüllerinkiler hariç. */
  private readonly perms = new Map<string, PermissionScope>();
  /** Roldeki bütün izinler (yetki devri denetimi bunlara bakar). */
  private readonly rolePerms = new Map<string, PermissionScope>();
  private readonly excluded = new Map<ModuleKey,Set<string>>();
  private readonly modules: Set<string>;
  /** Kişiye özel istisnayla eklenen ya da kaldırılan izinler. */
  private readonly overridden = new Map<string, 'GRANT' | 'REVOKE'>();
  /** Doğrudan bağlı işletmeler: içindeki bütün şubeler kapsanır. */
  private readonly directBusinessIds: Set<string>;
  private readonly branchIds: Set<string>;
  /** Doğrudan bağlı işletmeler ve bağlı şubelerin işletmeleri. */
  private readonly memberBusinessIds: Set<string>;

  private readonly unitBranches: AccessInput['unitBranches'];
  private readonly about: readonly string[];
  private restrictedBranches?: ReadonlySet<string>;

  constructor(input: AccessInput) {
    this.unitBranches = input.unitBranches;
    this.about = input.about ?? [];
    this.userId = input.userId;
    this.accountId = input.accountId;
    this.membershipId = input.membershipId;
    this.roleId = input.roleId;
    this.isOwner = input.isOwner && !input.tillOnly;
    this.modules = new Set(input.modules ?? MODULE_KEYS);
    for (const { permission, scope } of input.permissions) {
      const prev = this.rolePerms.get(permission);
      if (!prev || SCOPE_RANK[scope] > SCOPE_RANK[prev]) this.rolePerms.set(permission, scope);
    }
    if (!this.isOwner) {
      for (const o of input.overrides ?? []) {
        if (o.effect === 'REVOKE') {
          if (this.rolePerms.delete(o.permission)) this.overridden.set(o.permission, 'REVOKE');
        } else if (o.scope) {
          const prev = this.rolePerms.get(o.permission);
          if (!prev || SCOPE_RANK[o.scope] > SCOPE_RANK[prev]) {
            this.rolePerms.set(o.permission, o.scope);
            this.overridden.set(o.permission, 'GRANT');
          }
        }
      }
    }
    if (input.tillOnly) {
      applyTillCeiling(this.rolePerms);
      for (const [permission, effect] of this.overridden) {
        if (effect === 'GRANT' && !this.rolePerms.has(permission)) this.overridden.delete(permission);
      }
    }
    for (const [permission, scope] of this.rolePerms) {
      const module = moduleOfPermission(permission);
      if (!module || this.modules.has(module)) this.perms.set(permission, scope);
    }
    for(const row of input.branchBlocks??[]) for(const key of row.blocked){
      if(!this.excluded.has(key)) this.excluded.set(key,new Set());
      this.excluded.get(key)!.add(row.branchId.toLowerCase());
    }
    this.directBusinessIds = new Set(input.unitBusinessIds);
    this.branchIds = new Set(input.unitBranches.map((b) => b.branchId));
    this.memberBusinessIds = new Set([
      ...input.unitBusinessIds,
      ...input.unitBranches.map((b) => b.businessId),
    ]);
  }

  /** A read-only channel (e.g. the assistant) may be enabled on fewer
   * branches than the underlying reports. Intersect scopes before asking any
   * domain service for data. Never narrow the caller's request-scoped object. */
  withScopeCeiling(channel: string): Access {
    const max = this.scopeOf(channel);
    const blocked = this.excluded.get(moduleOfPermission(channel)!);
    if (!max) throw new Error('Missing channel permission');
    if (max === 'ACCOUNT' && !blocked?.size) return this;
    const limited = new Access({
      userId: this.userId, accountId: this.accountId, membershipId: this.membershipId,
      roleId: this.roleId, isOwner: this.isOwner,
      unitBusinessIds: [...this.directBusinessIds], unitBranches: this.unitBranches,
      modules: [...this.modules], about: this.about,
      permissions: [...this.rolePerms].map(([permission, scope]) => ({
        permission, scope: SCOPE_RANK[scope] > SCOPE_RANK[max] ? max : scope,
      })),
    });
    for (const [key, ids] of this.excluded) limited.excluded.set(key, ids);
    limited.restrictedBranches = new Set([...(this.restrictedBranches ?? []), ...(blocked ?? [])]);
    return limited;
  }

  /**
   * Aynı kişi, yalnız verilen izinlerle. PIN'le açılan kasa oturumu kişinin
   * panel yetkisini taşımaz (`PIN_PERMISSIONS`). Birimleri, açık modüller ve
   * şube kapamaları değişmez; hiçbir izin eklenmez. `as`: yetki kişinin
   * kendisi olarak kullanılmıyor (gözünden görme); kişinin yerine bu kimlik geçer.
   */
  only(keys: ReadonlySet<string>, as?: { userId: string; membershipId: string; about: readonly string[] }): Access {
    const limited = new Access({
      userId: as?.userId ?? this.userId, accountId: this.accountId, membershipId: as?.membershipId ?? this.membershipId,
      roleId: this.roleId, isOwner: this.isOwner,
      unitBusinessIds: [...this.directBusinessIds], unitBranches: this.unitBranches,
      modules: [...this.modules], about: as?.about ?? this.about,
      permissions: [...this.rolePerms].filter(([permission]) => keys.has(permission)).map(([permission, scope]) => ({ permission, scope })),
    });
    for (const [key, ids] of this.excluded) limited.excluded.set(key, ids);
    limited.restrictedBranches = this.restrictedBranches;
    return limited;
  }

  /**
   * Hesap sahibinin yetkisi, tek işletmeyle sınırlı ve ona `as` kimliğiyle bakan
   * destek görevlisi için. Yalnız işletme ya da şube düzeyinde verilebilen
   * izinler kalır; hesabın tamamını ilgilendirenler (roller, abonelik, kayıtlar),
   * kişisel olanlar ve `drop` düşer. Sahiplik taşınmaz.
   */
  withinBusiness(businessId: string, as: string, drop: ReadonlySet<string>): Access {
    const permissions = PERMISSIONS.flatMap(({ key, scopes }) => {
      if (!this.rolePerms.has(key) || drop.has(key)) return [];
      const scope = (['BUSINESS', 'BRANCH'] as const).find((s) => (scopes as readonly PermissionScope[]).includes(s) && SCOPE_RANK[this.rolePerms.get(key)!] >= SCOPE_RANK[s]);
      return scope ? [{ permission: key as string, scope }] : [];
    });
    const limited = new Access({
      userId: as, accountId: this.accountId, membershipId: as, roleId: this.roleId, isOwner: false,
      unitBusinessIds: [businessId], unitBranches: [], modules: [...this.modules], about: [], permissions,
    });
    for (const [key, ids] of this.excluded) limited.excluded.set(key, ids);
    limited.restrictedBranches = this.restrictedBranches;
    return limited;
  }

  /**
   * Aynı yetki, verilen şubeler hariç (rapor aboneliği: alıcının yetkisi
   * aboneliğin kapsamından taşmasın). İsteğin kendi nesnesi daraltılmaz.
   */
  withoutBranches(branchIds: readonly string[]): Access {
    if (!branchIds.length) return this;
    const limited = new Access({
      userId: this.userId, accountId: this.accountId, membershipId: this.membershipId,
      roleId: this.roleId, isOwner: this.isOwner,
      unitBusinessIds: [...this.directBusinessIds], unitBranches: this.unitBranches,
      modules: [...this.modules], about: this.about,
      permissions: [...this.rolePerms].map(([permission, scope]) => ({ permission, scope })),
    });
    for (const [key, ids] of this.excluded) limited.excluded.set(key, ids);
    limited.restrictedBranches = new Set([...(this.restrictedBranches ?? []), ...branchIds.map((id) => id.toLowerCase())]);
    return limited;
  }

  /** Aynı izin ve birimlere sahip iki kişi için aynı metin (hazırlanan içeriği paylaşmak için). */
  signature(): string {
    return JSON.stringify([
      this.isOwner,
      [...this.perms].sort(([a], [b]) => (a < b ? -1 : 1)),
      [...this.directBusinessIds].sort(),
      this.unitBranches.map((b) => b.branchId).sort(),
      [...this.excluded].map(([key, ids]) => [key, [...ids].sort()]),
      [...(this.restrictedBranches ?? [])].sort(),
    ]);
  }

  /**
   * Kayıt, bakanın kendisi hakkında mı? "Kimse kendi hakkındaki kaydı yönetici
   * gözüyle göremez" kuralı buna bakar. Gözünden görmede hem bakan hem görülen
   * kişi için doğrudur; kişinin kendine ait olanı AÇAN yerler bunu kullanmaz,
   * `membershipId`ye bakar.
   */
  isAbout(membershipId: string): boolean {
    return membershipId === this.membershipId || this.about.includes(membershipId);
  }

  scopeOf(permission: string): PermissionScope | undefined {
    return this.perms.get(permission);
  }

  has(permission: string): boolean {
    return this.perms.has(permission);
  }

  /** Modül bu hesapta açık mı? */
  moduleEnabled(module: ModuleKey): boolean {
    return this.modules.has(module);
  }

  /** Modül yalnız bu şubede mi kapatılmış? Hesap sahibi için de geçerlidir. */
  moduleBlockedAt(module: ModuleKey, branchId: string): boolean {
    return !!this.excluded.get(module)?.has(branchId.toLowerCase());
  }

  /** Açık modüller → true/false. Arayüz "modül kapalı" durumunu buna göre gösterir. */
  moduleMap(): Record<ModuleKey, boolean> {
    return Object.fromEntries(MODULE_KEYS.map((k) => [k, this.modules.has(k)])) as Record<ModuleKey, boolean>;
  }

  /**
   * İzin rolde var ama bağlı olduğu modül kapalı mı? Öyleyse modülün
   * anahtarı, değilse `undefined`.
   */
  blockedByModule(permission: string): ModuleKey | undefined {
    if (!this.rolePerms.has(permission)) return undefined;
    const module = moduleOfPermission(permission);
    return module && !this.modules.has(module) ? module : undefined;
  }

  /** İzin → en geniş kapsam. Arayüz menüleri ve düğmeleri buna göre çizer. */
  /** Kişiye özel istisnayla değişen izinler (izin -> GRANT/REVOKE). */
  overrideMap(): Record<string, 'GRANT' | 'REVOKE'> {
    return Object.fromEntries(this.overridden);
  }

  permissionMap(): Record<string, PermissionScope> {
    return Object.fromEntries(this.perms);
  }

  /** Üyenin doğrudan bağlı olduğu işletme ve şubeler. */
  directUnits(): { businessIds: string[]; branchIds: string[] } {
    return { businessIds: [...this.directBusinessIds], branchIds: [...this.branchIds] };
  }

  /** İzin bu işletmenin tamamı üzerinde geçerli mi? */
  coversBusiness(permission: string, businessId: string): boolean {
    const scope = this.perms.get(permission);
    if (scope === 'ACCOUNT') return true;
    if (scope === 'BUSINESS') return this.memberBusinessIds.has(businessId);
    return false;
  }

  /** İzin bu şube üzerinde geçerli mi? */
  coversBranch(permission: string, branch: BranchRef): boolean {
    const module=moduleOfPermission(permission);
    if(module&&this.excluded.get(module)?.has(branch.id.toLowerCase()))return false;
    return this.scopeCoversBranch(permission, branch);
  }

  /**
   * İznin kapsamı bu şubeyi içeriyor mu? `coversBranch`ten farkı: modülün
   * yalnız bu şubede kapatılmış olmasına bakmaz. Orada iş yapmaya değil,
   * oradan bir şey kaldırmaya izin verirken kullanılır.
   */
  scopeCoversBranch(permission: string, branch: BranchRef): boolean {
    if (this.restrictedBranches?.has(branch.id.toLowerCase())) return false;
    const scope = this.perms.get(permission);
    if (scope === 'ACCOUNT') return true;
    if (scope === 'BUSINESS') return this.memberBusinessIds.has(branch.businessId);
    if (scope === 'BRANCH') {
      return this.branchIds.has(branch.id) || this.directBusinessIds.has(branch.businessId);
    }
    return false;
  }

  /**
   * Listeleme için görülebilecek işletmeler. `null`: hiçbiri.
   * `'ALL'`: hesabın tamamı. Dar kapsamda kişi çalıştığı işletmeleri görür.
   */
  visibleBusinessIds(permission: string): 'ALL' | string[] | null {
    const scope = this.perms.get(permission);
    if (!scope) return null;
    if (scope === 'ACCOUNT') return 'ALL';
    return [...this.memberBusinessIds];
  }

  /** Listeleme için şube filtresi (Prisma `where`). `null`: hiçbiri. */
  branchWhere(permission: string): Record<string, unknown> | null {
    const allowed=this.baseBranchWhere(permission);
    const module=moduleOfPermission(permission);
    const direct = module && this.excluded.get(module);
    const excluded = this.restrictedBranches?.size ? new Set([...this.restrictedBranches, ...(direct ?? [])]) : direct;
    return allowed&&excluded?.size ? {AND:[allowed,{id:{notIn:[...excluded]}}]} : allowed;
  }

  private baseBranchWhere(permission: string): Record<string, unknown> | null {
    const scope = this.perms.get(permission);
    if (!scope) return null;
    if (scope === 'ACCOUNT') return {};
    if (scope === 'BUSINESS') return { businessId: { in: [...this.memberBusinessIds] } };
    // BRANCH ve OWN: kişi çalıştığı şubeleri görür.
    return {
      OR: [
        { id: { in: [...this.branchIds] } },
        { businessId: { in: [...this.directBusinessIds] } },
      ],
    };
  }

  /** Bir birim (işletme ya da şube) bu izinle kapsanıyor mu? */
  coversUnit(permission: string, unit: UnitRef, branchBusinessId?: string): boolean {
    if (unit.branchId) {
      if (!branchBusinessId) return false;
      return this.coversBranch(permission, { id: unit.branchId, businessId: branchBusinessId });
    }
    if (unit.businessId) return this.coversBusiness(permission, unit.businessId);
    return false;
  }

  /**
   * Bu kişi, verilen izin kümesini başkasına verebilir mi? Kimse kendi
   * sahip olmadığı bir izni ya da kendisininkinden geniş bir kapsamı
   * dağıtamaz (yetki yükseltme koruması).
   */
  canGrant(permissions: { permission: string; scope: PermissionScope }[]): boolean {
    if (this.isOwner) return true;
    // Modül kapalı olsa da roldeki izin devredilebilir (rol düzenleme modülden bağımsız).
    return permissions.every(({ permission, scope }) => {
      const mine = this.rolePerms.get(permission);
      return mine !== undefined && SCOPE_RANK[mine] >= SCOPE_RANK[scope];
    });
  }

  /**
   * `canGrant`'in belirli bir şubedeki hali: kişi izni o şubede kendisi
   * taşımıyorsa veremez (ör. finansı yalnız kendi şubesinde gören müdür,
   * başka şubede finans gören birini oluşturamaz). Kapalı modül sayılmaz.
   */
  canGrantAt(permissions: { permission: string; scope: PermissionScope }[], branch: BranchRef): boolean {
    if (this.isOwner) return true;
    return this.canGrant(permissions) && permissions.every(({ permission, scope }) => {
      const mine = this.rolePerms.get(permission);
      if (scope === 'OWN' || mine === 'ACCOUNT') return true;
      if (mine === 'BUSINESS') return this.memberBusinessIds.has(branch.businessId);
      return this.branchIds.has(branch.id) || this.directBusinessIds.has(branch.businessId);
    });
  }

  /**
   * Bu kişi, diğerinin bütün yetkilerini en az aynı genişlikte taşıyor mu?
   * İki tarafta da kişiye özel istisnalar sayılır; hesap sahibinin yetkisini
   * yalnız hesap sahibi taşır. "Kendisi" kapsamındaki izinler (kendi mesaisi,
   * kendi izni) başkası üzerinde yetki vermediği için karşılaştırılmaz.
   * `counted`: yalnız bu izinler karşılaştırılır.
   */
  holdsAllOf(other: Access, counted: (permission: string) => boolean = () => true): boolean {
    if (this.isOwner) return true;
    if (other.isOwner) return false;
    return this.canGrant([...other.rolePerms].filter(([permission, scope]) => scope !== 'OWN' && counted(permission)).map(([permission, scope]) => ({ permission, scope })));
  }
}
