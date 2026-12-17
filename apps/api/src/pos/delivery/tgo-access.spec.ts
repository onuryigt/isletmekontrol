import { tgoAccess } from './tgo-stage';

const scope={accountId:'acct',branchId:'branch'};
const row={...scope,supplierId:'15',storeId:'153',agent:'PosLab',executor:'test@example.invalid',key:'stage-only',secret:'fake'};
const env={NODE_ENV:'test',TGO_STAGE_READ:'1',TGO_STAGE_BINDINGS:JSON.stringify([row])};

describe('Test mağazası yapılandırma tanısı',()=>{
  it.each([
    [{POS_DEMO:'local'},'LOCAL_ONLY'], [{POS_MAC_DEMO:'1'},'LOCAL_ONLY'],
    [{NODE_ENV:'production'},'DISABLED'], [{TGO_STAGE_READ:'0'},'DISABLED'],
    [{TGO_STAGE_BINDINGS:'['},'INVALID'], [{TGO_STAGE_BINDINGS:'[null]'},'INVALID'],
    [{TGO_STAGE_BINDINGS:'[]'},'UNBOUND'],
    [{TGO_STAGE_BINDINGS:JSON.stringify([row,{...row,branchId:'BRANCH',storeId:'155'}])},'CONFLICT'],
    [{TGO_STAGE_BINDINGS:JSON.stringify([row,{...row,accountId:'other'}])},'CONFLICT'],
    [{},'READY'],
  ] as const)('yalnız güvenli durumu döndürür %#',(patch,expected)=>{
    expect(tgoAccess(scope,{...env,...patch})).toBe(expected);
  });
});
