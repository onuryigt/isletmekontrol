/**
 * Bir üyenin bir hesaptaki yetkisi ve bu yetkinin neleri kapsadığı.
 *
 * Saf mantık: veritabanına dokunmaz, böylece birim testiyle her durumu
 * denemek kolay. Veri `access.service.ts` içinde yüklenir.
 */
import { PermissionScope } from '@prisma/client';

import { SCOPE_RANK } from './permissions';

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
}

export interface BranchRef {
  id: string;
  businessId: string;
}

export interface UnitRef {
  businessId?: string | null;
  branchId?: string | null;
}

export class Access {
  readonly userId: string;
  readonly accountId: string;
  readonly membershipId: string;
  readonly roleId: string;
  readonly isOwner: boolean;
  private readonly perms = new Map<string, PermissionScope>();
  /** Doğrudan bağlı işletmeler: içindeki bütün şubeler kapsanır. */
  private readonly directBusinessIds: Set<string>;
  private readonly branchIds: Set<string>;
  /** Doğrudan bağlı işletmeler ve bağlı şubelerin işletmeleri. */
  private readonly memberBusinessIds: Set<string>;

  constructor(input: AccessInput) {
    this.userId = input.userId;
    this.accountId = input.accountId;
    this.membershipId = input.membershipId;
    this.roleId = input.roleId;
    this.isOwner = input.isOwner;
    for (const { permission, scope } of input.permissions) {
      const prev = this.perms.get(permission);
      if (!prev || SCOPE_RANK[scope] > SCOPE_RANK[prev]) this.perms.set(permission, scope);
    }
    this.directBusinessIds = new Set(input.unitBusinessIds);
    this.branchIds = new Set(input.unitBranches.map((b) => b.branchId));
    this.memberBusinessIds = new Set([
      ...input.unitBusinessIds,
      ...input.unitBranches.map((b) => b.businessId),
    ]);
  }

  scopeOf(permission: string): PermissionScope | undefined {
    return this.perms.get(permission);
  }

  has(permission: string): boolean {
    return this.perms.has(permission);
  }

  /** İzin → en geniş kapsam. Arayüz menüleri ve düğmeleri buna göre çizer. */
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
    return permissions.every(({ permission, scope }) => {
      const mine = this.perms.get(permission);
      return mine !== undefined && SCOPE_RANK[mine] >= SCOPE_RANK[scope];
    });
  }
}
