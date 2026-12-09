import {api,button,esc,jsonOptions,user} from './common.js';

const owner=()=>user()?.id;
const context=(part,batch)=>'production-notes?'+new URLSearchParams({part,import:batch});
const time=new Intl.DateTimeFormat('ko-KR',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Seoul'});
export const productionNoteProduct=row=>[
  row['제품명']||row['LINE 5000']||row['분류']||row['제조사양관리구분'],
  row['규격']||row['제품 규격']||row['품번']
].filter(Boolean).join(' / ');
export const productionNoteCell=row=>`<div class="production-note" data-production-note="${esc(row.id)}"
  data-note-label="${esc([row.Yard,row.HullNo,productionNoteProduct(row),row['Work Order']].filter(Boolean).join(' · '))}">비고 조회 중…</div>`;

let dialog,authGeneration=0;
if(typeof document!=='undefined')document.addEventListener('hpm:auth',()=>{
  authGeneration++;
  if(dialog&&dialog.dataset.noteOwner!==owner()){
    dialog.remove();dialog=null;
  }else if(dialog&&!dialog.open&&dialog.dataset.resumeAfterLogin==='true'){
    delete dialog.dataset.resumeAfterLogin;
    dialog.showModal();
    dialog.querySelector('textarea').focus();
  }
  for(const node of document.querySelectorAll('[data-production-note]'))node.textContent='비고 조회 대기';
});

function renderNote(node,result,path){
  const note=result.note;
  node.noteRevision=note?.revision||0;
  node.innerHTML=`<p class="production-note-text">${esc(note?.text||'비고 미등록')}</p>${note
    ?`<small>최근 수정 ${esc(note.updatedByName)} · ${esc(time.format(new Date(note.updatedAt)))}</small>`:''
  }${result.reason?`<small>${esc(result.reason)}</small>`:button(note?'비고 수정':'비고 작성','data-edit-production-note')}`;
  const edit=node.querySelector('button');
  if(edit)edit.onclick=()=>editNote(node,result,path);
}

export async function loadProductionNotes(container,part,batch){
  const account=owner();
  if(!account||!batch||!container)return;
  const generation=authGeneration,path=context(part,batch);
  const nodes=[...container.querySelectorAll('[data-production-note]')];
  for(const node of nodes)node.dataset.noteContext=path;
  await Promise.all(Array.from({length:Math.ceil(nodes.length/50)},async (_,i)=>{
    const group=nodes.slice(i*50,i*50+50);
    try{
      const result=await api(path+'&rows='+group.map(n=>encodeURIComponent(n.dataset.productionNote)).join(','));
      if(generation!==authGeneration||owner()!==account)return;
      result.rows.forEach((row,index)=>{
        const node=group[index];
        if(node?.isConnected&&node.dataset.productionNote===row.id&&(row.note?.revision||0)>=(node.noteRevision||0))renderNote(node,row,path);
      });
    }catch(error){
      if(generation!==authGeneration||owner()!==account)return;
      for(const node of group)if(node.isConnected&&!node.noteRevision)node.textContent='비고 조회 실패 · '+error.message;
    }
  }));
}

function editNote(node,result,path){
  const account=owner();
  if(!account||dialog?.open)return;
  const editor=document.createElement('dialog');dialog=editor;
  editor.dataset.noteOwner=account;
  editor.className='production-related-dialog production-note-dialog';
  editor.setAttribute('aria-labelledby','productionNoteTitle');
  editor.innerHTML=`<h2 id="productionNoteTitle">생산일정 점검 비고</h2>
    <p>${esc(node.dataset.noteLabel)}</p><form>
      <label class="business-field"><span>현황·사유·조치계획</span><textarea name="note" rows="5" maxlength="3000" required placeholder="현장 완료 확인, ERP 실적처리 요청 중 / 자재 입고 예정일 확인 중"></textarea></label>
      <p data-note-current class="production-note-text" hidden></p><p data-note-status role="status" aria-live="polite"></p>
      <div class="business-toolbar"><button type="submit" class="btn primary">비고 저장</button>${button('서버 비고 확인','data-note-reload hidden')}${button('취소','data-note-cancel')}</div>
    </form>`;
  document.body.append(editor);
  const form=editor.querySelector('form'),input=form.elements.note,status=editor.querySelector('[data-note-status]');
  const save=form.querySelector('[type=submit]'),reload=form.querySelector('[data-note-reload]');
  let revision=result.note?.revision||0,busy=false;
  const active=()=>editor.isConnected&&owner()===account;
  function setBusy(value){busy=value;input.readOnly=value;for(const control of form.querySelectorAll('button'))control.disabled=value;}
  function reportFailure(error){
    if(!editor.isConnected)return;
    status.textContent=error.message+' 입력 내용은 유지했습니다.';
    reload.hidden=false;
    if(error.status===401&&!owner()){
      editor.dataset.resumeAfterLogin='true';
      editor.close();
    }
  }
  input.value=result.note?.text||'';
  editor.addEventListener('close',()=>{
    if(editor.open||editor.dataset.resumeAfterLogin==='true')return;
    editor.remove();if(dialog===editor)dialog=null;
  });
  editor.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  form.querySelector('[data-note-cancel]').onclick=()=>editor.close();
  reload.onclick=async()=>{
    setBusy(true);
    try{
      const {rows}=await api(path+'&rows='+encodeURIComponent(result.id));if(!active())return;
      const [current]=rows;if(current.reason)throw Error(current.reason);
      revision=current.note?.revision||0;
      const preview=editor.querySelector('[data-note-current]');
      preview.textContent='서버에 저장된 비고\n'+(current.note?.text||'비고 미등록');
      preview.hidden=false;reload.hidden=true;status.textContent='입력 중인 내용은 유지했습니다. 서버 비고를 확인한 후 저장하세요.';
    }catch(error){reportFailure(error);}
    finally{if(editor.isConnected)setBusy(false);}
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy)return;
    const note=input.value.trim();
    if(!note){status.textContent='비고 내용을 입력하세요.';input.focus();return;}
    setBusy(true);status.textContent='저장 중…';
    try{
      const response=await api(path,jsonOptions('PUT',{row:result.id,note,revision}));if(!active())return;
      for(const cell of document.querySelectorAll('[data-production-note]')){
        if(cell.dataset.noteContext!==path||cell.dataset.productionNote!==result.id)continue;
        cell.noteRevision=response.note.revision;
        renderNote(cell,{id:result.id,note:response.note},path);
      }
      editor.close();window.showToast?.('생산일정 점검 비고를 저장했습니다.');
    }catch(error){reportFailure(error);}
    finally{if(editor.isConnected)setBusy(false);}
  };
  editor.showModal();input.focus();
}
