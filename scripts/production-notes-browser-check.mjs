// Isolated browser contexts, synthetic Excel uploads, and local Worker storage.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {startTestServer} from './local-test-server.mjs';
import {browser} from './browser-harness.mjs';
import {passwordHash} from '../business/auth.mjs';
import {koreanToday,addDays} from '../business/domain.mjs';
import {writeTable} from '../business/ooxml.mjs';

const state=await startTestServer(),qa=await browser(process.argv[2],state.url);
const {sqlite}=state.env;
sqlite.prepare('INSERT INTO portal_accounts(id,name,salt,password_hash,role,status,password_policy,created_at) VALUES(?,?,?,?,?,?,?,?)')
  .run('member','합성 팀원','synthetic',await passwordHash(state.memberPassword,'synthetic'),'user','active','numeric','2026-01-01');
const click=(tab,selector)=>tab.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const today=koreanToday(),notice='현장 점검 완료\nERP 실적처리 요청 예정';
const table='#productionPage [data-list]';
const home='#homePage .home-overdue';
const noteFor=(area,spec)=>`${area} [data-production-note][data-note-label*="${spec}"]`;
async function login(tab,id,password){
  await tab.evaluate(`authUserId.value=${JSON.stringify(id)};authPassword.value=${JSON.stringify(password)};void submitAuth()`);
  await tab.wait(`window.hpmServerUser?.id===${JSON.stringify(id)}&&issuesLoaded`);
}
async function upload(tab,rows,name,count){
  const columns=['PND','현공정','수량','분류','Yard','HullNo','Work Order','규격'];
  const content=Buffer.from(writeTable(columns,rows)).toString('base64');
  await tab.evaluate(`(()=>{
    const transfer=new DataTransfer();
    transfer.items.add(new File([Uint8Array.from(atob(${JSON.stringify(content)}),c=>c.charCodeAt(0))],${JSON.stringify(name)}));
    document.querySelector('#productionPage [data-import-panel]').open=true;
    const input=document.querySelector('#productionPage [data-file]');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await tab.wait('!productionPage.querySelector("[data-apply]").disabled');
  await click(tab,'#productionPage [data-apply]');
  await tab.wait('productionPage.querySelector("[data-import-progress]").textContent.includes("반영 완료")&&productionPage.dataset.importBusy==="false"');
  assert.equal(sqlite.prepare("SELECT count(*) n FROM plan_imports WHERE status='applied'").get().n,count);
}
const waitNote=(tab,selector,value)=>tab.wait(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(value)})`);
const nav=(tab,page)=>tab.evaluate(`await navigatePortal(${JSON.stringify(page)})`);
try{
  const a=await qa.tab(),b=await qa.tab();
  await login(a,'owner',state.password);
  await nav(a,'production');
  await a.wait('productionPage.dataset.ready==="true"');
  const original=[addDays(today,-3),'조립',1,'AC','합성 야드','00001','WO-A','SPEC-A'];
  const neighbor=[addDays(today,-2),'조립',1,'AC','합성 야드','00001','WO-B','SPEC-B'];
  await upload(a,[original,neighbor],'합성-첫자료.xlsx',1);
  await nav(a,'home');
  await waitNote(a,noteFor(home,'SPEC-A'),'비고 미등록');
  await a.call('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  assert.equal(await a.evaluate('document.documentElement.scrollWidth<=innerWidth+2'),true);
  await click(a,noteFor(home,'SPEC-A')+' button');
  await a.evaluate(`document.querySelector('.production-note-dialog textarea').value=${JSON.stringify(notice)}`);
  state.failWrites=true;
  await click(a,'.production-note-dialog [type=submit]');
  await a.wait('document.querySelector("[data-note-status]").textContent.includes("입력 내용은 유지")');
  assert.equal(await a.evaluate('document.querySelector(".production-note-dialog textarea").value'),notice);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM production_notes').get().n,0);
  state.failWrites=false;
  const token=await a.evaluate('sessionStorage.getItem("hpmServerToken")');
  sqlite.prepare('DELETE FROM portal_sessions WHERE token_hash=?').run(createHash('sha256').update(token).digest('hex'));
  await click(a,'.production-note-dialog [type=submit]');
  await a.wait('!window.hpmServerUser&&document.querySelector(".production-note-dialog")?.dataset.resumeAfterLogin==="true"');
  await login(a,'owner',state.password);
  await a.wait('document.querySelector(".production-note-dialog")?.open');
  assert.equal(await a.evaluate('document.querySelector(".production-note-dialog textarea").value'),notice);
  await click(a,'.production-note-dialog [type=submit]');
  await waitNote(a,noteFor(home,'SPEC-A'),notice);
  assert.equal(await a.evaluate('document.querySelector("[data-home-production-count=overdue]").textContent'),'2');
  await waitNote(a,noteFor(home,'SPEC-B'),'비고 미등록');

  await login(b,'member',state.memberPassword);
  await waitNote(b,noteFor(home,'SPEC-A'),notice);
  await nav(b,'production');
  await waitNote(b,noteFor(table,'SPEC-A'),notice);
  await click(b,noteFor(table,'SPEC-A')+' button');
  await b.evaluate(`document.querySelector(".production-note-dialog textarea").value+=${JSON.stringify('\n팀원 확인')}`);
  await click(b,'.production-note-dialog [type=submit]');
  await waitNote(b,noteFor(table,'SPEC-A'),'팀원 확인');
  assert.equal(sqlite.prepare('SELECT updated_by FROM production_notes').get().updated_by,'member');

  await a.call('Emulation.clearDeviceMetricsOverride');
  await nav(a,'production');await waitNote(a,noteFor(table,'SPEC-A'),'팀원 확인');
  const changed=[...original];changed[0]=addDays(today,-1);
  await upload(a,[neighbor,changed],'합성-순서-PND-변경.xlsx',2);
  await waitNote(a,noteFor(table,'SPEC-A'),'팀원 확인');
  await waitNote(a,noteFor(table,'SPEC-B'),'비고 미등록');
  await nav(a,'home');await waitNote(a,noteFor(home,'SPEC-A'),'팀원 확인');
  await waitNote(a,noteFor(home,'SPEC-B'),'비고 미등록');
  await nav(a,'production');
  const complete=[...changed];complete[1]='완료';
  await upload(a,[neighbor,complete],'합성-완료.xlsx',3);
  await waitNote(a,noteFor(table,'SPEC-A'),'팀원 확인');
  await nav(a,'home');await a.wait('document.querySelector("[data-home-production-count=overdue]").textContent==="1"');
  assert.equal(await a.evaluate(`document.querySelector(${JSON.stringify(noteFor(home,'SPEC-A'))})===null`),true);
  assert.deepEqual(qa.errors,[]);
  console.log('PASS production notes: mobile home, ops list, saved multiline remarks, failed-draft retention, separate approved session, real XLSX re-import, reordered rows, revised PND, completed row retention.');
}catch(error){
  if(qa.errors.length)console.error(qa.errors);
  throw error;
}finally{await qa.close();await state.close();}
