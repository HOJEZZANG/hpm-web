import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import worker from '../worker.js';
import {makeEnv,TOKEN} from './support/env.mjs';

test('production notes follow unique source identities across imports, parts and sessions',async()=>{
  const env=makeEnv(),db=env.sqlite,memberToken='b'.repeat(64);
  db.prepare('INSERT INTO portal_accounts(id,name,salt,password_hash,role,status,created_at) VALUES(?,?,?,?,?,?,?)')
    .run('member','팀원','synthetic','unused','user','active','2026-01-01');
  db.prepare('INSERT INTO portal_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)')
    .run(createHash('sha256').update(memberToken).digest('hex'),'member','2099-01-01T00:00:00Z');
  const item={Yard:'SHI',HullNo:'001','분류':'AC','Work Order':'WO-001','현공정':'조립',PND:'2026-11-20'};
  const columns=[{title:'제품 규격'}];
  function addImport(id,part,stamp,data){
    db.prepare(`INSERT INTO plan_imports(id,kind,owner,filename,file_key,sha256,row_count,staged_data,created_at,applied_at,status,production_part)
      VALUES(?,'production','owner','synthetic.xlsx',?,?,?,?,?,?,'applied',?)`)
      .run(id,id,id,data.length,JSON.stringify({version:2,columns}),stamp,stamp,part);
    data.forEach((row,i)=>db.prepare('INSERT INTO production_rows(id,import_id,row_number,data) VALUES(?,?,?,?)')
      .run(id+'_'+(i+2),id,i+2,JSON.stringify(row)));
  }
  async function request(id,{part='part1',rows=[],body,token=TOKEN,status=200}={}){
    const response=await worker.fetch(new Request('https://hpmanagement-web.lotusland1995.workers.dev/api/business/production-notes?'+new URLSearchParams({part,import:id,rows:rows.join(',')}),{
      method:body?'PUT':'GET',headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},
      ...(body?{body:JSON.stringify(body)}:{})
    }),env);
    const result=await response.json();assert.equal(response.status,status,result.error);return result;
  }
  addImport('base','part1','2026-11-21',[{...item,__cells:['SPEC-A']},{...item,__cells:['SPEC-B']}]);
  addImport('other','part2','2026-11-21',[{...item,__cells:['SPEC-A']}]);
  const original=db.prepare('SELECT * FROM production_rows ORDER BY id').all();
  await request('base',{rows:['base_2'],token:null,status:401});
  await request('base',{body:{row:'base_2',note:'   ',revision:0},status:400});
  const saved=await request('base',{body:{row:'base_2',note:'현황\n조치계획',revision:0,updatedBy:'forged'}});
  assert.equal(saved.note.createdBy,'owner');
  assert.equal(saved.note.createdAt,saved.note.updatedAt);
  assert.deepEqual(db.prepare('SELECT * FROM production_rows ORDER BY id').all(),original);
  const {rows}=await request('base',{rows:['base_2','base_3'],token:memberToken});
  assert.equal(rows[0].note.text,'현황\n조치계획');assert.equal(rows[1].note,null);
  assert.equal((await request('other',{part:'part2',rows:['other_2']})).rows[0].note,null);

  addImport('next','part1','2026-11-22',[{...item,__cells:['SPEC-B']},{...item,PND:'2026-12-01','현공정':'완료',__cells:['SPEC-A']}]);
  await request('base',{body:{row:'base_2',note:'이전 화면',revision:1},status:409});
  const reordered=(await request('next',{rows:['next_2','next_3'],token:memberToken})).rows;
  assert.equal(reordered[0].note,null);assert.equal(reordered[1].note.text,saved.note.text);
  const edited=await request('next',{token:memberToken,body:{row:'next_3',note:'확인 완료',revision:1}});
  assert.equal(edited.note.updatedBy,'member');assert.equal(edited.note.createdAt,saved.note.createdAt);
  await request('next',{body:{row:'next_3',note:'겹치는 수정',revision:1},status:409});

  addImport('duplicate','part1','2026-11-23',[{...item,__cells:['SPEC-A']},{...item,__cells:['SPEC-A']},{...item,HullNo:'',__cells:['SPEC-A']}]);
  const unlinked=(await request('duplicate',{rows:['duplicate_2','duplicate_3','duplicate_4']})).rows;
  assert(unlinked.every(row=>row.note===null&&row.reason));assert.match(unlinked[0].reason,/여러 개/);
  await request('duplicate',{body:{row:'duplicate_2',note:'모호한 연결',revision:0},status:409});
  assert.equal(db.prepare('SELECT note FROM production_notes').get().note,'확인 완료');
});
