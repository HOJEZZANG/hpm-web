// Synthetic records/accounts and memory-backed R2 only. No production requests.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {startTestServer} from './local-test-server.mjs';
import {browser} from './browser-harness.mjs';
const state=await startTestServer(),qa=await browser(process.argv[2],state.url),dir='.wrangler/issues-20261029';await mkdir(dir,{recursive:true});
try{
  const t=await qa.tab();await t.wait('document.documentElement.dataset.auth==="anonymous"');await t.call('Emulation.setTimezoneOverride',{timezoneId:'America/Los_Angeles'});
  await t.evaluate(`authUserId.value='owner';authPassword.value=${JSON.stringify(state.password)};void submitAuth()`);await t.wait('window.hpmServerUser?.id==="owner"&&issuesLoaded&&calendarState.as.loaded');await t.evaluate('await navigatePortal("issue","manage");resetForm()');
  const selectProduct=value=>t.evaluate(`product.value=${JSON.stringify(value)};product.dispatchEvent(new Event('change',{bubbles:true}))`);
  const saveProduct=()=>t.evaluate('document.getElementById("issueForm").requestSubmit()');
  await selectProduct('UNIT COOLER');
  await t.evaluate('description.value="합성 제품명 목록 검증"');
  await saveProduct();await t.wait('!issueBusy&&issues.some(i=>i.product==="UNIT COOLER")');
  const unitId=await t.evaluate('issues.find(i=>i.product==="UNIT COOLER").id');
  await t.evaluate(`editIssue(${JSON.stringify(unitId)})`);
  assert.equal(await t.evaluate('product.value'),'UNIT COOLER');
  await t.evaluate('resetForm();description.value="별도 합성 제품명 검증"');
  await selectProduct('__custom_issue_product__');
  assert.equal(await t.evaluate('document.getElementById("issueCustomProductField").hidden'),false);
  await t.evaluate('customIssueProduct.value="   "');await saveProduct();
  assert.match(await t.evaluate('issueFeedback.textContent'),/제품명을 확인/);
  await t.evaluate('customIssueProduct.value="  하우징 직접 입력  "');await saveProduct();
  await t.wait('!issueBusy&&issues.some(i=>i.product==="하우징 직접 입력")');
  const customId=await t.evaluate('issues.find(i=>i.product==="하우징 직접 입력").id');
  await t.evaluate(`editIssue(${JSON.stringify(customId)})`);
  assert.equal(await t.evaluate('customIssueProduct.value'),'하우징 직접 입력');
  await t.evaluate('customIssueProduct.value="합성 자작 냉각기";customIssueProduct.dispatchEvent(new Event("input",{bubbles:true}))');
  await saveProduct();await t.wait('!issueBusy&&issues.some(i=>i.product==="합성 자작 냉각기")');
  await t.evaluate('keywordFilter.value="자작 냉각기";applyFilters()');
  assert.deepEqual(await t.evaluate('currentFiltered.map(i=>i.product)'),['합성 자작 냉각기']);
  await t.evaluate('keywordFilter.value="";productFilter.value="UNIT COOLER";applyFilters()');
  assert.deepEqual(await t.evaluate('currentFiltered.map(i=>i.product)'),['UNIT COOLER']);
  await t.evaluate('productFilter.value="합성 자작 냉각기";applyFilters()');
  assert.deepEqual(await t.evaluate('currentFiltered.map(i=>i.product)'),['합성 자작 냉각기']);
  await t.evaluate(`openIssueDetails(${JSON.stringify(customId)})`);
  assert(await t.evaluate('issueDetailBody.textContent.includes("합성 자작 냉각기")'));
  await t.evaluate('issueDetailDialog.close();resetFilters();await navigatePortal("issue","dashboard")');
  for(const name of ['UNIT COOLER','합성 자작 냉각기']){
    await t.evaluate(`statProduct.value=${JSON.stringify(name)};renderStatistics()`);
    assert.equal(await t.evaluate('statTotal.textContent'),'1');
    const search=await t.evaluate(`await apiRequest('/api/business/search?q='+encodeURIComponent(${JSON.stringify(name)}))`);
    assert(search.records.some(row=>row.type==='issue'&&row.label.includes(name)));
  }
  await t.evaluate(`window.__issueCsv='';const make=URL.createObjectURL;URL.createObjectURL=blob=>{if(blob.type.includes('text/csv'))blob.text().then(text=>window.__issueCsv=text);return make(blob)};exportCsv()`);
  await t.wait('window.__issueCsv.includes("UNIT COOLER")&&window.__issueCsv.includes("합성 자작 냉각기")');
  await t.evaluate('resetStatFilter();await navigatePortal("issue","manage");resetForm()');
  assert.equal(await t.evaluate('occurDate.value'),new Date(Date.now()+9*3600000).toISOString().slice(0,10));assert.equal(await t.evaluate('document.querySelector("label[for=issueExtra_productNo]").textContent'),'제품 규격');assert.equal(await t.evaluate('document.getElementById("issueExtra_productNo").placeholder'),'예: HKA-08SN');assert.deepEqual(await t.evaluate('[...document.querySelectorAll("#issueForm [required]")].map(n=>n.id)'),['description']);
  const removed=['title','registerDate','projectNo','process','issueType','priority','feedbackOwner','finder','verifier','prevention','causeFeedback','issueExtra_part','issueExtra_factory','followupFlag','issueAdditional','historyTimeline'];assert.equal(await t.evaluate(JSON.stringify(removed)+'.some(id=>document.querySelector("#issueForm #"+id))'),false);
  assert.equal(await t.evaluate('[...document.querySelectorAll("#issueRecordsPane button,#issueRecordsPane label")].some(n=>/CSV 내보내기|발표 전 점검|발표용 HTML|백업파일/.test(n.textContent))'),false);
  await t.evaluate('description.value="사진 없는 최소 입력";description.dispatchEvent(new Event("input",{bubbles:true}));document.getElementById("issueForm").requestSubmit()');await t.wait('!issueBusy&&issues.some(i=>i.title==="사진 없는 최소 입력")');const id=await t.evaluate('issues.find(i=>i.title==="사진 없는 최소 입력").id'),base=state.env.sqlite.prepare('SELECT * FROM issues WHERE id=?').get(id);assert.equal(base.status,'접수');assert.equal(base.action_detail,'');assert.equal(base.images,'[]');assert.equal(base.after_images,'[]');
  const hidden={title:'보존할 기존 제목',register_date:'',created_at:'2020-01-01T00:00:00Z',process:'조립1',project_no:'기존 통합 정보',issue_type:'기존 유형',priority:'',due_date:'기존 날짜 미정',delivery_date:'',completed_date:'',feedback_owner:'기존 담당자',finder:'기존 발견자',verifier:'기존 확인자',part:'기존 파트',factory:'기존 공장',cause_feedback:'보존할 원인',prevention:'보존할 예방',followup_flag:1,product_no:'  001-A / 原文  ',process_pnd:'기존 미지정 PND',reporter_id:'',reporter:'원래 작성자',history:JSON.stringify([{at:'기존 시간',actor:'이전 작업자',status:'접수',note:'기존 이력',originalExtra:{preserve:true}}])};for(const [key,value]of Object.entries(hidden))state.env.sqlite.prepare(`UPDATE issues SET ${key}=? WHERE id=?`).run(value,id);
  const previous={...state.env.sqlite.prepare('SELECT * FROM issues WHERE id=?').get(id)};
  await t.evaluate(`await loadIssues();editIssue(${JSON.stringify(id)});window.__issueBodies=[];window.__originalFetch=window.authorizedFetch;window.authorizedFetch=(path,options={})=>{if(path.includes('/api/issues/')&&options.method==='PUT')__issueBodies.push(JSON.parse(options.body));return __originalFetch(path,options)};description.value='수정한 상세내용';description.dispatchEvent(new Event('input',{bubbles:true}));actionDetail.value='나중에 추가한 조치';actionDetail.dispatchEvent(new Event('input',{bubbles:true}));document.getElementById('issueForm').requestSubmit()`);await t.wait('!issueBusy&&issues.some(i=>i.description==="수정한 상세내용")');
  const edited={...state.env.sqlite.prepare('SELECT * FROM issues WHERE id=?').get(id)};for(const key of Object.keys(previous))if(!['description','action_detail','updated_at','history'].includes(key))assert.equal(edited[key],previous[key],key);assert.deepEqual(JSON.parse(edited.history).slice(0,-1),JSON.parse(previous.history));assert.equal(JSON.parse(edited.history).at(-1).actor,'등록자');assert.deepEqual(await t.evaluate('Object.keys(__issueBodies.at(-1)).sort()'),['actionDetail','description','id']);
  await t.evaluate(`editIssue(${JSON.stringify(id)})`);assert.equal(await t.evaluate('document.getElementById("issueExtra_productNo").value'),hidden.product_no);assert.equal(await t.evaluate('reporter.value'),hidden.reporter);
  async function photo(input){await t.evaluate(`(()=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jBzQAAAAASUVORK5CYII='),c=>c.charCodeAt(0))],'synthetic.png',{type:'image/png'}));const input=document.getElementById(${JSON.stringify(input)});input.files=dt.files;input.dispatchEvent(new Event('change'));})()`);await t.wait('!issueBusy');}
  await photo('photoInput');await photo('afterPhotoInput');assert.equal(await t.evaluate('currentImages.length+currentAfterImages.length'),2);qa.dialogs.accept=false;await t.evaluate('removeAfterImage(0)');assert.equal(await t.evaluate('currentAfterImages.length'),1);qa.dialogs.accept=true;
  await t.evaluate('document.querySelector("#afterPreviewGrid img").focus()');await t.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await t.wait('photoLightbox.open');await t.evaluate('closePhotoLightbox()');
  for(const theme of ['light','dark'])for(const width of [1366,1920,390,320]){await t.call('Emulation.setDeviceMetricsOverride',{width,height:width<600?844:1000,deviceScaleFactor:1,mobile:width<600});await t.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);const layout=await t.evaluate('(()=>{const [a,b]=[...document.querySelectorAll(".issue-photo-pair>.issue-photos")].map(n=>n.getBoundingClientRect());return {side:b.left>=a.right,below:b.top>=a.bottom,overflow:document.documentElement.scrollWidth>innerWidth+2}})()');assert.equal(layout.overflow,false);assert(width>=1366?layout.side:layout.below);if(width!==320)await t.shot(`${dir}/form-${theme}-${width}.png`);}
  await t.evaluate('document.getElementById("issueForm").requestSubmit()');await t.wait(`!issueBusy&&issues.find(i=>i.id===${JSON.stringify(id)}).afterImages.length===1`);const saved=state.env.sqlite.prepare('SELECT * FROM issues WHERE id=?').get(id),before=JSON.parse(saved.images)[0],after=JSON.parse(saved.after_images)[0];assert(before.includes('/before/'));assert(after.includes('/after/'));assert(state.env.objects.has(before));assert(state.env.objects.has(after));assert.equal(saved.status,'접수');assert.equal(saved.product_no,hidden.product_no);
  const reloadOrigin=await t.evaluate('performance.timeOrigin');await t.call('Page.reload');
  // Startup finishes loading calendars and restoring navigation after issue reads.
  await t.wait('performance.timeOrigin!=='+reloadOrigin+'&&window.hpmServerUser?.id==="owner"&&issuesLoaded&&calendarState.as.loaded&&calendarState.team.loaded&&calendarInitialization===null');
  await t.evaluate(`await navigatePortal('issue','manage');openIssueDetails(${JSON.stringify(id)})`);
  assert.equal(await t.evaluate('document.querySelectorAll("#issueDetailBody img").length'),2);
  // On a narrow screen, each deferred before/after image must be scrolled into view.
  for(const index of [0,1]){
    await t.evaluate(`document.querySelectorAll('#issueDetailBody img')[${index}].scrollIntoView({block:'center',behavior:'instant'})`);
    await t.wait(`(()=>{const img=document.querySelectorAll('#issueDetailBody img')[${index}];return img.src.startsWith('blob:')&&img.complete&&img.naturalWidth>0})()`);
  }
  await t.shot(dir+'/detail-photos-narrow.png');
  assert(await t.evaluate('document.getElementById("issueDetailBody").textContent.includes("제품 규격")'));assert.equal(await t.evaluate('document.querySelector("[data-legacy-issue]").open'),false);assert.equal(await t.evaluate('document.querySelector("[data-issue-history]").open'),false);assert.equal(await t.evaluate('document.querySelectorAll("[data-legacy-issue] input,[data-legacy-issue] textarea").length'),0);assert(await t.evaluate('document.querySelector("[data-legacy-issue]").textContent.includes("보존할 원인")'));assert.equal(await t.evaluate('[...document.querySelectorAll("[data-legacy-issue] dt")].some(n=>n.textContent==="우선순위")'),false);
  await t.evaluate(`document.getElementById('editIssueDetail').click();processPnd.value=todayStr();processPnd.dispatchEvent(new Event('input',{bubbles:true}));status.value='조치중';status.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('issueForm').requestSubmit()`);await t.wait('!issueBusy&&homeOverdueIssues.textContent==="1"');assert.equal(await t.evaluate('homeOpenIssues.textContent'),'3');
  await t.evaluate(`editIssue(${JSON.stringify(id)});status.value='조치완료';status.dispatchEvent(new Event('change',{bubbles:true}));document.getElementById('issueForm').requestSubmit()`);await t.wait('!issueBusy&&homeOpenIssues.textContent==="2"&&homeOverdueIssues.textContent==="0"');assert.equal(state.env.sqlite.prepare('SELECT title FROM issues WHERE id=?').get(id).title,hidden.title);
  await t.evaluate(`await apiRequest('/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:'form-member',name:'합성 일반 사용자',password:'001234'})});await apiRequest('/api/auth/users/form-member',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'active'})})`);const member=await qa.tab();await member.evaluate(`authUserId.value='form-member';authPassword.value='001234';void submitAuth()`);await member.wait('window.hpmServerUser?.id==="form-member"&&issuesLoaded');assert.equal(await member.evaluate(`canDeleteIssue(issues.find(i=>i.id===${JSON.stringify(id)}))`),false);assert.equal(await member.evaluate(`(await authorizedFetch('/api/issues/${id}',{method:'DELETE'})).status`),403);assert.equal(await member.evaluate(`(await authorizedFetch('/api/auth/users')).status`),403);assert.equal((await fetch(state.url+'/api/issues')).status,401);assert.equal((await fetch(state.url+'/api/photos/'+before)).status,401);
  assert.deepEqual(qa.errors,[]);console.log('PASS issue form: minimum/no-photo create, free-text product spec, omitted legacy fields/title/owner/raw history preservation, before/after previews/keyboard zoom/cancelled removal and R2 categories, reload reads, collapsed read-only legacy/history, explicit state/PND counts, removed toolbar, admin/member/anonymous permissions, light/dark PC-side-by-side/mobile-stacked photos at 4 widths.');
}finally{await qa.close();await state.close();}
