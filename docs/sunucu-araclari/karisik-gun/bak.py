import json,sys,collections as C
d=json.load(open(f'/tmp/claude-0/s/973493848732/scratchpad/fuzz/gun-{sys.argv[1]}.json'));A={k:v['b'] for k,v in d['api'].items()}
print('red',d['red'])
S={s['id']:s for s in d['sales']};done=[s for s in d['sales'] if s['status']=='COMPLETED']
g=sum(s['total'] for s in done if s['type']=='SALE');r=sum(abs(s['total']) for s in done if s['type']=='RETURN')
T=d['T'];paid=[t for t in T if t['status']=='PAID']
up=lambda t:sum(p['amount'] for p in t['payments'] if p.get('kind')=='UNPAID' and p.get('status') not in('VOIDED','FAILED','DECLINED'))
U=sum(up(t) for t in paid);Tg=sum(t['total'] for t in paid)-U;Tr=sum(t['refundedTotal'] for t in paid)
act=[p for p in d.get('points',[]) if not p.get('reversed_at')]
Pu=sum(p['amount'] for t in paid for p in t['payments'] if p.get('kind')=='LOYALTY' and not p.get('voidedAt'));Pi=sum(p['amount'] for t in paid for r in t.get('refunds') or [] for p in r['payments'] if p['kind']=='LOYALTY')
# Puanla ödenen pay ciro değil indirimdir.
Tg-=Pu;Tr-=Pi
print('adisyon',Tg,Tr,'satış',g,r,'fiş',len(paid))
bad=lambda n,a,b: print(('  ' if a==b else '!!'),n,a,b)
bad('brüt',Tg,g);bad('iade',Tr,r)
for n,v in [('summary',A['summary']['totals']),('branches',A['branches']['totals']),('ledger',A['ledger']['totals'])]:
  bad(n,(v['gross'],v['returns'],v['net']),(g,r,g-r))
bad('x',A['x']['revenue'],g-r);bad('daily',A['daily']['days'][0]['revenue'],g-r);bad('kanal',A['channels']['totals']['net'],g-r);bad('matrix',A['matrix']['rows'][0]['total'],g-r)
L=A['ledger']['totals'];sl=A['sell']['totals']
it=C.defaultdict(lambda:[0,0.0])
for i in d['items']:
  s=S[i['sale_id']]
  if s['status']!='COMPLETED':continue
  sg=-1 if s['type']=='RETURN' else 1
  it[i['name']][0]+=sg*abs(i['total']);it[i['name']][1]+=sg*abs(float(i['quantity']))
svc=L['service'];nr=sum(s['non_revenue_total'] for s in done)
bad('kalem toplam',sum(v[0] for v in it.values()),g-r-svc);bad('sell tutar',sl['revenue'],g-r-svc);bad('sell adet',sl['quantity'],sum(v[1] for v in it.values()))
for row in A['sell']['rows']:
  if abs(it[row['label']][0]-row['revenue'])>0 : print('!! sell',row['label'],row['revenue'],it[row['label']])
bad('kdv',L['taxBase']+L['tax'],g-r);bad('kdv fiş',L['tax'],sum((1 if s['type']=='SALE' else -1)*abs(s['tax_total'] or 0) for s in done));bad('kdv adisyon',sum(t['taxTotal'] for t in paid),sum(s['tax_total'] for s in done if s['type']=='SALE'))
bad('taxDelta/unalloc/paydiff',(L['taxDelta'],L['unallocated'],L['paymentDifference']),(0,0,0))
P=C.Counter()
for p in d['pays']:
  if p['sstatus']=='COMPLETED': P[p['method']]+=(-1 if p['stype']=='RETURN' else 1)*abs(p['amount'])
for m,v in P.items(): bad('ödeme '+m,L['pay_'+m],v);bad('şube ödeme '+m,A['branches']['totals']['pay_'+m],v)
q=C.Counter();
for t in T:
  for p in t['payments']: q[p.get('kind')]+=0 if p.get('voided') or p.get('voidedAt') else p['amount']
bad('ödeme toplam',sum(P.values()),g-r)
# 28 Aralık kuralı: tamamen ödenmeze düşen adisyonda ikram liste değeridir; indirimi ve servisi ayrıca sayılmaz.
full=[t for t in paid if up(t) and up(t)==t['total']];Fd=sum(t['discountTotal'] for t in full);U+=Fd-sum(t['serviceChargeTotal'] for t in full)
# Kısmen ödenmezde de ikram ürün değeridir: servis payı düşer.
U-=sum(round(up(t)*t['serviceChargeTotal']/t['total']) for t in paid if up(t) and up(t)!=t['total'])
# Kısmen ödenmezde ödenmez payındaki indirim ikrama geçer: yalnız toplamın (indirim + ikram) değişmemesi ve adisyonun kapanması beklenir.
for s_ in done:
  if s_['type']=='SALE' and s_['treat_total'] and s_['total']:
    t=next((t for t in paid if t['id']==s_['external_id']),None)
    if t and up(t):
      x=t['discountTotal']-s_['discount_total']; assert 0<=x<=t['discountTotal'],t['number']; Fd+=x; U+=x
# Puanla ödenen servis payı ürün raporunda yoktur (servis ürün değildir).
Ps=sum(s_['discount_total']-sum(i['discount_total'] or 0 for i in d['items'] if i['sale_id']==s_['id']) for s_ in done if s_['type']=='SALE')
sl['discount']+=Ps
print('ürün raporunda olmayan servis indirimi',Ps)
bad('indirim',(L['discount'],A['branches']['totals']['discount'],A['summary']['totals']['discount'],sl['discount']),(sum(t['discountTotal'] for t in paid)+Pu-Fd,)*4)
bad('ikram',(L['treat'],A['treats']['totals']['value'],sl['treatValue']),(sum(t['treatTotal'] for t in paid)+U,)*3)
bad('bahşiş',L['tip'],sum(t['tipTotal'] for t in paid))
bad('zayi',(L['waste'],A['branches']['totals']['waste'],sl['wasteValue']),(sum(w['total'] for w in A['x']['waste']),)*3)
bad('iptal',(L['cancelled'],A['branches']['totals']['cancelled']),(sum(t['total'] for t in T if t['status']=='CANCELLED' and any(x['external_id']==t['id'] and x['total'] for x in d['sales'])),)*2);bad('taslakta kalan satışsız',0,sum(1 for t in T if t['status']=='CANCELLED' and not t['hasSale'] and any(x.get('kind') in('VOID','WASTE') for x in t['removed'])))
print('x',[(c['label'],c['value']) for c in A['x']['cards']]);print('x yön',A['x']['methods'],A['x']['paymentBreakdown']['rows']); print('q',q)
n=sum(1 for x in done if x['type']=='SALE');bad('ortalama',(A['branches']['totals']['avgBasket'],A['channels']['totals'].get('avg')),(round(g/n),)*2)
print('açık',len([t for t in T if t['status'] not in('PAID','CANCELLED')]),'seçenek',A['options']['totals'], 'items',A['items'].get('totals'),[ (x['name'],x['value']) for x in A['items']['sections'][0]['rows']])
print('ort',A['branches']['totals']['avgBasket'],A['channels']['totals'].get('avg'),A['summary']['totals']['avgBasket'])

for m in d.get('members',[]): bad('puan bakiyesi',m['balance'],sum(p['points'] for p in act if p['member_id']==m['id']))
E=C.Counter()
for p in d.get('points',[]): E[p['kind']]+=1
print('puanla ödenen',Pu,'iadesi',Pi,'hareket',dict(E),'paket',len(d.get('packets',[])),'bozuk adım',[x for x in d.get('packets',[]) if any(a[1]!=201 for a in x['steps'])])
c=d['close']['b'];sy=c.get('system',{})
def net(k): return sum(p['amount'] for t in T for p in t['payments'] if p['kind']==k and not p.get('voidedAt'))-sum(abs(p['amount']) for p in d['pays'] if p['sstatus']=='COMPLETED' and p['stype']=='RETURN' and p['method']==k)
tip=sum(p.get('tip') or 0 for t in T for p in t['payments'] if not p.get('voidedAt'));col=sum(x['amount'] for x in d['collected'] if x['method']=='CASH')
bad('kapanış nakit',sy.get('cash'),net('CASH')+col-sy.get('cashPayout',0));colk=sum(x['amount'] for x in d['collected'] if x['method']=='CARD');bad('kapanış kart',sy.get('card'),net('CARD')+tip+colk);bad('kapanış ciro',c.get('z',{}).get('total'),g-r)
# İki kasa: her kasa kendi ödemelerinden bağımsız hesaplanır.
if 'side' in d:
  TL={'EUR':44,'USD':40.5};dr=d['drawers'];cb=d['close']['b'];tl={t['drawerId']:t for t in cb['tills']}
  tot=C.Counter()
  for ad,i in dr.items():
    ps=[p for p in d['tp'] if p['drawer_id']==i and p['status']=='SUCCESS' and not p['voided_at']]
    rs=[(r,p) for r in d['rf'] if r['drawer_id']==i for p in r['payments']]
    k=lambda K:sum(p['amount'] for p in ps if p['kind']==K)-sum(p['amount'] for r,p in rs if p['kind']==K)
    tip=sum(p['tip'] or 0 for p in ps);co=sum(a['amount'] for a in d['ae'] if a['kind']=='COLLECTION' and a['method']=='CASH' and a['drawer_id']==i and not a['reversed_at'])
    ck=sum(a['amount'] for a in d['ae'] if a['kind']=='COLLECTION' and a['method']=='CARD' and a['drawer_id']==i and not a['reversed_at'])
    f=C.Counter()
    for p in ps:
      if p.get('foreign_code') or p.get('foreign'): fo=p.get('foreign') or {'code':p['foreign_code'],'amount':p['foreign_amount']};f[fo['code']]+=fo['amount']
    sys_=d['side']['b']['system'] if ad=='side' else None
    t=tl[i];tot['cash']+=k('CASH')+co-tip;tot['card']+=k('CARD')+tip+ck
    for c_,v in f.items(): tot[c_]+=v
    print(ad,'ödeme',len(ps),'iade',len(rs),'tahsilat',co,'döviz',dict(f))
    exp=sys_ or {a:-t['diff'][a] for a in ('cash','card')}
    bad(ad+' nakit',exp.get('cash'),k('CASH')+co-tip);bad(ad+' kart',exp.get('card'),k('CARD')+tip+ck)
    fr=d['side']['b']['foreign'] if ad=='side' else None
    if fr is not None: bad(ad+' döviz',{x['code']:x['expected'] for x in fr if x['expected']},dict(f))
  bad('gün nakit',cb['system']['cash'],tot['cash']);bad('gün kart',cb['system']['card'],tot['card']);bad('gün döviz',{x['code']:x['expected'] for x in cb['foreign']},{c_:tot[c_] for c_ in TL if tot[c_]})

if 'gift' in d:
  bad('kart bakiyesi = hareket',sum(c['balance'] for c in d['gift']),sum(c['entries'] for c in d['gift']));bad('kart bakiyesi = cari',sum(c['balance'] for c in d['gift']),d['giftParty'])
  gp=sum(p['amount'] for p in d['tp'] if p['payment_method_id']==d['giftMethod'] and p['status']=='SUCCESS' and not p['voided_at']); pm={p['id']:p['payment_method_id'] for p in d['tp']};gi=sum(p['amount'] for r in d['rf'] for p in r['payments'] if (p.get('paymentMethodId') or p.get('methodId') or pm.get(p.get('paymentId')))==d['giftMethod'])
  ld=sum(l['amount'] for l in d['loads'] if not l['undone']);print('kart ödeme',gp,'iade',gi,'yükleme',ld,'geri alınan',sum(l['undone'] for l in d['loads']))
  bad('kart beklenen bakiye',sum(c['balance'] for c in d['gift']),sum(e['amount'] for e in d['giftEntries'] if e['kind']=='GRANT')+ld-gp+gi);print('kart hareket',dict(C.Counter(e['kind'] for e in d['giftEntries'])))
  bad('geri alınan ödeme kalanı düşürür',[x['before']-x['after'] for x in d['restored']],[x['amount'] for x in d['restored']]);print('geri alma',len(d['restored']),[x['kind'] for x in d['restored']])
