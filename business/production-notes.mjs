import {idOk,now} from './access.mjs';
import {ensure,text} from './domain.mjs';
import {bodyJson} from './http.mjs';
import {productionPart} from './production-parts.mjs';

const latestImportSql=`SELECT id FROM plan_imports
  WHERE kind='production' AND production_part=? AND status='applied'
  ORDER BY applied_at DESC,created_at DESC,id DESC LIMIT 1`;
const staleMessage='최신 반영 자료가 달라졌습니다. 입력을 보관한 뒤 생산자료를 새로 조회하세요.';
const missingMessage='야드·호선·제품 식별 정보 부족';
const ambiguousMessage='일치하는 생산 대상이 여러 개입니다.';
const rowIdOk=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,160}$/.test(value);
const noteView=row=>row?.revision?{
  text:row.note,revision:row.revision,
  createdBy:row.created_by,createdByName:row.created_by_name,createdAt:row.created_at,
  updatedBy:row.updated_by,updatedByName:row.updated_by_name,updatedAt:row.updated_at
}:null;

// Existing row IDs contain the upload ID and line number. Match logical targets
// across uploads using the Work Order where present and the original item fields.
// Raw columns may supply a field only when the header is unique in that workbook.
function itemFields(meta){
  const columns=Array.isArray(meta.columns)?meta.columns:[];
  const rawPath=field=>{
    const matches=columns.map((c,i)=>({c,i})).filter(({c})=>c.title.trim()===field);
    return matches.length===1?`'$.__cells[${matches[0].i}]'`:'NULL';
  };
  const read=field=>`upper(trim(coalesce(json_extract(data,'$."${field}"'),json_extract(data,${rawPath(field)}),'')))`;
  const fields={yard:'Yard',hull:'HullNo',work_order:'Work Order',part_no:'품번',product:'제품명'};
  const first=(...names)=>`coalesce(${names.map(name=>`nullif(${read(name)},'')`).join(',')},'')`;
  return [...Object.entries(fields).map(([alias,field])=>`${read(field)} AS ${alias}`),
    `${first('규격','제품 규격')} AS spec`,
    `${first('제조사양관리구분','분류','LINE 5000')} AS equipment`
  ].join(',');
}

async function resolve(env,part,batch,ids){
  const latest=await env.DB.prepare(latestImportSql).bind(part).first();
  ensure(latest?.id===batch,staleMessage,409);
  const source=await env.DB.prepare('SELECT staged_data FROM plan_imports WHERE id=?').bind(batch).first();
  const fields=itemFields(JSON.parse(source.staged_data));
  // Compute uniqueness against the complete import, including filtered and completed rows.
  const {results}=await env.DB.prepare(`
    WITH fields AS (
      SELECT id,${fields} FROM production_rows WHERE import_id=?
    ), items AS (
      SELECT id,work_order,
        CASE WHEN yard<>'' AND hull<>'' AND (spec<>'' OR part_no<>'' OR product<>'' OR work_order<>'' AND equipment<>'')
          THEN json_array(?,yard,hull,product,spec,part_no,equipment) END AS item_key
      FROM fields
    ), counted AS (
      SELECT id,item_key,work_order,
        count(*) OVER (PARTITION BY item_key) AS item_count,
        count(*) OVER (PARTITION BY item_key,work_order) AS order_count,
        sum(work_order='') OVER (PARTITION BY item_key) AS without_order
      FROM items
    ), matching AS (
      SELECT id,CASE WHEN item_key IS NULL THEN 'missing'
        WHEN work_order='' AND item_count<>1 THEN 'ambiguous'
        WHEN work_order<>'' AND (order_count<>1 OR without_order<>0) THEN 'ambiguous' END AS problem,
        json_array(json(item_key),work_order) AS target_key
      FROM counted WHERE id IN (SELECT value FROM json_each(?))
    )
    SELECT m.id,m.problem,m.target_key,n.note,n.revision,n.created_by,n.created_by_name,n.created_at,
      n.updated_by,n.updated_by_name,n.updated_at
    FROM matching m LEFT JOIN production_notes n ON m.problem IS NULL AND n.target_key=m.target_key
  `).bind(batch,part,JSON.stringify(ids)).all();
  return new Map(results.map(row=>[row.id,row]));
}

export async function productionNotes(req,env,user,url){
  const part=productionPart(url.searchParams.get('part')??undefined),batch=url.searchParams.get('import');
  ensure(idOk(batch),'반영 자료를 선택하세요.');
  if(req.method==='GET'){
    const ids=url.searchParams.get('rows')?.split(',')||[];
    ensure(ids.length>0&&ids.length<=100&&ids.every(rowIdOk),'비고를 조회할 생산 행을 확인하세요.');
    const matches=await resolve(env,part,batch,ids);
    return {rows:ids.map(id=>{
      const row=matches.get(id);
      return {id,note:noteView(row),reason:!row||row.problem==='missing'?missingMessage:row.problem?ambiguousMessage:''};
    })};
  }
  ensure(req.method==='PUT','지원하지 않는 요청입니다.',405);
  const body=await bodyJson(req);
  ensure(rowIdOk(body?.row)&&Number.isSafeInteger(body.revision)&&body.revision>=0,'비고 대상과 버전을 확인하세요.');
  const note=text(body.note,'비고',3000,true),row=(await resolve(env,part,batch,[body.row])).get(body.row);
  ensure(row,'대상 생산 행이 없습니다.',404);
  ensure(!row.problem,row.problem==='missing'?missingMessage:ambiguousMessage,409);
  const conflict='다른 사용자가 비고를 변경했거나 반영 자료가 달라졌습니다. 입력을 보관하고 새로 조회하세요.';
  ensure((row.revision??0)===body.revision,conflict,409);
  const stamp=now(),latestGuard=`?=(${latestImportSql})`;
  const statement=body.revision===0
    ?env.DB.prepare(`INSERT INTO production_notes(target_key,note,created_by,created_by_name,created_at,updated_by,updated_by_name,updated_at)
      SELECT ?,?,?,?,?,?,?,? WHERE ${latestGuard} ON CONFLICT(target_key) DO NOTHING RETURNING *`)
      .bind(row.target_key,note,user.id,user.name,stamp,user.id,user.name,stamp,batch,part)
    :env.DB.prepare(`UPDATE production_notes SET note=?,revision=revision+1,updated_by=?,updated_by_name=?,updated_at=?
      WHERE target_key=? AND revision=? AND ${latestGuard} RETURNING *`)
      .bind(note,user.id,user.name,stamp,row.target_key,body.revision,batch,part);
  const saved=await statement.first();
  ensure(saved,conflict,409);
  return {note:noteView(saved)};
}
