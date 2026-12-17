import {FieldTrials} from './FieldTrials';
import { Alert, Box, Button, Card, Checkbox, Chip, FormControlLabel, LinearProgress, Stack, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime } from '../../../lib/format';
import { can, type PermissionKey } from '../../../lib/permissions';
import { POS_PATHS, type PosUnitBranch } from '../../../lib/posPanel';
import { useAccess, useSession } from '../../../lib/session';
import { POS6_PATHS } from '../../pos/pos6Routes';
import { BranchPicker, NoUnits, usePosBranch } from './common';
import { SetupGuide } from './SetupGuide';
import { DeliveryGrant } from './DeliveryGrant';
import { LegacyCustomers } from './LegacyCustomers';

type Check = {
  key: string;
  title: string;
  status: 'configured' | 'missing' | 'blocked' | 'optional';
  detail: string;
  required: boolean;
};
type Readiness = {
  branchId: string;
  businessId: string;
  checkedAt: string;
  readyForTrial: boolean;
  readyForLive: false;
  checks: Check[];
};
const statuses = { configured: 'Tanımlı', missing: 'Eksik', blocked: 'Engel var', optional: 'İsteğe bağlı' };
const tests = [
  'Ürün fiyatı, KDV ve QR menü açıklamasını karşılaştırdım.',
  'Deneme kasasında personel PIN’i ile oturum açtım.',
  'Bir ürün ekledim, not yazdım ve mutfaktaki satırı kontrol ettim.',
  'Örnek tahsilatı raporda bir kez gördüm. İade sonrası net tutarı doğruladım.',
];
type Step = {
  slug: string;
  title: string;
  keys: string[];
  help: string;
  links: [string, string, PermissionKey?][];
};

function steps(b: PosUnitBranch): Step[] {
  const branch = '?sube=' + encodeURIComponent(b.id);
  const unit = '?isletme=' + encodeURIComponent(b.businessId);
  const delivery = '/panel/satis-ekrani/paket/';
  return [
    {
      slug: 'isletme', title: 'İşletme ve şube', keys: ['business'],
      help: 'İşletme adını, şubeyi, saat dilimini ve çalışma saatlerini kontrol edin. Her işlemden önce seçili şubenin doğru olduğuna bakın.',
      links: [['İşletmeler', '/panel/isletmeler', 'BUSINESS_VIEW'], ['Şubeler', '/panel/subeler', 'BRANCH_VIEW']],
    },
    {
      slug: 'aktarim', title: 'Eski kasadan geçiş', keys: ['migration', 'customers'],
      help: 'GoPOS için Kasa bağla ekranında şube anahtarını, storeGoId değerini ve kapanmış tek günü seçin. Önce önizlemeyi kontrol edin. Aktarılan satışlar rapora girer. Gün sonu tutmazsa devam etmeyin. Müşteri dosyasını ayrıca önizleyin.',
      links: [['Kasa bağla', '/panel/kasa-merkezi'+branch+'&aktar=gopos', 'POS_HUB_MANAGE'], ['Mutabakat', '/panel/kasa-merkezi'+branch+'&sekme=mutabakat', 'POS_HUB_MANAGE'],
        ['Aktarım günlüğü', '/panel/kasa-merkezi'+branch+'&sekme=olaylar', 'POS_HUB_MANAGE']],
    },
    {
      slug: 'menu', title: 'Menü ve fiyatlar', keys: ['catalog', 'ai', 'qr', 'floor'],
      help: 'Asistanda ürünlerinizi ekleyin. Yapay zekâ kapalıysa elle giriş yapabilirsiniz. QR menü için ürün görünürlüğünü, masa servisi için salonu kontrol edin.',
      links: [['Menü asistanı', POS_PATHS.catalog+unit+'&kurulum=1&sube='+encodeURIComponent(b.id)], ['Katalog', POS_PATHS.catalog+unit],
        ['QR menü', delivery+'menu'+branch], ['Salon ve masalar', POS_PATHS.floor+branch]],
    },
    {
      slug: 'ekip', title: 'Personel ve terminal', keys: ['staff', 'terminals'],
      help: 'Satış ve tahsilat yetkisi olan her personele ayrı PIN tanımlayın. Deneme terminali oluşturun ve eşleme kodunu o cihazda girin. Süresi dolmuş kodu yenileyin. Çalışan bir kasanın bağlantısını kaldırmayın.',
      links: [['Kişiler', '/panel/kisiler', 'MEMBER_VIEW'], ['Terminal ve PIN', POS_PATHS.terminals+branch], ['Cihaz profilleri', POS_PATHS.settings+unit]],
    },
    {
      slug: 'cihazlar', title: 'Ödeme ve cihazlar', keys: ['payments', 'printers', 'fiscal', 'caller'],
      help: 'Nakit ödeme yöntemini ve mutfak yönlendirmesini seçin. Deneme yazıcısındaki çıktıyı fiziksel olarak doğrulayın. Android için teslimat ayarlarında telefon siparişini açın, ayrı test telefonunu eşleyin. ÖKC ve banka onayı gerektiren işlemleri gerçek cihazda başlatmayın.',
      links: [['Ödeme yöntemleri', POS_PATHS.paymentMethods+unit], ['Yazıcılar', POS6_PATHS.printers+branch], ['Mutfak istasyonları', POS6_PATHS.stations+branch],
        ['Yazdırma kuyruğu', POS6_PATHS.printQueue+branch], ['ÖKC', '/panel/satis-ekrani/mali'+branch], ['Caller ID', delivery+'ayarlar'+branch]],
    },
    {
      slug: 'paket', title: 'Paket ve kurye', keys: ['YEMEKSEPETI','GETIR','MIGROS','TRENDYOL','courier'],
      help: 'Yalnız kullandığınız kanalları seçin. Test mağazasını ve ürün kodlarını eşleyin. Fiyat farkında kanal fiyatını düzeltin. Eski kasa çalışırken canlı mağazayı bağlamayın ve otomatik kabul açmayın.',
      links: [['Platform ve kurye ayarları', delivery+'ayarlar'+branch], ['Kanal fiyatları', delivery+'fiyatlar'+branch], ['Paket siparişler', delivery+'siparisler'+branch]],
    },
    {
      slug: 'prova', title: 'Kasa provası', keys: [],
      help: 'Yalnızca izole deneme hesabı ve örnek verilerle çalışın. Kasa bağlantısı cihazdaki eşlemeyi kullanır. Şube adını doğrulamadan sipariş veya ödeme girmeyin.',
      links: [['Satış ekranını önizle', POS_PATHS.catalog+unit+'&gorunum=onizleme'], ['Kasayı aç', POS_PATHS.screen, 'POS_SELL'],
        ['Kasa ve gün sonu', '/panel/satis-ekrani/kasa'+branch, 'POS_REPORTS_VIEW'], ['İşlem günlüğü', POS_PATHS.opsLog+branch]],
    },
  ];
}

export default function PosSetupCenter() {
  const { units, branch, setBranchId } = usePosBranch();
  const [params, navigate] = useSearchParams();
  const { accountId } = useSession();
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  if (!branch) return <NoUnits />;
  return <>
    <PageHeader title="Kurulum ve test" subtitle={branch.businessName + ' · ' + branch.name}
      action={<BranchPicker branches={units.branches} value={branch.id} onChange={id => {
        setBranchId(id);
        navigate({sube:id}, {replace:true});
      }} />} />
    <Center key={accountId+':'+branch.id} branch={branch} slug={params.get('adim')} go={adim => navigate({sube:branch.id, adim}, {replace:true})} />
  </>;
}

function Center({branch,slug,go}: {branch:PosUnitBranch;slug:string|null;go:(slug:string)=>void}) {
  const {api,accountId,user} = useSession();
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const {data:access} = useAccess();
  const query = useQuery({
    queryKey:['pos-readiness',accountId,branch.id],
    queryFn:() => api.get<Readiness>('/pos/onboarding/'+branch.id+'/readiness'),
    retry:false, staleTime:0, refetchOnWindowFocus:true,
  });
  const markKey = ['pos-rehearsal-v1', accountId, user?.id, branch.id].join(':');
  const [marks,setMarks] = useState<boolean[]>(() => {
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(markKey) ?? '[]');
      if (Array.isArray(saved)) return tests.map((_,i) => saved[i] === true);
    } catch { /* Keep this page usable without browser storage. */ }
    return [];
  });
  function updateMarks(next:boolean[]) {
    setMarks(next);
    try { sessionStorage.setItem(markKey,JSON.stringify(next)); } catch { /* in memory only */ }
  }
  if (query.isPending) return <Loading label="Şube ayarları kontrol ediliyor" />;
  const r = query.data;
  const refresh = <Button startIcon={<RefreshIcon />} onClick={() => void query.refetch()} disabled={query.isFetching}>
    {query.isFetching ? 'Kontrol ediliyor' : 'Yeniden kontrol et'}</Button>;
  if (query.isError || !r || r.branchId !== branch.id || r.businessId !== branch.businessId)
    return <Stack spacing={1}><ErrorAlert error={query.error}/><Alert severity="warning">Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.</Alert>{refresh}</Stack>;
  const required = r.checks.filter(c => c.required);
  const done = required.filter(c => c.status === 'configured').length;
  const blocked = r.checks.filter(c => c.status === 'blocked');
  const trial = r.readyForTrial && done === required.length && done > 0;
  const list = steps(branch);
  const current = list.find(s => s.slug === slug) ?? list[0];
  const index = list.indexOf(current);
  const links = current.links.filter(([, ,permission]) => !permission || can(access,permission));
  const stageChecks = (s:Step) => r.checks.filter(c => s.keys.includes(c.key));
  const nextProblem = list.find(s => stageChecks(s).some(c => c.required && c.status !== 'configured'));
  const time = fmtDateTime(r.checkedAt);
  function report(data:Readiness) {
    const content = [
      branch.businessName+' · '+branch.name, time, 'Ayar kontrolü. Canlı satış onayı verilmedi.',
      ...data.checks.map(c => [c.title,statuses[c.status],c.detail].join(' — ')),
      '', 'Kullanıcı gözlemleri', ...tests.map((t,i) => (marks[i]?'[x] ':'[ ] ')+t),
    ].join('\n');
    saveBlob(new Blob(['\ufeff',content],{type:'text/plain;charset=utf-8'}),'kurulum-kontrolu.txt');
  }
  return <Stack spacing={2}>
    <SetupGuide branchId={branch.id} checks={r.checks} steps={list} trial={trial} go={step => {
      go(step);
      requestAnimationFrame(() => {
        stepHeading.current?.focus({ preventScroll: true });
        stepHeading.current?.scrollIntoView?.({ block: 'start' });
      });
    }} />
    <Card sx={{p:2}}>
      <Stack direction={{xs:'column',sm:'row'}} alignItems={{sm:'center'}} justifyContent="space-between" gap={1}>
        <Box aria-live="polite">
          <Typography variant="h6">{trial ? 'Temel kasa ayarları tamam' : 'Temel kasa ayarları'} · {done}/{required.length}</Typography>
          <Typography color="text.secondary" variant="body2">Son kontrol {time} · Yalnızca kayıtlı ayarlar okunur.</Typography>
        </Box>
        <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
          {refresh}
          <Button variant="contained" onClick={() => go(nextProblem?.slug ?? 'prova')}>{nextProblem ? 'İlk eksiğe git' : 'Provaya geç'}</Button>
        </Stack>
      </Stack>
      <LinearProgress aria-label="Temel kasa ayarları" variant="determinate" value={required.length ? done/required.length*100 : 0} sx={{mt:2,height:6,borderRadius:5}} />
    </Card>
    <Alert severity={blocked.length?'warning':'info'}>
      Canlı satış onayı yok. Bu kontrol cihaz veya sağlayıcı testi yapmaz.
      {blocked.length > 0 && ' Doğrulama bekleyenler — '+blocked.map(c=>c.title).join(', ')+'.'}
    </Alert>
    <Box sx={{display:'grid',gridTemplateColumns:{xs:'minmax(0,1fr)',md:'252px minmax(0,1fr)'},gap:2,alignItems:'start'}}>
      <Card component="nav" aria-label="Kurulum adımları" sx={{p:1,display:'flex',gap:.5,flexDirection:{xs:'row',md:'column'},overflowX:'auto'}}>
        {list.map((step,i) => {
          const checks = stageChecks(step);
          const ok = checks.length > 0 && checks.every(c=>c.status==='configured');
          return <Button key={step.slug} aria-current={current===step?'step':undefined} onClick={() => go(step.slug)}
            color={current===step?'primary':'inherit'} sx={{minHeight:46,flexShrink:0,whiteSpace:'nowrap',justifyContent:'flex-start',bgcolor:current===step?'action.selected':undefined}}>
            {i+1}. {step.title}{ok && <CheckCircleOutline sx={{ml:1,fontSize:18}} color="success"/>}
          </Button>;
        })}
      </Card>
      <Stack spacing={2}>
        <Card sx={{p:{xs:2,sm:3}}}>
          <Typography variant="h6" component="h2" ref={stepHeading} tabIndex={-1} sx={{scrollMarginTop:100}}>{current.title}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{my:1}}>{current.help}</Typography>
          {stageChecks(current).map(c => <Box key={c.key} sx={{py:1.5,borderTop:1,borderColor:'divider'}}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Typography fontWeight={600}>{c.title}</Typography>
              <Chip size="small" label={statuses[c.status]} color={c.status==='configured'?'success':c.status==='optional'?'default':'warning'} variant="outlined" />
            </Stack>
            <Typography variant="body2" sx={{mt:.5}}>{c.detail}</Typography>
          </Box>)}
          {current.slug==='aktarim' && !can(access,'POS_HUB_MANAGE') && <Alert severity="info">Satış geçmişi için Kasa bağlantı merkezi yetkisi gerekiyor.</Alert>}
          <Stack direction="row" flexWrap="wrap" gap={1} useFlexGap sx={{mt:2}}>
            {links.map(([name,url])=><Button key={url} component={Link} to={url} variant="outlined">{name}</Button>)}
          </Stack>
          {!links.length && <Typography variant="body2">Düzenleme için ilgili panel yetkileri gerekiyor.</Typography>}
        </Card>
        {current.slug==='paket' && <DeliveryGrant branch={branch} />}
        {current.slug==='aktarim' && <LegacyCustomers branches={[branch]} />}
        {current.slug==='prova' && <FieldTrials branch={branch}/>}
        {current.slug==='prova' && <Card sx={{p:2}}>
          <Typography variant="h6" component="h3">Hızlı prova notları</Typography>
          <Typography variant="body2">İşaretler bu sekmede tutulur. Sekmeyi kapatmadan önce raporu indirin.</Typography>
          <Stack spacing={1} sx={{my:2}}>
            {tests.map((t,i)=><FormControlLabel key={t} control={<Checkbox checked={!!marks[i]} onChange={e=>{
              const next=marks.slice(); next[i]=e.target.checked; updateMarks(next);
            }}/>} label={t}/>)}
          </Stack>
          <Button variant="outlined" onClick={()=>report(r)}>Kontrol raporunu indir</Button>
          <Button disabled={!marks.some(Boolean)} onClick={()=>updateMarks([])}>İşaretleri temizle</Button>
        </Card>}
        <Stack direction="row" justifyContent="space-between">
          <Button disabled={!index} onClick={()=>go(list[index-1].slug)}>Önceki adım</Button>
          {index < list.length-1 && <Button variant="contained" onClick={()=>go(list[index+1].slug)}>Sonraki adım</Button>}
        </Stack>
      </Stack>
    </Box>
  </Stack>;
}
