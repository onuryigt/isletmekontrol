import json,sys,collections as C
d=json.load(open(sys.argv[1]));A={k:v['b'] for k,v in d['api'].items()}
print('red',d['red'])
S={s['id']:s for s in d['sales']};done=[s for s in d['sales'] if s['status']=='COMPLETED']
g=sum(s['total'] for s in done if s['type']=='SALE');r=sum(abs(s['total']) for s in done if s['type']=='RETURN')
T=d['T'];paid=[t for t in T if t['status']=='PAID']
up=lambda t:sum(p['amount'] for p in t['payments'] if p.get('kind')=='UNPAID' and p.get('status') not in('VOIDED','FAILED','DECLINED'))
U=sum(up(t) for t in paid);Tg=sum(t['total'] for t in paid)-U;Tr=sum(t['refundedTotal'] for t in paid)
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
bad('kalem toplam',sum(v[0] for v in it.values()),g-r-svc);bad('sell tutar',sl['revenue'],g-r);bad('sell adet',sl['quantity'],sum(v[1] for v in it.values()))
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
bad('indirim',(L['discount'],A['branches']['totals']['discount'],A['summary']['totals']['discount'],sl['discount']),(sum(t['discountTotal'] for t in paid),)*4)
bad('ikram',(L['treat'],A['treats']['totals']['value'],sl['treatValue']),(sum(t['treatTotal'] for t in paid)+U,)*3)
bad('bahşiş',L['tip'],sum(t['tipTotal'] for t in paid))
bad('zayi',(L['waste'],A['branches']['totals']['waste'],sl['wasteValue']),(sum(w['total'] for w in A['x']['waste']),)*3)
bad('iptal',(L['cancelled'],A['branches']['totals']['cancelled']),(sum(t['total'] for t in T if t['status']=='CANCELLED'),)*2)
print('x',[(c['label'],c['value']) for c in A['x']['cards']]);print('x yön',A['x']['methods'],A['x']['paymentBreakdown']['rows']); print('q',q)
print('açık',len([t for t in T if t['status'] not in('PAID','CANCELLED')]),'seçenek',A['options']['totals'], 'items',A['items'].get('totals'),[ (x['name'],x['value']) for x in A['items']['sections'][0]['rows']])
print('ort',A['branches']['totals']['avgBasket'],A['channels']['totals'].get('avg'),A['summary']['totals']['avgBasket'])
