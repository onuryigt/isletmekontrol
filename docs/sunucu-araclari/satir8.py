import re,collections,subprocess
S='/calisma'
p=S+'/kanal/docs/ustunluk.md'; s=open(p).read().split('\n')
SUR='a797a0164'
def oku(f): return subprocess.run(['git','-C',S+'/s-parti','show',f'{SUR}:{f}'],capture_output=True,text=True,check=True).stdout
H=lambda d:f'Sunucusu hazır ve testli, ekranı bekliyor (docs/sozlesme/{d}.md).'
B=lambda d:f'Bir bölümünün sunucusu hazır, ekranı bekliyor (docs/sozlesme/{d}.md).'
def kn(t,*n): return SUR+': test: '+'; '.join(f'apps/api/test/{t}.e2e-spec.ts "{x}"' for x in n)
SV,SC,MB,SK,RP='sevkiyat-asamalari-ve-sube-fiyati','secenek-sinir-fiyat-boy','merkez-degisiklik-bildirimi','sadakat-ve-komisyon','rapor-fiyat-kritik'
K=lambda t,*n: kn(t,*n)
U='uye-raporlari'
R={
'simpra-rapor-personel-12':(H(U),'Çok harcayan, çok gelen ve bir kez gelen listeleri net tutarla sunucuda hazır; ekranı yok. Sadakat üyesi olmayanlar kişi olarak değil, tek toplam olarak görünür.',K(U,'çok harcayan, çok gelen ve bir kez gelen listeleri net tutarla döner; toplam satış raporuna eşittir','Excel ve CSV iner; şube müdürü yalnız kendi şubesini, komşu hesap hiçbirini görür')),
'bildirim-mobil-62':(H(U),'Üye başına harcama, kazanılan ve kullanılanı sıralayan liste sunucuda hazır; ekranı yok.',K(U,'kazanılan ve kullanılan sıralanır; satır toplamları hareketlerle tutar')),
'bildirim-mobil-63':(B(U),'Hediye, iade ve elle düzeltmenin ayrı kaynağı ile satışın ürünleri sunucuda hazır; ekranı yok. Depozito ve abonelik gibi hareket türleri yok.',K(U,'hareketin kaynağı ve satışın ürünleri görünür; hediye harcaması düzeltmeden ayrılır')),
'bildirim-mobil-61':(B(U),'Üye ayrıntısında gün, hafta ve ay serisi, isteğe bağlı doğum yılı ve cinsiyet sunucuda hazır; ekranı yok. Telefon doğrulandı rozeti yok; kimlik no bilerek istenmiyor.',K(U,'üye ayrıntısı gün, hafta ve ay serisi döner; toplamı listeyle aynıdır','doğum yılı ve cinsiyet isteğe bağlıdır; gönderilmeyen alan silinmez, üye silinince kalmaz')),
'isletme-161':(H(U),'Şube süzgeci ve Excel sunucuda hazır; ekranda şube seçimi yok.',K('pos-loyalty-records','ürün raporu ödül indirimini ürün ve kategoriyle verir, süzgeçlere uyar')),
'isletme-166':(H(U),'Tür, durum ve şubeyi birlikte süzme ile ürün ve adisyon indirimini ayıran döküm sunucuda hazır; ekranı yok.',K(U,'tür, durum ve şube birlikte süzülür; reddedilen kullanım da şubesinde görünür','ürün indirimi ile adisyon indirimi ayrılır; toplamları sadakat indirimine kuruşu kuruşuna eşittir')),
'kurulum-rapor-79':(H(U),'Sık iptal uyarısı ve şubenin saatine uyan gece kuralı sunucuda hazır; uyarının ekranda metni yok.',K(U,'sık iptal ve iade edilen üye uyarı listesine düşer; aynı adisyon bir kez sayılır, incelenen uyarı kapanır','gece kuralı hareketin şubesinin saatini kullanır')),
}
ESIT=set()
for k,r in R.items():
    for f,n in re.findall(r'(apps/api/test/\S+?\.e2e-spec\.ts) "([^"]+)"',r[2]): assert f"it('{n}'" in oku(f),(k,n)
    for d in re.findall(r'docs/sozlesme/[\w-]+\.md',r[0]): oku(d)
yon=None;say=collections.defaultdict(collections.Counter);done=set();hz=[];ks=[];bil=[]
for i,l in enumerate(s):
    m=re.match(r'## (\d+)\. ',l)
    if m: yon=int(m[1])
    m=re.match(r'\| ([a-z][a-z-]*-\d+) \|',l)
    if not(m and yon): continue
    c=re.split(r'(?<!\\)\|',l);assert len(c)==10
    if m[1] in R:
        b,f,k=R[m[1]]; assert SUR not in l and '|' not in b+f+k
        c[5]=f" {c[5].strip()} {b.lstrip('+')} ";c[6]=' eşit ' if m[1] in ESIT else c[6];c[7]=f' {f} ';c[8]=f' {c[8].strip()} · {k} '
        s[i]='|'.join(c);done.add(m[1])
    d=c[6].strip();say[yon][d]+=1
    h,q='Sunucusu hazır ve testli, ekranı bekliyor' in c[5],'Bir bölümünün sunucusu hazır' in c[5]
    if h and d=='eksik': hz.append(m[1])
    elif q and d=='eksik': ks.append(m[1])
    elif h or q: bil.append(m[1])
assert done==set(R),set(R)-done
t='\n'.join(s)
t,n=re.subn(r'\*\*\d+\*\* "eksik" satırın sunucusu.*',f'**{len(hz)}** "eksik" satırın sunucusu hazır ve testli, yalnız ekranı bekliyor; {len(ks)} satırda ise bir bölümün sunucusu hazır, sunucu işi de kaldı. Rakip tarafı kanıtlanmadığı için "bilinmiyor" kalan {len(bil)} satırda da sunucu işi bitti ya da bir bölümü hazır, ekranı bekliyor ({", ".join(bil)}).',t);assert n==1
a='Açık taslaklardaki işler birleşmediği için eksik sayılır.';assert t.count(a)==1
t=t.replace(a,'On ikinci güncellemede `a797a0164` kodundan 7 satır okundu: üye raporları (#321). '+a)
open(p,'w').write(t)
print({k:sum(v[k] for v in say.values()) for k in('ileri','eşit','eksik','bilinmiyor')},len(hz),len(ks),bil)

# yön sayıları
t=open(p).read().split('\n');Kx=['ileri','eşit','eksik','bilinmiyor']
for i,l in enumerate(t):
    m=re.match(r'\| (\d+)\. ([^|]+) \| *\d+ \|',l)
    if m: r=say[int(m[1])];t[i]=f"| {m[1]}. {m[2]} | "+' | '.join(str(r[k]) for k in Kx)+f" | {sum(r.values())} |"
    elif l.startswith('| **Toplam**'):
        q={k:sum(v[k] for v in say.values()) for k in Kx};t[i]='| **Toplam** | '+' | '.join(f'**{q[k]}**' for k in Kx)+f" | **{sum(q.values())}** |"
open(p,'w').write('\n'.join(t));print(len(R))
