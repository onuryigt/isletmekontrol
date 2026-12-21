# Menü alanı uygulama alt ekipleri: ortak talimat

1. Önce kuralları oku: `~/Projects/isletmekontrol-wt/ustun/docs/kardo-ustunluk/00-ekip-kurallari.md` (bölüm 2–4 sana da geçerli).
2. Sonra `docs/kardo-ustunluk/menu-fark.md` içinde **kendi paketini** (P1…P5) ve paketin kapsadığı madde satırlarını oku; Kardo davranışı için `menu-kardo-inceleme.md`. Kardo'ya gitme.
3. Çalışma kopyası: `~/Projects/isletmekontrol-wt/u-menu` (dal `kardo/u-menu`). Aynı kopyada başka paketler de **eşzamanlı** çalışıyor:
   - Yalnız paketinde listelenen dosyalara dokun. Listede olmayan bir dosyaya gerçekten gerekirse yalnız ekleme yap ve bunu raporla.
   - Ortak dosyalar (`apps/api/src/pos/pos.parts.ts`, `schema.prisma`, `apply-app-role.js`, `pages/pos/routes.tsx`, `posNav.tsx`): düzenlemeden hemen önce dosyayı yeniden oku, yalnız kendi satırını ekle, başkasının satırına dokunma.
   - **git commit, git add, git stash, git checkout, git reset yapma.** Commit'i lider atar.
   - `npm run prisma:generate -w apps/api` gerekiyorsa çalıştır (başkası aynı anda çalıştırabilir; hata alırsan bir kez yeniden dene).
4. Göç numarası yalnız paketine ayrılan alt aralıktan (menu-fark.md'de yazılı; P1 2027030110100x, P2 202703011011xx, P3 202703011012xx, P4 202703011013xx, P5 202703011014xx). RLS ve GRANT düzenini mevcut göçlerden izle.
5. Sınama (ağır komutlar sıradan, `A=~/Projects/isletmekontrol-wt/agir.sh`):
   - API ve web `tsc --noEmit`: **senin dosyalarında** hata kalmamalı. Başka paketin yarım işinden gelen hatayı not et, düzeltmeye kalkma.
   - Her yeni davranışa test: web vitest, API e2e/spec mevcut desenle. Yalnız kendi test dosyalarını koştur.
   - Veritabanlı test aynı kapıyı (PG_PORT=54401) paylaşıyor; aynı anda tek test koşsun diye kilit al:
     ```
     until mkdir /tmp/u-menu-dbkilit 2>/dev/null; do sleep 15; done
     TZ=UTC LC_ALL=en_US.UTF-8 NODE_OPTIONS=--max-old-space-size=6144 PG_BIN="$(brew --prefix postgresql@16)/bin" PG_PORT=54401 $A npm run test:local -w apps/api -- --selectProjects db --runTestsByPath <dosya>; rmdir /tmp/u-menu-dbkilit
     ```
     (Komut başarısız da olsa `rmdir` çalışsın; `;` ile bağla.)
6. Metinler Türkçe ve doğru harflerle; 360–390 px genişlikte kullanılabilir; erişilebilir adlar, boş/yükleniyor/hata durumları. Kod ve yorumlarda yapay zekâ/araç adı geçmez. Kardo metni/kodu kopyalanmaz.
7. Bitince SubagentHandback ile en çok 40 satır: kapanan maddeler, değişen/eklenen dosyaların tam listesi, göç klasör adları, koşulan komutlar ve **gerçek** sonuçları, açık kalanlar ve nedenleri, önerilen commit mesajı (Türkçe).
