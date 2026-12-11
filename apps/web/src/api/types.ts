export type Scope = 'ACCOUNT' | 'BUSINESS' | 'BRANCH' | 'OWN';
export type AccountStatus = 'TRIAL' | 'ACTIVE' | 'READ_ONLY' | 'SUSPENDED';
export type MembershipStatus = 'ACTIVE' | 'DISABLED';

export interface User {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
}

export interface AccountSummary {
  id: string;
  name: string;
  status: AccountStatus;
  trialEndsAt: string | null;
  role: { id: string; name: string; isOwner: boolean };
}

export interface LoginResponse {
  accessToken: string;
  user: User;
  accounts: AccountSummary[];
}

export interface SignupResponse {
  accessToken: string;
  user: User;
  account: { id: string; name: string; status: AccountStatus; trialEndsAt: string | null };
  business: { id: string; name: string };
  branch: { id: string; name: string };
}

export interface MyAccess {
  account: { id: string; name: string; status: AccountStatus; trialEndsAt: string | null };
  role: { id: string; name: string; isOwner: boolean };
  membershipId: string;
  permissions: Partial<Record<string, Scope>>;
  units: { businessIds: string[]; branchIds: string[] };
}

export interface Business {
  id: string;
  name: string;
  legalName: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  sector: string | null;
  timezone: string;
  currency: string;
  createdAt: string;
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  geofenceRadiusM: number | null;
  timezone: string | null;
  createdAt: string;
}

export interface Unit {
  businessId?: string | null;
  branchId?: string | null;
}

export interface Member {
  id: string;
  status: MembershipStatus;
  user: User;
  role: { id: string; name: string; isOwner: boolean };
  units: Unit[];
}

export interface Invitation {
  id: string;
  email: string;
  roleId: string;
  units: Unit[];
  expiresAt: string;
  createdAt: string;
}

export interface CreatedInvitation {
  id: string;
  email: string;
  expiresAt: string;
  token: string;
}

export interface InvitationPreview {
  accountName: string;
  email: string;
  roleName: string;
  expiresAt: string;
  hasUser: boolean;
}

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
  scopes: Scope[];
}

export interface Role {
  id: string;
  name: string;
  description: string | null;
  isOwner: boolean;
  templateKey: string | null;
  permissions: { permission: string; scope: Scope }[];
  _count?: { memberships: number };
}
