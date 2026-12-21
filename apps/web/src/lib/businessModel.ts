import type { BusinessModel, MyAccess } from '../api/types';
import { tx } from '../i18n';

/**
 * Hesabın işletme türü (tek işletme, çok şubeli, franchise). Panel hangi
 * ekranları göstereceğine buna göre karar verir:
 * - SINGLE: franchise ekranları ve şube ayarları gizli, işletme ve şube
 *   tek bir "İşletme bilgileri" girişinde.
 * - MULTI_BRANCH: şube yönetimi ve şube ayarları açık, franchise gizli.
 * - FRANCHISE: hepsi açık.
 * Sunucu türü göndermiyorsa (eski sürüm) bugünkü görünüm (hepsi açık) korunur.
 */
export const BUSINESS_MODEL_LABEL: Record<BusinessModel, string> = {
  SINGLE: tx('Tek işletme'),
  MULTI_BRANCH: tx('Çok şubeli'),
  FRANCHISE: tx('Franchise'),
};

export function businessModelOf(access: MyAccess | undefined | null): BusinessModel {
  return access?.account?.businessModel ?? 'FRANCHISE';
}

export function modelAllows(access: MyAccess | undefined | null, models: readonly BusinessModel[] | undefined): boolean {
  return !models || models.includes(businessModelOf(access));
}

/** Franchise ekranları (kurallar, modül talepleri, merkez/şube öder). */
export const FRANCHISE_ONLY: readonly BusinessModel[] = ['FRANCHISE'];
/** Birden fazla şube yönetimi (şube listesi, şube ayarları). */
export const WITH_BRANCHES: readonly BusinessModel[] = ['MULTI_BRANCH', 'FRANCHISE'];
/** Tek işletmenin sade girişi. */
export const SINGLE_ONLY: readonly BusinessModel[] = ['SINGLE'];

export const isFranchise = (access: MyAccess | undefined | null) => businessModelOf(access) === 'FRANCHISE';
export const hasBranches = (access: MyAccess | undefined | null) => businessModelOf(access) !== 'SINGLE';
