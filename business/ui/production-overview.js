import {productionKpi,productionTable,productionProcess,preferredProductionBucket} from './production-presentation.js?v=20261124-layout';
import {esc,table,button} from './common.js';
import {loadProductionSnapshot,productionOverview,productionBucket,productionBasis} from './production-data.js?v=20261124-layout';
import {weeklyDate} from '../weekly-data.mjs';
import {loadProductionNotes,productionNoteCell,productionNoteProduct} from './production-notes.js?v=20261209-notes-session';
const labels={all:'전체 계획',active:'진행 중',ready:'납품준비·완료',overdue:'PND 경과 미완료',upcoming:'14일 내 PND 도래 미완료',unknown:'공정 확인 필요'};
const quantity=rows=>rows.reduce((n,r)=>n+(Number.isFinite(Number(r['수량']))?Number(r['수량']):0),0);
const owner=()=>window.hpmServerUser?JSON.stringify([window.hpmServerUser.id,window.hpmServerUser.role,window.hpmServerUser.authRevision]):null;
export function initProductionOverview(shared){
 const dashboard=document.createElement('section');dashboard.className='integrated-production';dashboard.dataset.productionOverview='';dashboard.setAttribute('aria-label','생산 일정 요약');
 const issueHeading=document.createElement('div');issueHeading.className='integrated-section-heading';issueHeading.innerHTML='<h2>공정 문제점 요약</h2><p>공정 문제점의 공정 PND·상태 기준입니다. 생산일정 PND 집계와 별도이며 아래 조회 조건은 문제점 영역에만 적용합니다.</p>';
 shared.querySelector('.dashboard-filters').before(dashboard,issueHeading);
 const home=document.createElement('section');home.className='home-production';home.dataset.homeProduction='';home.setAttribute('aria-label','생산 일정 우선 점검');
 const homeMetrics=document.querySelector('#homePage .home-metrics');homeMetrics.before(home);const legacyMetrics=homeMetrics;
 let part='part1',bucket='overdue',manual=false,page=0,homePage=0,filters={q:'',equipment:''},sequence=0,filterTimer=null;
 const states=new Map();const getState=()=>{if(!states.has(part))states.set(part,{snapshot:null,error:'',pending:false,request:0});return states.get(part);};
 const activeDashboard=()=>document.querySelector('#issuePage.active #dashboardPanel.active');
 function counts(model){const s=model.view.display.summary;return {all:s.total,active:s.active,ready:s.ready,overdue:model.priority.overdue.length,upcoming:model.priority.upcoming.length,unknown:model.priority.unknown.length};}
 function partSelect(attr){return `<label>생산 파트 <select ${attr}><option value="part1" ${part==='part1'?'selected':''}>1파트</option><option value="part2" ${part==='part2'?'selected':''}>2파트</option></select></label>`;}
 function notice(state){return state.error?`<p class="production-read-notice error" role="alert">조회 실패 · ${esc(state.error)}${state.snapshot?.state==='ready'?' · 아래는 마지막 정상 조회 자료입니다.':''} ${button('다시 조회','data-overview-refresh')}</p>`:state.pending?'<p class="production-read-notice" role="status">마지막 정상 반영자료 확인 중…</p>':'';}
 function homeOverdue(model){
  if(!model)return '';
  const rows=model.priority.overdue,size=10,last=Math.max(0,Math.ceil(rows.length/size)-1);
  homePage=Math.min(homePage,last);
  const slice=rows.slice(homePage*size,(homePage+1)*size);
  const rowMarkup=slice.map(({record,pnd,days})=>`<li>
    <dl><div><dt>야드 · 호선</dt><dd>${esc([record.Yard,record.HullNo].filter(Boolean).join(' / ')||'미기재')}</dd></div>
    <div><dt>제품 / 규격</dt><dd>${esc(productionNoteProduct(record)||'미기재')}${record['Work Order']?`<small>작업지시 ${esc(record['Work Order'])}</small>`:''}</dd></div>
    <div><dt>현재 공정</dt><dd>${productionProcess(record['현공정'],part)}</dd></div>
    <div><dt>PND · 경과일</dt><dd>${esc(pnd)}<small>${-days}일 경과</small></dd></div>
    <div><dt>비고</dt><dd>${productionNoteCell(record)}</dd></div></dl></li>`).join('');
  return `<section class="home-overdue" aria-label="PND 경과 미완료 대상"><div class="home-overdue-head">
    <h3>PND 경과 미완료 대상</h3><small>마지막 반영 자료 기준</small></div>
    ${rows.length?`<ul>${rowMarkup}</ul>`:'<p>경과 대상이 없습니다.</p>'}
    ${last?`<div class="overview-pages">${homePage?button('이전','data-home-overdue-page="-1"'):''}
    <span>${homePage*size+1}~${Math.min((homePage+1)*size,rows.length)} / ${rows.length}건</span>
    ${homePage<last?button('다음','data-home-overdue-page="1"'):''}</div>`:''}</section>`;
 }
 function renderHome(){
  const state=getState(),snapshot=state.snapshot,ready=snapshot?.state==='ready',model=ready?productionOverview(snapshot):null,values=model?counts(model):null;
  home.innerHTML=`<div class="home-production-head"><h2>생산 일정 우선 점검</h2>${partSelect('data-home-production-part')}${button('현황 대시보드','data-home-dashboard="all"')}</div><div class="production-basis">${snapshot?productionBasis(snapshot):'<span>'+ (state.error?'조회 실패':'생산자료 조회 대기')+'</span>'}</div>${notice(state)}<div class="home-production-metrics">${['overdue','upcoming','unknown'].map(key=>productionKpi({label:labels[key],value:'<span data-home-production-count="'+key+'">'+(values?values[key]:'—')+'</span>',foot:(part==='part1'?'1':'2')+'파트 전체',tone:key,className:'home-metric',attrs:'data-home-dashboard="'+key+'" '+(ready?'':'disabled')})).join('')}</div><p class="compact-scope">생산: 마지막 반영자료의 원본 행 기준. 아래 문제점 PND는 별도 기록입니다.</p><section class="home-support-summary" aria-label="공정 문제점·지원 일정"><h2>공정 문제점 · 지원 일정</h2><div data-legacy-home-metrics></div></section>`;
  home.querySelector('[data-legacy-home-metrics]').append(legacyMetrics);
  if(model){
    const metrics=home.querySelector('.home-production-metrics');
    metrics.querySelector('[data-home-dashboard="overdue"]').insertAdjacentHTML('afterend',homeOverdue(model));
    void loadProductionNotes(home,part,snapshot.record.id);
  }
 }
 function render(){
  const state=getState(),snapshot=state.snapshot,ready=snapshot?.state==='ready',model=ready?productionOverview(snapshot,filters):null,values=model?counts(model):null;
  const equipment=snapshot?[...new Set(productionOverview(snapshot).view.display.groups.map(g=>g.name))]:[];
  if(model&&!manual)bucket=preferredProductionBucket(model.priority);
  const rows=model?productionBucket(model,bucket):[],groups=model?.view.display.groups||[],max=Math.max(1,...groups.map(g=>g.total));page=Math.max(0,Math.min(page,Math.ceil(rows.length/10)-1));
  const pendingText=state.error?'조회 실패':snapshot?.state==='empty'?'자료 미반영':state.pending?'조회 중':'조회 대기';
  dashboard.dataset.part=part;dashboard.dataset.bucket=bucket;dashboard.dataset.importId=snapshot?.record?.id||'';dashboard.dataset.queryState=state.error?'error':snapshot?.state||'pending';
  const queryField=dashboard.querySelector('[data-overview-search]'),focused=queryField===dashboard.ownerDocument.activeElement,selectionStart=queryField?.selectionStart;
  dashboard.innerHTML=`<div class="production-overview-toolbar">${partSelect('data-overview-part')}${button('새로 조회','data-overview-refresh')}${button('생산일정 관리','data-open-production')}<span>생산 일정 · 저장된 자료 기준</span></div><div class="production-basis">${snapshot?productionBasis(snapshot,{queryTime:true}):'<span>'+pendingText+'</span>'}</div>${notice(state)}<div class="production-overview-filters"><label>생산자료 검색 <input type="search" data-overview-search value="${esc(filters.q)}" placeholder="야드·호선·제품"></label><label>장비 <select data-overview-equipment><option value="">전체</option>${equipment.map(v=>`<option ${v===filters.equipment?'selected':''}>${esc(v)}</option>`).join('')}</select></label>${button('생산 조건 해제','data-overview-clear')}<span>이 조건은 생산 영역에만 적용합니다.</span></div><div class="production-overview-cards">${Object.entries(labels).map(([key,label])=>productionKpi({label,value:values?values[key]:'—',valueAttrs:'data-overview-count="'+key+'"',unit:ready?'건':pendingText,foot:key==='all'&&model?'수량 '+quantity(model.view.records).toLocaleString('ko-KR')+'대':({active:'진행 중 공정',ready:'납품준비·완료 기준',overdue:'오늘 이전 PND',upcoming:'오늘 포함 14일',unknown:'공정 미기재·미분류'}[key]||''),tone:key,className:'production-overview-card',attrs:'data-production-card="'+key+'" aria-pressed="'+(bucket===key)+'" '+(ready?'':'disabled')})).join('')}</div><p class="compact-scope">${model?'한국 날짜 '+model.today+' · 원본 한 행 = 1건 · 수량 '+quantity(model.view.records).toLocaleString('ko-KR')+'대 별도 합계 · 날짜 확인 필요 '+model.priority.dates.length+'건. 경과는 오늘 이전, 도래는 오늘~13일 후입니다.':'생산자료를 반영한 뒤 건수를 표시합니다. 자료가 없거나 조회에 실패하면 건수를 표시하지 않습니다.'}</p><div class="production-overview-grid"><section class="card"><div class="card-head"><h3>생산 우선 점검 · ${labels[bucket]} <span data-overview-list-count>${ready?rows.length+'건':pendingText}</span></h3></div><div class="card-body production-overview-list" tabindex="-1" data-overview-list>${ready?productionTable([{label:'야드 · 호선',className:'production-identity-col',value:r=>[r.Yard,r.HullNo].filter(Boolean).join(' / ')},{label:'제품 / 장비',className:'production-product-col',value:r=>[r['규격']||r['제품 규격']||r['품번'],r['LINE 5000']||r['분류']||r['제조사양관리구분']].filter(Boolean).join(' / ')},{label:'현재 공정',className:'production-process-col',render:r=>productionProcess(r['현공정'],part)},{label:'생산 PND · 경과/잔여',className:'production-date-col',value:r=>{const pnd=weeklyDate(String(r.PND??'').trim());if(!pnd)return String(r.PND||'미기재')+' · 날짜 확인 필요';const d=Math.round((Date.parse(pnd)-Date.parse(model.today))/86400000);return pnd+' · '+(d<0?-d+'일 경과':d===0?'오늘':d+'일 남음');}}],rows.slice(page*10,(page+1)*10)):`<p>${pendingText}${snapshot?.state==='empty'?' · 생산일정 관리에서 담당자가 자료를 반영해 주세요.':''}</p>`}</div><div class="overview-pages">${page?button('이전','data-overview-page="-1"'):''}<span>${ready?(rows.length?page*10+1:0)+'~'+Math.min((page+1)*10,rows.length)+' / '+rows.length+'건':''}</span>${(page+1)*10<rows.length?button('다음','data-overview-page="1"'):''}</div></section><section class="card"><div class="card-head"><h3>장비별 현재 공정 분포</h3><span>건수 비교 · 동일 축척</span></div><div class="card-body production-overview-chart"><div class="overview-axis"><span>0</span><span>최대 ${max}건</span></div><div class="overview-legend">${[['active','진행 중'],['ready','납품준비·완료'],['unknown','확인 필요']].map(([key,label])=>`<span><i class="overview-state-${key}"></i>${label}</span>`).join('')}</div>${ready?groups.map((g,index)=>`<div class="overview-device"><button type="button" data-overview-device="${index}" aria-pressed="${filters.equipment===g.name}">${esc(g.name)} <strong>${g.total}건</strong></button><div class="overview-stack" aria-label="${esc(g.name)} 총 ${g.total}건">${['active','ready','unknown'].filter(key=>g[key]).map(key=>`<span class="overview-state-${key}" style="width:${g[key]/max*100}%" title="${esc({active:'진행 중',ready:'납품준비·완료',unknown:'확인 필요'}[key])} ${g[key]}건"><b>${g[key]}</b></span>`).join('')}</div><small>진행 ${g.active} · 완료 ${g.ready} · 확인 ${g.unknown}건 / 수량 ${g.quantity.toLocaleString('ko-KR')}대</small></div>`).join('')||'<p>현재 생산 조회 조건에 맞는 자료가 없습니다.</p>':`<p>${pendingText}</p>`}</div></section></div>`;
  if(focused){const input=dashboard.querySelector('[data-overview-search]');input.focus({preventScroll:true});input.setSelectionRange(selectionStart,selectionStart);}
  renderHome();
 }
 async function refresh(){
  if(!owner()){render();return;}const state=getState();if(state.pending)return;const request=++sequence,account=owner(),requestedPart=part;state.request=request;state.pending=true;state.error='';render();
  try{const snapshot=await loadProductionSnapshot(requestedPart);if(account!==owner()||request!==state.request)return;state.snapshot=snapshot;if(requestedPart===part&&filters.equipment&&!productionOverview(snapshot).view.display.groups.some(g=>g.name===filters.equipment))filters.equipment='';}
  catch(error){if(account===owner()&&request===state.request)state.error=error.message;}
  finally{if(account===owner()&&request===state.request){state.pending=false;if(requestedPart===part)render();}}
 }
 async function openProduction(){const state=getState();if(await window.navigatePortal('production')===false)return;const target=document.getElementById('productionPage');await target.hpmLoadState?.({part});const panel=target.querySelector('[role=tabpanel]');if(panel){const form=panel.querySelector('[data-filters]');if(form){form.elements.q.value=filters.q;form.elements.equipment.value=filters.equipment;form.requestSubmit();}}if(state.error)void target.querySelector('[data-refresh-production]')?.click();}
 function changePart(value){part=value==='part2'?'part2':'part1';page=0;homePage=0;filters={q:'',equipment:''};void refresh();}
 dashboard.addEventListener('change',e=>{if(e.target.hasAttribute('data-overview-part'))changePart(e.target.value);if(e.target.hasAttribute('data-overview-equipment')){filters.equipment=e.target.value;page=0;render();}});
 dashboard.addEventListener('input',e=>{if(e.target.hasAttribute('data-overview-search')){filters.q=e.target.value;clearTimeout(filterTimer);filterTimer=setTimeout(()=>{page=0;render();},180);}});
 dashboard.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;if(b.dataset.productionCard){bucket=b.dataset.productionCard;manual=true;page=0;render();dashboard.querySelector('[data-overview-list]').focus({preventScroll:true});}if(b.hasAttribute('data-overview-refresh'))void refresh();if(b.hasAttribute('data-overview-clear')){filters={q:'',equipment:''};page=0;render();}if(b.dataset.overviewPage){page+=Number(b.dataset.overviewPage);render();}if(b.dataset.overviewDevice!==undefined){const model=productionOverview(getState().snapshot,filters),name=model.view.display.groups[Number(b.dataset.overviewDevice)]?.name;filters.equipment=filters.equipment===name?'':name||'';page=0;render();}if(b.hasAttribute('data-open-production'))void openProduction();});
 home.addEventListener('change',e=>{if(e.target.hasAttribute('data-home-production-part'))changePart(e.target.value);});
 home.addEventListener('click',e=>{
  const pageButton=e.target.closest('[data-home-overdue-page]');
  if(!pageButton)return;
  homePage+=Number(pageButton.dataset.homeOverduePage);renderHome();
  home.querySelector('.home-overdue')?.scrollIntoView({block:'nearest'});
 });
 home.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-overview-refresh'))void refresh();if(b.hasAttribute('data-home-dashboard')){const next=b.dataset.homeDashboard;if(await window.navigatePortal('issue','dashboard')===false)return;filters={q:'',equipment:''};bucket=Object.hasOwn(labels,next)?next:'overdue';manual=true;page=0;render();}});
 document.addEventListener('hpm:navigate',e=>{if(e.detail==='home')void refresh();});
 document.addEventListener('hpm:auth',()=>{states.clear();sequence++;part='part1';filters={q:'',equipment:''};bucket='overdue';manual=false;page=0;homePage=0;render();if(owner())void refresh();});
 window.addEventListener('focus',()=>{if(owner()&&(document.getElementById('homePage').classList.contains('active')||activeDashboard()))void refresh();});
 const timer=setInterval(()=>{if(owner()&&!document.hidden&&(document.getElementById('homePage').classList.contains('active')||activeDashboard()))void refresh();},60000);window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
 render();return {activate(tab){dashboard.hidden=tab!=='dashboard';if(tab==='dashboard'&&owner())void refresh();},refresh,reset(){states.clear();render();},getState:()=>({part,bucket,manual,filters:{...filters},page}),restore(value){part=value?.part==='part2'?'part2':'part1';bucket=Object.hasOwn(labels,value?.bucket)?value.bucket:'overdue';manual=value?.manual!==false;filters={q:value?.filters?.q||'',equipment:value?.filters?.equipment||''};page=Number.isSafeInteger(value?.page)?value.page:0;render();if(owner())void refresh();}};
}
