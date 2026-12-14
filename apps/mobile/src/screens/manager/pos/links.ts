/** Aynı işyerindeki aynı talep üst üste açılmasın. */
export function approvalLink() {
  const seen = new Map<string, number>();
  return (accountId: string, id: string, now = Date.now()) => {
    for (const [k, at] of seen) if (now - at >= 3000) seen.delete(k);
    const key = accountId + ':' + id;
    if (seen.has(key)) return;
    seen.set(key, now);
    return '/satis-onay?hesap=' + encodeURIComponent(accountId) + '&id=' + encodeURIComponent(id);
  };
}
