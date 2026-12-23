// Synthetic records, independent browser contexts, and local APIs only. External services are blocked by the harness.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import ExcelJS from 'exceljs';
import {startTestServer} from './local-test-server.mjs';
import {browser} from './browser-harness.mjs';
import {writeTable} from '../business/ooxml.mjs';
import {parseProductionSheet,normalizeProductionRow} from '../business/production-sheet.mjs';
import {ahuBytes} from '../tests/support/production-parts-fixtures.mjs';
import {ahuPresetFixture} from '../tests/support/ahu-pnd-fixtures.mjs';
import {koreanToday,addDays} from '../business/domain.mjs';
import {meetingDate} from '../business/weekly-data.mjs';
const dir='.wrangler/refinement-20261124',state=await startTestServer(),qa=await browser(process.argv[2],state.url),today=koreanToday();await mkdir(dir,{recursive:true});
const models={};
function seed(part){
 const input=Array.from({length:32},(_,i)=>({hull:String(i+1).padStart(5,'0'),pnd:i===30?'':addDays(today,[-5,-1,0,13,14][i%5]),process:i%5===0?'완료':i%7===0?'신규 공정':i%6===0?'':part==='part1'?'조립':'조립2[HA2]',eq:part==='part1'?['AC','CHILLER','PROV'][i%3]:['AHU','AHU (특수선)','AHU WITH ECONOVENT'][i%3],qty:i%3+1}));
 const bytes=part==='part1'?writeTable(['PND','현공정','수량','분류','Yard','HullNo','Work Order','제품 규격'],input.map(r=>[r.pnd,r.process,r.qty,r.eq,'STX',r.hull,'WO-'+r.hull,'HKA-08SN'])):ahuBytes(0,{rows:input.map(r=>['KSB',r.hull,r.process,r.pnd,r.qty,'HKA008SN/ORDER-'+r.hull,'WO-'+r.hull,r.eq,'HKA-08SN','',''])});
 const p=parseProductionSheet(bytes,()=>{},part),id=crypto.randomUUID(),at=new Date().toISOString(),meta={...p.meta,part,sourceReady:true,phase:'ready'},key='synthetic/'+id+'.xlsx';
 state.env.sqlite.prepare("INSERT INTO plan_imports(id,kind,owner,filename,file_key,sha256,row_count,staged_data,created_at,applied_at,status,production_part) VALUES(?,'production','owner',?,?,?,?,?,?,?,'applied',?)").run(id,'합성-생산현황-'+part+'.xlsx',key,createHash('sha256').update(bytes).digest('hex'),p.rows.length,JSON.stringify(meta),at,at,part);p.rows.forEach(raw=>state.env.sqlite.prepare('INSERT INTO production_rows(id,import_id,row_number,data) VALUES(?,?,?,?)').run(id+'_'+raw.number,id,raw.number,JSON.stringify(normalizeProductionRow(raw,meta))));state.env.objects.set(key,{bytes});models[part]={id};
}
seed('part1');seed('part2');
for(let i=0;i<14;i++)state.env.sqlite.prepare('INSERT INTO issues(id,title,description,status,occur_date,completed_date,process_pnd,product,process,responsible_dept,yard,hull_no,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('issue-'+i,'합성 공정 문제 '+i,'긴 현황과 조치 내용을 읽을 수 있는지 확인하는 합성 자료입니다.\n확인된 정보만 표시합니다.',i%3===0?'조치완료':i%3===1?'접수':'조치중',addDays(today,-10),i%3===0?addDays(today,-2):'',addDays(today,i%6-3),'AHU','조립',i%2?'생산':'품질','STX',String(i+1).padStart(5,'0'),new Date(Date.now()-i*60000).toISOString());
for(let i=0;i<9;i++){const date=meetingDate(today),data={date,part:i%2?'1 PART':'2 PART',project:'STX '+String(i+1).padStart(5,'0'),product:'AHU HKA-08SN',manager:'합성 담당자',pnd:addDays(today,i),problem:'공정 현황을 검토하기 위한 합성 회의 내용입니다.\n'+('긴 본문이 잘리지 않고 자연스럽게 줄바꿈되는지 확인합니다. '.repeat(3)),planAction:'다음 공정을 확인합니다.\n관련 부서와 확인합니다.',remark:'검증용'};state.env.sqlite.prepare('INSERT INTO weekly_issues(id,owner,data,day,created_at,updated_at) VALUES(?,?,?,?,?,?)').run('weekly-'+i,'owner',JSON.stringify(data),date,new Date().toISOString(),new Date().toISOString());}
let t;
try{
 t=await qa.tab();await t.evaluate(`authUserId.value='owner';authPassword.value=${JSON.stringify(state.password)};void submitAuth()`);await t.wait('window.hpmServerUser?.id==="owner"&&issuesLoaded&&document.querySelector("[data-home-production-count=overdue]")?.textContent!=="—"');
 const click=async selector=>t.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const navigate=async(page,tab='')=>{await t.evaluate(`await navigatePortal(${JSON.stringify(page)},${JSON.stringify(tab)})`);if(['production','ahuPnd','weekly'].includes(page))await t.wait(`document.getElementById('${page}Page').dataset.ready==='true'`);if(page==='production')await t.wait('productionPage.getAttribute("aria-busy")==="false"');};
 const dashReady=()=>t.wait('document.querySelector("[data-production-overview]").dataset.queryState==="ready"&&!document.querySelector(".production-read-notice:not(.error)")');
 const dashboardCounts=()=>t.evaluate('Object.fromEntries([...document.querySelectorAll("[data-overview-count]")].map(n=>[n.dataset.overviewCount,Number(n.firstChild.textContent)]))');
 const checkMenu=async()=>{
  assert.deepEqual(await t.evaluate('[...portalNavigation.children].map(n=>n.getAttribute("aria-label")||n.querySelector(".menu-label").textContent)'),['홈','현황 대시보드','주간 팀 공정 회의록','통합검색','생산관리','출장·일정 관리','지원업무','공장동 소화기 점검 현황','공통']);
  assert.deepEqual(await t.evaluate('[...productionMenu.children].map(n=>n.querySelector(".menu-label").firstChild.textContent)'),['공정 문제점 관리','생산 일정관리','PND 대조','압력검사']);
  assert(await t.evaluate('!portalNavigation.querySelector("[data-service=condEva]") && !!productionMenu.querySelector("[data-service=pressure][target=_blank][rel~=noopener]")'));
 };
 await checkMenu();
 await click('[aria-controls=productionMenu]');await click('#portalNavigation > [data-issue-tab=dashboard]');await dashReady();
 assert(await t.evaluate('productionMenu.hidden && location.hash==="#/issue/dashboard" && !!portalNavigation.querySelector(":scope > [data-issue-tab=dashboard].active[aria-current=page]")'));
 await click('[data-dashboard-tab=statistics]');
 await t.wait('statisticsPanel.classList.contains("active") && productionMenu.hidden && !!portalNavigation.querySelector(":scope > [data-issue-tab=dashboard].active[aria-current=page]")');
 await click('[data-dashboard-tab=dashboard]');await dashReady();
 await click('[aria-controls=productionMenu]');
 for(const part of ['part1','part2']){
  await t.evaluate(`const p=document.querySelector('[data-overview-part]');p.value='${part}';p.dispatchEvent(new Event('change',{bubbles:true}))`);await dashReady();const expected=await dashboardCounts();
  assert.equal(await t.evaluate('document.querySelector("[data-production-overview]").dataset.importId'),models[part].id);
  for(const key of ['overdue','upcoming','unknown','active','ready','all']){await click('[data-production-card='+key+']');assert.equal(await t.evaluate('document.querySelector("[data-overview-list-count]").textContent'),expected[key]+'건');}
  await navigate('production');await t.evaluate(`await productionPage.hpmLoadState({part:'${part}'})`);await t.wait(`productionPage.dataset.part==='${part}'&&productionPage.getAttribute('aria-busy')==='false'`);const schedule=await t.evaluate('Object.fromEntries([...["total","active","ready","unknown","overdue","upcoming"]].map(key=>[key,Number(document.querySelector("#productionPage [data-kpi="+key+"] strong").firstChild.textContent)]))');assert.deepEqual(expected,{all:schedule.total,active:schedule.active,ready:schedule.ready,unknown:schedule.unknown,overdue:schedule.overdue,upcoming:schedule.upcoming});
  assert.equal(await t.evaluate('document.querySelector("#productionPage [data-import-panel]").open'),false);assert(await t.evaluate('document.querySelector("#productionPage [data-current]").textContent.includes("기준일 미제공")'));
  await navigate('home');await t.wait('document.querySelector("[data-home-production-count=upcoming]")?.textContent!=="—"');for(const key of ['overdue','upcoming','unknown'])assert.equal(await t.evaluate('Number(document.querySelector("[data-home-production-count='+key+']").textContent)'),expected[key]);
  await navigate('issue','dashboard');await dashReady();assert.deepEqual(await dashboardCounts(),expected);
 }
 const before=await dashboardCounts();await t.evaluate('statStart.value="2099-01-01";statStart.dispatchEvent(new Event("change",{bubbles:true}))');assert.deepEqual(await dashboardCounts(),before);assert.equal(await t.evaluate('statTotal.textContent'),'0');await t.evaluate('statStart.value="";statStart.dispatchEvent(new Event("change",{bubbles:true}))');
 state.failPlanReads=true;await click('[data-overview-refresh]');await t.wait('document.querySelector("[data-production-overview]").dataset.queryState==="error"');assert.deepEqual(await dashboardCounts(),before);assert(await t.evaluate('document.querySelector("[data-production-overview]").textContent.includes("조회 실패")'));state.failPlanReads=false;await click('[data-overview-refresh]');await dashReady();
 await click('[data-production-card=overdue]');

 // A fresh login with no successful production read must show failure, never numeric zero.
 state.failPlanReads=true;const other=await qa.tab();await other.evaluate(`authUserId.value='owner';authPassword.value=${JSON.stringify(state.password)};void submitAuth()`);await other.wait('window.hpmServerUser?.id==="owner"&&Boolean(document.querySelector(".home-production .error"))');assert.equal(await other.evaluate('document.querySelector("[data-home-production-count=overdue]").textContent'),'—');state.failPlanReads=false;
 state.env.sqlite.prepare("UPDATE plan_imports SET status='preview' WHERE production_part='part2'").run();await other.evaluate('const p=document.querySelector("[data-home-production-part]");p.value="part2";p.dispatchEvent(new Event("change",{bubbles:true}))');await other.wait('document.querySelector(".home-production .production-basis").textContent.includes("자료 미반영")');assert.equal(await other.evaluate('document.querySelector("[data-home-production-count=overdue]").textContent'),'—');state.env.sqlite.prepare("UPDATE plan_imports SET status='applied' WHERE production_part='part2'").run();await click('[data-overview-refresh]');await dashReady();
 await t.evaluate('loginSuccess.classList.remove("show")');
 // Preserve the default browser scale and validate physical desktop layout.
 for(const [width,height]of [[1366,768],[1920,1080]])for(const theme of ['light','dark'])for(const [page,tab]of [['home',''],['issue','dashboard'],['production',''],['ahuPnd',''],['weekly','']]){
  await t.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});await t.evaluate(`document.documentElement.dataset.theme='${theme}'`);await navigate(page,tab);if(page==='issue')await dashReady();await t.evaluate('scrollTo(0,0)');
  assert(await t.evaluate('document.documentElement.scrollWidth<=innerWidth+2'),page+' horizontal page overflow');assert.equal(await t.evaluate('Math.round(document.querySelector(".portal-topbar").getBoundingClientRect().height)'),60);assert.equal(await t.evaluate('Math.round(document.querySelector(".portal-sidebar").getBoundingClientRect().width)'),232);assert(await t.evaluate('getComputedStyle(document.body).zoom==="1"'));await t.shot(`${dir}/${page}-${width}-${theme}.png`);
 }
 // Narrow screens and collapsed navigation retain ordering and external link behavior.
 await t.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:false});await navigate('home');await click('#menuToggle');await checkMenu();
 await click('#portalNavigation > [data-issue-tab=dashboard]');await dashReady();
 assert(await t.evaluate('!document.body.classList.contains("sidebar-open") && !!portalNavigation.querySelector(":scope > [data-issue-tab=dashboard].active[aria-current=page]")'));
 await navigate('home');assert(await t.evaluate('document.documentElement.scrollWidth<=innerWidth+2'));await t.shot(`${dir}/home-390-dark.png`);
 await t.call('Emulation.setDeviceMetricsOverride',{width:1366,height:768,deviceScaleFactor:1,mobile:false});await navigate('weekly');await click('#weeklyPage [data-meeting]');assert(await t.evaluate('weeklyPage.classList.contains("meeting-view")'));await click('#weeklyPage [data-meeting]');await t.evaluate('window.print=()=>{window.__printed=true}');await click('#weeklyPage [data-weekly-print]');assert(await t.evaluate('window.__printed===true'));

 // Actual Chrome default zoom, in this isolated profile only. The application must not change it.
 const {targetId:settingsId}=await t.browserCall('Target.createTarget',{url:'chrome://settings/',browserContextId:t.browserContextId});const {sessionId:settingsSession}=await t.browserCall('Target.attachToTarget',{targetId:settingsId,flatten:true});
 await t.call('Emulation.setDeviceMetricsOverride',{width:1366,height:768,deviceScaleFactor:0,mobile:false});
 for(const factor of [1.25,1.5]){const zoom=await t.browserCall('Runtime.evaluate',{expression:'new Promise(resolve=>chrome.settingsPrivate.setDefaultZoom('+factor+',()=>chrome.settingsPrivate.getDefaultZoom(resolve)))',returnByValue:true,awaitPromise:true},settingsSession);assert.equal(zoom.result.value,factor);await t.wait('Math.abs(devicePixelRatio-'+factor+')<0.01');for(const [page,tab]of [['home',''],['issue','dashboard'],['production',''],['ahuPnd',''],['weekly','']]){await navigate(page,tab);if(page==='issue')await dashReady();assert(await t.evaluate('Math.abs(devicePixelRatio-'+factor+')<0.01&&getComputedStyle(document.body).zoom==="1"'));assert(await t.evaluate('document.documentElement.scrollWidth<=innerWidth+2'),page+' overflow at actual browser zoom '+factor);}}
 await t.browserCall('Runtime.evaluate',{expression:'new Promise(resolve=>chrome.settingsPrivate.setDefaultZoom(1,resolve))',awaitPromise:true},settingsSession);await t.browserCall('Target.closeTarget',{targetId:settingsId});
 assert.deepEqual(qa.errors,[]);assert(state.requests.filter(r=>r.path.includes('/business/')).every(r=>r.method==='GET'));await writeFile(dir+'/browser-result.json',JSON.stringify({productionMatchesSchedule:true,filterScopesSeparate:true,failedReadRetainsSnapshot:true,menuOrder:true,desktopScreens:[[1366,768],[1920,1080]],themes:['light','dark'],mobile:true,zoomUnchanged:true,actualBrowserZoom:[1.25,1.5],meetingAndPrint:true,productionWrites:0,exceptions:0}));console.log('PASS integrated home/dashboard density, production snapshot and count parity, issue filter scope, failed reads, menu order, responsive layouts, meeting and print.');
}catch(error){await writeFile(dir+'/failure.json',JSON.stringify({message:error.message,errors:qa.errors,html:await t?.evaluate('document.querySelector(".portal-page.active")?.outerHTML').catch(()=>null)},null,2));if(t)await t.shot(dir+'/failure.png');throw error;}finally{await qa.close();await state.close();}
