/** Misafirin oturumsuz rezervasyon ve sıra sayfalarının ortak parçaları. */
export const PUBLIC = { account: false } as const;
export const BASE = '/public/rezervasyon/';
export const placeOf = (x: { businessName: string; branchName: string }) => (x.branchName && x.branchName !== x.businessName ? `${x.businessName} · ${x.branchName}` : x.businessName);
