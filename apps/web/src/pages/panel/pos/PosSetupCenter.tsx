import { SetupProgress } from './SetupProgress';
import {ChannelLab} from './ChannelLab';
import {FieldTrials} from './FieldTrials';
import { Alert, Box, Button, Card, Checkbox, Chip, FormControlLabel, LinearProgress, Stack, Typography } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutline';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';

import { ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { fmtDateTime } from '../../../lib/format';
import { can, type PermissionKey } from '../../../lib/permissions';
import { readSharedBranch, writeSharedBranch } from '../../../lib/sharedBranch';
import { POS_PATHS, type PosUnitBranch, usePosUnits } from '../../../lib/posPanel';
import { useAccess, useSession } from '../../../lib/session';
import { POS6_PATHS } from '../../pos/pos6Routes';
import { OpeningReturn, type OpeningOrigin, useOpeningOrigin } from '../OpeningReturn';
import { BranchPicker, NoUnits } from './common';
import { RehearsalLauncher } from './RehearsalLauncher';
import { SetupGuide } from './SetupGuide';
import { DeliveryGrant } from './DeliveryGrant';
import { LegacyCustomers } from './LegacyCustomers';
import { t as translate, tx } from '../../../i18n';

type Check = {
  key: string;
  title: string;
  status: 'configured' | 'missing' | 'blocked' | 'optional';
  detail: string;
  required: boolean;
  marketPaused?: true;
};
type Readiness = {
  branchId: string;
  businessId: string;
  checkedAt: string;
  readyForTrial: boolean;
  readyForLive: false;
  checks: Check[];
};
const statuses = { configured: tx('Tanımlı'), missing: tx('Eksik'), blocked: tx('Engel var'), optional: tx('İsteğe bağlı') };
const core = ['business', 'catalog', 'staff', 'terminals', 'payments'];
function validReadiness(r: Readiness | undefined, branch: PosUnitBranch): r is Readiness {
  if (!r || r.branchId !== branch.id || r.businessId !== branch.businessId || r.readyForLive !== false ||
    typeof r.readyForTrial !== 'boolean' || typeof r.checkedAt !== 'string' || !Number.isFinite(Date.parse(r.checkedAt)) ||
    !Array.isArray(r.checks)) return false;
  const seen = new Set<string>();
  return r.checks.every(c => {
    if (!c || typeof c.key !== 'string' || !c.key.trim() || seen.has(c.key) || typeof c.title !== 'string' ||
      typeof c.detail !== 'string' || typeof c.required !== 'boolean' || typeof c.status !== 'string' ||
      !Object.hasOwn(statuses, c.status) || (c.marketPaused && c.status !== 'blocked')) return false;
    seen.add(c.key);
    return true;
  });
}
function ready(r: Readiness) {
  return r.readyForTrial && core.every(key => r.checks.some(c => c.key === key && c.required)) &&
    r.checks.every(c => !c.required || c.status === 'configured');
}
const tests = [
  tx('Ürün fiyatı, KDV ve QR menü açıklamasını karşılaştırdım.'),
  tx('Deneme kasasında personel PIN’i ile oturum açtım.'),
  tx('Bir ürün ekledim, not yazdım ve mutfaktaki satırı kontrol ettim.'),
  tx('Örnek tahsilatı raporda bir kez gördüm. İade sonrası net tutarı doğruladım.'),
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
      slug: 'isletme', title: translate('İşletme ve şube'), keys: ['business'],
      help: translate('İşletme adını, şubeyi, saat dilimini ve çalışma saatlerini kontrol edin. Her işlemden önce seçili şubenin doğru olduğuna bakın.'),
      links: [[translate('İşletmeler'), '/panel/isletmeler', 'BUSINESS_VIEW'], [translate('Şubeler'), '/panel/subeler', 'BRANCH_VIEW']],
    },
    {
      slug: 'aktarim', title: translate('Eski kasadan geçiş'), keys: ['migration', 'customers'],
      help: translate('GoPOS için Kasa bağla ekranında şube anahtarını, storeGoId değerini ve kapanmış tek günü seçin. Önce önizlemeyi kontrol edin. Aktarılan satışlar rapora girer. Gün sonu tutmazsa devam etmeyin.'),
      links: [[translate('Kasa bağla'), '/panel/kasa-merkezi'+branch+'&aktar=gopos', 'POS_HUB_MANAGE'], [translate('Mutabakat'), '/panel/kasa-merkezi'+branch+'&sekme=mutabakat', 'POS_HUB_MANAGE'],
        [translate('Aktarım günlüğü'), '/panel/kasa-merkezi'+branch+'&sekme=olaylar', 'POS_HUB_MANAGE']],
    },
    {
      slug: 'menu', title: translate('Menü ve fiyatlar'), keys: ['catalog', 'ai', 'qr', 'floor'],
      help: translate('Asistanda ürünlerinizi ekleyin. Yapay zekâ kapalıysa elle giriş yapabilirsiniz. QR menü için ürün görünürlüğünü, masa servisi için salonu kontrol edin.'),
      links: [[translate('Menü asistanı'), POS_PATHS.catalog+unit+'&kurulum=1&sube='+encodeURIComponent(b.id)], [translate('Katalog'), POS_PATHS.catalog+unit+'&sube='+encodeURIComponent(b.id)],
        [translate('QR menü'), delivery+'menu'+branch], [translate('Salon ve masalar'), POS_PATHS.floor+branch]],
    },
    {
      slug: 'ekip', title: translate('Personel ve terminal'), keys: ['staff', 'terminals'],
      help: translate('Satış ve tahsilat yetkisi olan her personele ayrı PIN tanımlayın. Deneme terminali oluşturun ve eşleme kodunu o cihazda girin. Süresi dolmuş kodu yenileyin. Çalışan bir kasanın bağlantısını kaldırmayın.'),
      links: [[translate('Kişiler'), '/panel/kisiler', 'MEMBER_VIEW'], [translate('Terminal ve PIN'), POS_PATHS.terminals+branch], [translate('Cihaz profilleri'), POS_PATHS.settings+unit]],
    },
    {
      slug: 'cihazlar', title: translate('Ödeme ve cihazlar'), keys: ['payments', 'printers', 'fiscal', 'caller'],
      help: translate('Nakit ödeme yöntemini ve mutfak yönlendirmesini seçin. Deneme yazıcısındaki çıktıyı fiziksel olarak doğrulayın. Android için teslimat ayarlarında telefon siparişini açın, ayrı test telefonunu eşleyin. ÖKC ve banka onayı gerektiren işlemleri gerçek cihazda başlatmayın.'),
      links: [[translate('Ödeme yöntemleri'), POS_PATHS.paymentMethods+unit], [translate('Yazıcılar'), POS6_PATHS.printers+branch], [translate('Mutfak istasyonları'), POS6_PATHS.stations+branch],
        [translate('Yazdırma kuyruğu'), POS6_PATHS.printQueue+branch], [translate('ÖKC'), '/panel/satis-ekrani/mali'+branch], ['Caller ID', delivery+'ayarlar'+branch]],
    },
    {
      slug: 'paket', title: translate('Paket ve kurye'), keys: ['YEMEKSEPETI','GETIR','MIGROS','TRENDYOL','courier'],
      help: translate('Yalnız kullandığınız kanalları seçin. Test mağazasını ve ürün kodlarını eşleyin. Fiyat farkında kanal fiyatını düzeltin. Eski kasa çalışırken canlı mağazayı bağlamayın ve otomatik kabul açmayın.'),
      links: [[translate('Platform ve kurye ayarları'), delivery+'ayarlar'+branch], [translate('Kanal fiyatları'), delivery+'fiyatlar'+branch], [translate('Paket siparişler'), delivery+'siparisler'+branch]],
    },
    {
      slug: 'prova', title: translate('Kasa provası'), keys: [],
      help: translate('Yalnızca izole deneme hesabı ve örnek verilerle çalışın. Kasa bağlantısı cihazdaki eşlemeyi kullanır. Şube adını doğrulamadan sipariş veya ödeme girmeyin.'),
      links: [[translate('Satış ekranını önizle'), POS_PATHS.catalog+unit+'&gorunum=onizleme&sube='+encodeURIComponent(b.id)],
        [translate('Kasa ve gün sonu'), '/panel/satis-ekrani/kasa'+branch, 'POS_REPORTS_VIEW'], [translate('İşlem günlüğü'), POS_PATHS.opsLog+branch]],
    },
  ];
}

export default function PosSetupCenter() {
  const origin = useOpeningOrigin();
  const units = usePosUnits();
  const [params, navigate] = useSearchParams();
  const { accountId, user } = useSession();
  if (units.query.isPending) return <Loading />;
  if (units.query.isError) return <ErrorAlert error={units.query.error} />;
  const branches = units.branches;
  if (!branches.length) return <NoUnits />;
  const ids = params.getAll('sube');
  // Pin an implicit choice in the URL so a permissions refresh cannot move the
  // open wizard to a different branch. Never reinterpret an invalid deep link.
  const id = ids.length ? ids[0] : readSharedBranch(accountId) || (branches.length === 1 ? branches[0].id : '');
  const branch = ids.length > 1 ? undefined : branches.find(b => b.id === id);
  function choose(next:string) {
    writeSharedBranch(accountId,next);
    const requestedStep = !ids.length && !id ? params.get('adim') : null;
    navigate({sube:next, ...(requestedStep ? {adim:requestedStep} : {})}, {replace:true});
  }
  if (!branch) return <Stack spacing={2}>
    <PageHeader title={translate('Kurulum ve test')} subtitle={translate('Kurulum yapacağınız şubeyi seçin.')} />
    {(ids.length > 0 || id) && <Alert severity="warning">{translate('Seçili şube doğrulanamadı. Şubeyi yeniden seçin.')}</Alert>}
    {branches.length === 1
      ? <Button variant="outlined" onClick={()=>choose(branches[0].id)}>{branches[0].businessName} · {branches[0].name}</Button>
      : <BranchPicker branches={branches} value="" onChange={choose}/>}
  </Stack>;
  const source = origin?.opening.branchId === branch.id && origin.opening.businessId === branch.businessId ? origin : undefined;
  if (!ids.length) {
    const next = new URLSearchParams(params);
    next.set('sube',branch.id);
    return <Navigate replace to={{ search:next.toString() }} state={source} />;
  }
  return <>
    <OpeningReturn origin={source} />
    <PageHeader title={translate('Kurulum ve test')} subtitle={branch.businessName + ' · ' + branch.name}
      action={<BranchPicker branches={branches} value={branch.id} onChange={choose} />} />
    <Center key={[accountId,user?.id,branch.id].join(':')} branch={branch} source={source} slug={params.get('adim')} go={adim => navigate({sube:branch.id, adim}, {replace:true, state:source})} />
  </>;
}

function Center({branch,source,slug,go}: {branch:PosUnitBranch;source:OpeningOrigin;slug:string|null;go:(slug:string)=>void}) {
  const {api,accountId,user,view} = useSession();
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const {data:access} = useAccess();
  const query = useQuery({
    queryKey:['pos-readiness',accountId,branch.id,user?.id,!!view],
    queryFn:() => api.get<Readiness>('/pos/onboarding/'+branch.id+'/readiness'),
    retry:false, staleTime:0, refetchOnWindowFocus:true,
  });
  useEffect(() => {
    if (slug==='prova' && query.data && window.location.hash==='#sube-saha-testleri')
      document.getElementById('sube-saha-testleri')?.scrollIntoView?.({block:'start'});
  },[slug,query.data?.branchId]);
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
  if (query.isPending) return <Loading label={translate('Şube ayarları kontrol ediliyor')} />;
  const r = query.data;
  const refresh = <Button startIcon={<RefreshIcon />} onClick={() => void query.refetch()} disabled={query.isFetching}>
    {query.isFetching ? translate('Kontrol ediliyor') : translate('Yeniden kontrol et')}</Button>;
  if (query.isError || !validReadiness(r,branch))
    return <Stack spacing={1}><ErrorAlert error={query.error}/><Alert severity="warning">{translate('Şube bilgileri doğrulanamadı. Bağlantıyı ve yetkinizi kontrol edin.')}</Alert>{refresh}</Stack>;
  const required = r.checks.filter(c => c.required);
  const done = required.filter(c => c.status === 'configured').length;
  const blocked = r.checks.filter(c => c.status === 'blocked');
  const complete = core.every(key => required.some(c => c.key === key));
  const trial = ready(r);
  const refreshTrial = async () => {
    const { data, isError } = await query.refetch();
    if (isError || !validReadiness(data, branch)) return { ready:false, tables:false };
    return { ready:ready(data), tables:data.checks.some(c=>c.key==='floor' && c.status==='configured') };
  };
  const list = steps(branch);
  const current = list.find(s => s.slug === slug) ?? list[0];
  const index = list.indexOf(current);
  const links = current.links.filter(([, ,permission]) => !permission || can(access,permission));
  const stageChecks = (s:Step) => r.checks.filter(c => s.keys.includes(c.key));
  const paused = stageChecks(current).filter(c=>c.marketPaused);
  const customersPaused = paused.some(c=>c.key==='customers');
  const nextProblem = list.find(s => stageChecks(s).some(c => c.required && c.status !== 'configured'));
  const time = fmtDateTime(r.checkedAt);
  function openStep(step: string) {
    go(step);
    requestAnimationFrame(() => {
      stepHeading.current?.focus({ preventScroll: true });
      stepHeading.current?.scrollIntoView?.({ block: 'start' });
    });
  }
  function report(data:Readiness) {
    const content = [
      branch.businessName+' · '+branch.name, time, translate('Ayar kontrolü. Canlı satış onayı verilmedi.'),
      ...data.checks.map(c => [c.title,translate(statuses[c.status]),c.detail].join(' — ')),
      '', translate('Kullanıcı gözlemleri'), ...tests.map((t,i) => (marks[i]?'[x] ':'[ ] ')+translate(t)),
    ].join('\n');
    saveBlob(new Blob(['\ufeff',content],{type:'text/plain;charset=utf-8'}),'kurulum-kontrolu.txt');
  }
  return <Stack spacing={2}>
    <SetupProgress branch={branch} go={openStep} />
    <SetupGuide branchId={branch.id} checks={r.checks} steps={list} trial={trial} go={openStep} />
    <Card data-tour="pos-kurulum-durum" sx={{p:2}}>
      <Stack direction={{xs:'column',sm:'row'}} alignItems={{sm:'center'}} justifyContent="space-between" gap={1}>
        <Box aria-live="polite">
          <Typography variant="h6">{trial ? translate('Temel kasa ayarları tamam') : translate('Temel kasa ayarları')}{complete && ' · '+done+'/'+required.length}</Typography>
          <Typography color="text.secondary" variant="body2">{translate('Son kontrol {saat} · Yalnızca kayıtlı ayarlar okunur.', { saat: time })}</Typography>
        </Box>
        <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
          {refresh}
          {(nextProblem || trial) && <Button variant="contained" disabled={query.isFetching} onClick={() => go(nextProblem?.slug ?? 'prova')}>{nextProblem ? translate('İlk eksiğe git') : translate('Provaya geç')}</Button>}
        </Stack>
      </Stack>
      {!trial && (!complete || done === required.length)
        ? <Alert severity="warning" sx={{mt:1}}>{translate('Temel ayarların tümü doğrulanamadı. Provadan önce yeniden kontrol edin.')}</Alert>
        : <LinearProgress aria-label={translate('Temel kasa ayarları')} variant="determinate" value={done/required.length*100} sx={{mt:2,height:6,borderRadius:5}} />}
    </Card>
    <Alert severity={blocked.length?'warning':'info'}>
      {translate('Canlı satış onayı yok. Bu kontrol cihaz veya sağlayıcı testi yapmaz.')}
      {blocked.length > 0 && translate(' Doğrulama bekleyenler — ')+blocked.map(c=>c.title).join(', ')+'.'}
    </Alert>
    <Box sx={{display:'grid',gridTemplateColumns:{xs:'minmax(0,1fr)',md:'252px minmax(0,1fr)'},gap:2,alignItems:'start'}}>
      <Card data-tour="pos-kurulum-adimlar" component="nav" aria-label={translate('Kurulum adımları')} sx={{p:1,display:'flex',gap:.5,flexDirection:{xs:'row',md:'column'},overflowX:'auto'}}>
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
        <Card data-tour="pos-kurulum-adim" sx={{p:{xs:2,sm:3}}}>
          <Typography variant="h6" component="h2" ref={stepHeading} tabIndex={-1} sx={{scrollMarginTop:100}}>{current.title}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{my:1}}>{current.help}</Typography>
          {stageChecks(current).map(c => <Box key={c.key} sx={{py:1.5,borderTop:1,borderColor:'divider'}}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Typography fontWeight={600}>{c.title}</Typography>
              <Chip size="small" label={translate(statuses[c.status])} color={c.status==='configured'?'success':c.status==='optional'?'default':'warning'} variant="outlined" />
            </Stack>
            <Typography variant="body2" sx={{mt:.5}}>{c.detail}</Typography>
          </Box>)}
          {paused.length>0 && <Alert severity="warning">
            {translate('Market’te duraklatıldı · {liste}', { liste: paused.map(c=>c.title).join(', ') })}
            {can(access,'ACCOUNT_MANAGE') ? <Box sx={{mt:1}}>
              <Button component={Link} to={'/panel/market?sube='+encodeURIComponent(branch.id)} variant="outlined">{translate('Şube Market’ini aç')}</Button>
            </Box> : translate(' · Devam etmek için hesap yöneticinize başvurun.')}
          </Alert>}
          {current.slug==='aktarim' && !can(access,'POS_HUB_MANAGE') && <Alert severity="info">{translate('Satış geçmişi için Kasa bağlantı merkezi yetkisi gerekiyor.')}</Alert>}
          <Stack direction="row" flexWrap="wrap" gap={1} useFlexGap sx={{mt:2}}>
            {links.map(([name,url])=><Button key={url} component={Link} to={url} state={source} variant="outlined">{name}</Button>)}
          </Stack>
          {current.slug==='prova' && !trial && <Alert severity="info" sx={{ mt: 2 }}>{translate('Kasa provası için önce temel ayarları tamamlayın. Saha testlerini aşağıdan inceleyebilirsiniz.')}</Alert>}
          {current.slug==='prova' && trial && can(access,'POS_SELL') && !view && <RehearsalLauncher branch={branch} refresh={refreshTrial} />}
          {!links.length && <Typography variant="body2">{translate('Düzenleme için ilgili panel yetkileri gerekiyor.')}</Typography>}
        </Card>
        {current.slug==='paket' && <DeliveryGrant branch={branch} />}
        {current.slug==='aktarim' && !customersPaused && <LegacyCustomers branches={[branch]} />}
        {(current.slug==='paket'||current.slug==='prova') && <ChannelLab key={branch.id} branch={branch}/>}
        {current.slug==='prova' && <div id="sube-saha-testleri"><FieldTrials branch={branch}/></div>}
        {current.slug==='prova' && !view && <Card sx={{p:2}}>
          <Typography variant="h6" component="h3">{translate('Hızlı prova notları')}</Typography>
          <Typography variant="body2">{translate('İşaretler bu sekmede tutulur. Sekmeyi kapatmadan önce raporu indirin.')}</Typography>
          <Stack spacing={1} sx={{my:2}}>
            {tests.map((t,i)=><FormControlLabel key={t} control={<Checkbox checked={!!marks[i]} onChange={e=>{
              const next=marks.slice(); next[i]=e.target.checked; updateMarks(next);
            }}/>} label={translate(t)}/>)}
          </Stack>
          <Button variant="outlined" onClick={()=>report(r)}>{translate('Kontrol raporunu indir')}</Button>
          <Button disabled={!marks.some(Boolean)} onClick={()=>updateMarks([])}>{translate('İşaretleri temizle')}</Button>
        </Card>}
        <Stack direction="row" justifyContent="space-between">
          <Button disabled={!index} onClick={()=>go(list[index-1].slug)}>{translate('Önceki adım')}</Button>
          {index < list.length-1 && <Button variant="contained" onClick={()=>go(list[index+1].slug)}>{translate('Sonraki adım')}</Button>}
        </Stack>
      </Stack>
    </Box>
  </Stack>;
}
