#!/usr/bin/env python3
"""Yayımlanmış veritabanı geçişleri değişmez.

Sunucuda uygulanmış bir geçiş dosyası sonradan değişirse Prisma sağlama
toplamını tutturamaz; silinirse yeni kurulan sunucunun şeması çalışan
sunucununkinden ayrılır. Bu denetim yayın dalındaki (varsayılan:
origin/release/roofpos) her geçiş dosyasını bu sürümdekiyle karşılaştırır.

Çıkış: 0 temiz, 1 yayımlanmış geçiş değişmiş ya da silinmiş, 2 karşılaştırma
yapılamadı (dal yok, geçmiş sığ, ortak ata yok). Yapılamayan denetim geçmiş
sayılmaz.
"""
import argparse
import subprocess
import sys

GECISLER = 'apps/api/prisma/migrations'


class Yapilamadi(Exception):
    pass


def git(depo, *args):
    r = subprocess.run(['git', '-C', depo, *args], capture_output=True, text=True)
    return r.returncode, r.stdout, r.stderr.strip()


def dosyalar(depo, surum):
    kod, cikti, hata = git(depo, 'ls-tree', '-r', '-z', '--full-tree', surum, '--', GECISLER + '/')
    if kod:
        raise Yapilamadi(f'{surum} okunamadı: {hata}')
    out = {}
    for satir in filter(None, cikti.split('\0')):
        bilgi, yol = satir.split('\t', 1)
        out[yol] = bilgi.split()[2]
    return out


def denetle(depo, yayin, surum):
    """(kusurlar, geride kalanlar, bakılan dosya sayısı)"""
    for ad in (yayin, surum):
        if git(depo, 'rev-parse', '--verify', '--quiet', ad + '^{commit}')[0]:
            raise Yapilamadi(f'{ad} bu kopyada yok. Yayın dalını da indirin (actions/checkout: fetch-depth: 0).')
    if git(depo, 'rev-parse', '--is-shallow-repository')[1].strip() != 'false':
        raise Yapilamadi('git geçmişi sığ; ortak ata bulunamaz (actions/checkout: fetch-depth: 0).')
    if git(depo, 'merge-base', yayin, surum)[0]:
        raise Yapilamadi(f'{yayin} ile {surum} arasında ortak geçmiş yok.')
    yayindaki = dosyalar(depo, yayin)
    if not yayindaki:
        raise Yapilamadi(f'{yayin} içinde {GECISLER} boş; yol değiştiyse bu denetim de güncellenmeli.')
    buradaki = dosyalar(depo, surum)
    kusur, geride = [], []
    for yol, icerik in sorted(yayindaki.items()):
        if buradaki.get(yol) == icerik:
            continue
        if yol in buradaki:
            kusur.append(f'değiştirilmiş: {yol}')
        elif git(depo, 'log', '-1', '--full-history', '--format=%H', surum, '--', yol)[1].strip():
            # Ortak ataya bakmak yetmez: tek kayda sıkıştırılan birleştirmede dosya orada yoktur.
            tasinan = [y for y, i in buradaki.items() if i == icerik and y not in yayindaki]
            kusur.append(f'adı değiştirilmiş: {yol} -> {tasinan[0]}' if tasinan else f'silinmiş: {yol}')
        else:
            geride.append(yol)  # dal ayrıldıktan sonra yayımlanmış; birleşince gelir
    return kusur, geride, len(yayindaki)


def main(argv=None):
    p = argparse.ArgumentParser(description='Yayımlanmış geçiş dosyalarının değişmediğini denetler.')
    p.add_argument('--depo', default='.')
    p.add_argument('--yayin', default='origin/release/roofpos')
    p.add_argument('--surum', default='HEAD')
    a = p.parse_args(argv)
    try:
        kusur, geride, sayi = denetle(a.depo, a.yayin, a.surum)
    except Yapilamadi as e:
        print(f'::error::Yayımlanmış geçişler denetlenemedi: {e}')
        return 2
    for yol in geride:
        print(f'Bu dalda henüz yok ({a.yayin} daha yeni): {yol}')
    if kusur:
        for k in kusur:
            print(f'::error::Yayımlanmış geçiş {k}')
        print('Yayımlanmış geçiş dosyası değiştirilmez ve silinmez. Dosyayı yayındaki hâline döndürün, düzeltmeyi yeni numaralı bir geçişle yapın:')
        print(f'  git checkout {a.yayin} -- <dosya>')
        return 1
    print(f'Yayımlanmış {sayi} geçiş dosyası denetlendi: değişen ya da silinen yok.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
