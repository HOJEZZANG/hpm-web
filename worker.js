import {normalizeIssueStatus} from './business/issue-status.mjs';
import {validIssueDepartment} from './business/issue-departments.mjs';
import { normalizeCalendar, planCalendarImport, calendarBackup } from './calendar-data.mjs';
import { businessApi } from './business/api.mjs';
import { authenticate, authApi } from './business/auth.mjs';
import { auditRequest } from './business/audit.mjs';
import { issueChanges } from './business/issue-history.mjs';
import { validateIssueCompletionDate } from './business/issue-completion.mjs';
import { BusinessError, koreanToday, date as businessDate } from './business/domain.mjs';
const ALLOWED_ORIGIN = 'https://hojezzang.github.io';
const API_ORIGIN = 'https://hpmanagement-web.lotusland1995.workers.dev';
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const corsHeaders = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Expose-Headers': 'ETag, Retry-After',
  'Vary': 'Origin',
};
class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: {
    ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  } });
}
function array(value) {
  try { const parsed = typeof value === 'string' ? JSON.parse(value) : value; return Array.isArray(parsed) ? parsed : []; }
  catch { return []; }
}
const fields = {
  id: 'id', issueNo: 'issue_no', occurDate: 'occur_date', registerDate: 'register_date',
  product: 'product', projectNo: 'project_no', processPnd: 'process_pnd', deliveryDate: 'delivery_date',
  process: 'process', issueType: 'issue_type', title: 'title', description: 'description',
  finder: 'finder', reporter: 'reporter', reporterId: 'reporter_id', responsibleDept: 'responsible_dept',
  status: 'status', priority: 'priority', dueDate: 'due_date', feedbackOwner: 'feedback_owner',
  causeFeedback: 'cause_feedback', actionDetail: 'action_detail', completedDate: 'completed_date',
  verifier: 'verifier', prevention: 'prevention', createdAt: 'created_at', updatedAt: 'updated_at',
};
function bool(value) { return value === true || value === 1 || value === '1' || value === 'true'; }
function validId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id); }
function validKey(key) {
  return typeof key === 'string' && /^issues\/[A-Za-z0-9_-]{1,128}\/(before|after)\/[A-Za-z0-9_-]{1,128}\.(jpg|jpeg|png|webp)$/.test(key);
}
function photoKey(value) {
  if (validKey(value)) return value;
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value, API_ORIGIN);
    if (url.origin !== API_ORIGIN || url.search || url.hash || !url.pathname.startsWith('/api/photos/')) return null;
    const key = decodeURIComponent(url.pathname.slice('/api/photos/'.length));
    return validKey(key) ? key : null;
  } catch { return null; }
}
function photoUrl(key) { return API_ORIGIN + '/api/photos/' + key; }
function readablePhotos(value) {
  return array(value).flatMap(item => {
    const key = photoKey(item);
    if (key) return [photoUrl(key)];
    // Legacy inline photos are readable but cannot be written back to D1.
    return typeof item === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\s]+$/.test(item) ? [item] : [];
  });
}
function toIssue(row) {
  const issue = {};
  for (const [camel, snake] of Object.entries(fields)) issue[camel] = String(row[snake] ?? row[camel] ?? '');
  for(const key of ['yard','hullNo','productNo','remark','part','factory']) issue[key]=String(row[key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())]??row[key]??'');
  issue.product ||= '미분류'; issue.status = normalizeIssueStatus(issue.status) || '접수';
  issue.updatedAt ||= issue.createdAt;
  if (/^조립[123]$/.test(issue.process)) issue.process = '조립';
  issue.followupFlag = bool(row.followup_flag ?? row.followupFlag);
  issue.sample = bool(row.sample);
  issue.images = readablePhotos(row.images);
  issue.afterImages = readablePhotos(row.after_images ?? row.afterImages);
  issue.history = array(row.history).filter(h => h && typeof h === 'object' && !Array.isArray(h)).map(h => ({
    at: String(h.at ?? ''), actor: String(h.actor ?? ''), status: String(h.status ?? ''), note: String(h.note ?? ''),
  }));
  return issue;
}
async function readLimited(request, maxBytes) {
  if (Number(request.headers.get('Content-Length')) > maxBytes) throw new ApiError(413, '요청 용량이 너무 큽니다.');
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, '요청 본문이 필요합니다.');
  const chunks = []; let size = 0;
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); throw new ApiError(413, '요청 용량이 너무 큽니다.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
async function readJson(request) {
  if (!request.headers.get('Content-Type')?.includes('application/json')) throw new ApiError(400, 'JSON 요청이 필요합니다.');
  const bytes = await readLimited(request, 1024 * 1024);
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw new ApiError(400, '올바른 JSON 형식이 아닙니다.'); }
}
function validateIssue(body, id, old) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !validId(id) || (body.id !== undefined && body.id !== id)) {
    throw new ApiError(400, '문제점 ID 또는 데이터 형식이 올바르지 않습니다.');
  }
  const issue = {};
  for (const camel of Object.keys(fields)) {
    const value = body[camel] ?? '';
    if (typeof value !== 'string' || value.length > 20000) throw new ApiError(400, camel + ' 값이 올바르지 않습니다.');
    issue[camel] = value;
  }
  if (!issue.title.trim() && !issue.description.trim()) throw new ApiError(400, '문제점 상세내용을 입력하세요.');
  if (!old && !issue.title.trim()) issue.title=issue.description.trim().replace(/\s+/g,' ').slice(0,100);
  for (const key of ['occurDate','registerDate','processPnd','deliveryDate','dueDate']) {
    if (issue[key] && issue[key]!==old?.[fields[key]]) businessDate(issue[key],key);
  }
  validateIssueCompletionDate(issue.completedDate, issue.occurDate, old?.completed_date);
  if(!validIssueDepartment(issue.responsibleDept,old?.responsible_dept))throw new ApiError(400,'귀책부서를 현재 선택 목록에서 선택하세요. 기존 기록의 부서값은 변경하지 않을 때 유지할 수 있습니다.');
  issue.status = normalizeIssueStatus(issue.status);
  issue.id = id;
  issue.followupFlag = bool(body.followupFlag); issue.sample = bool(body.sample);
  for (const name of ['images', 'afterImages']) {
    const photos = body[name] ?? [];
    const legacy=array(old?.[name==='images'?'images':'after_images']);
    if (!Array.isArray(photos) || photos.length > 3 || photos.some(p => !photoKey(p) && !(typeof p==='string'&&p.startsWith('data:image/')&&legacy.includes(p)))) {
      throw new ApiError(400, '사진은 항목별 최대 3개의 Worker 사진 주소여야 합니다.');
    }
    issue[name] = photos.map(p=>photoKey(p)||p);
  }
  const history = body.history ?? [];
  if (!Array.isArray(history) || history.length > 2000 || history.some(h => !h || typeof h !== 'object' || Array.isArray(h))) {
    throw new ApiError(400, '이력 형식이 올바르지 않습니다.');
  }
  issue.history = history.map(h => {
    const entry = {};
    for (const key of ['at', 'status', 'actor', 'note']) {
      if (h[key] != null && (typeof h[key] !== 'string' || h[key].length > 20000)) throw new ApiError(400, '이력 값이 올바르지 않습니다.');
      entry[key] = h[key] || '';
    }
    return entry;
  });
  return issue;
}
const UPSERT_ISSUE = `INSERT INTO issues (
  id, issue_no, occur_date, register_date, product, project_no, process_pnd, delivery_date,
  process, issue_type, title, description, finder, reporter, reporter_id, responsible_dept,
  status, priority, due_date, feedback_owner, cause_feedback, action_detail, completed_date,
  verifier, prevention, followup_flag, images, after_images, created_at, updated_at, history, sample
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  issue_no=issues.issue_no, occur_date=excluded.occur_date, register_date=excluded.register_date,
  product=excluded.product, project_no=excluded.project_no, process_pnd=excluded.process_pnd,
  delivery_date=excluded.delivery_date, process=excluded.process, issue_type=excluded.issue_type,
  title=excluded.title, description=excluded.description, finder=excluded.finder,
  reporter=issues.reporter, reporter_id=issues.reporter_id, responsible_dept=excluded.responsible_dept,
  status=excluded.status, priority=excluded.priority, due_date=excluded.due_date,
  feedback_owner=excluded.feedback_owner, cause_feedback=excluded.cause_feedback,
  action_detail=excluded.action_detail, completed_date=excluded.completed_date,
  verifier=excluded.verifier, prevention=excluded.prevention, followup_flag=excluded.followup_flag,
  images=excluded.images, after_images=excluded.after_images, updated_at=excluded.updated_at,
  history=excluded.history, sample=excluded.sample`;
const UPSERT_ISSUE_WITH_PAYLOAD = `INSERT INTO issues (
  id, issue_no, occur_date, register_date, product, project_no, process_pnd, delivery_date,
  process, issue_type, title, description, finder, reporter, reporter_id, responsible_dept,
  status, priority, due_date, feedback_owner, cause_feedback, action_detail, completed_date,
  verifier, prevention, followup_flag, images, after_images, created_at, updated_at, history, sample, payload
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  issue_no=issues.issue_no, occur_date=excluded.occur_date, register_date=excluded.register_date,
  product=excluded.product, project_no=excluded.project_no, process_pnd=excluded.process_pnd,
  delivery_date=excluded.delivery_date, process=excluded.process, issue_type=excluded.issue_type,
  title=excluded.title, description=excluded.description, finder=excluded.finder,
  reporter=issues.reporter, reporter_id=issues.reporter_id, responsible_dept=excluded.responsible_dept,
  status=excluded.status, priority=excluded.priority, due_date=excluded.due_date,
  feedback_owner=excluded.feedback_owner, cause_feedback=excluded.cause_feedback,
  action_detail=excluded.action_detail, completed_date=excluded.completed_date,
  verifier=excluded.verifier, prevention=excluded.prevention, followup_flag=excluded.followup_flag,
  images=excluded.images, after_images=excluded.after_images, updated_at=excluded.updated_at,
  history=excluded.history, sample=excluded.sample, payload=json_set(excluded.payload,'$.reporter',issues.reporter,'$.reporterId',issues.reporter_id,'$.issueNo',issues.issue_no,'$.createdAt',issues.created_at)`;
function rowPhotoKeys(row) {
  return [...array(row?.images), ...array(row?.after_images ?? row?.afterImages)].map(photoKey).filter(Boolean);
}
async function referencedKeys(env) {
  const { results } = await env.DB.prepare('SELECT images, after_images FROM issues').all();
  return new Set(results.flatMap(rowPhotoKeys));
}
async function cleanupPhotos(env, candidates) {
  if (!candidates.length) return true;
  try {
    const referenced = await referencedKeys(env);
    for (const key of new Set(candidates)) if (!referenced.has(key)) await env.PHOTOS.delete(key);
    return true;
  } catch { console.error('Photo cleanup failed; unreferenced objects may remain.'); return false; }
}
async function saveIssue(request, env, id, user) {
  const body = await readJson(request);
  if (!body || typeof body!=='object' || Array.isArray(body)) throw new ApiError(400,'문제점 데이터를 확인하세요.');
  if (Object.hasOwn(body,'completedDate') && typeof body.completedDate !== 'string') throw new ApiError(400,'실제 완료일은 날짜 또는 빈 값으로 입력하세요.');
  const old = await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(id).first();
  const previous=old ? {...Object.fromEntries(Object.entries(fields).map(([key,column])=>[key,old[column]??''])),followupFlag:bool(old.followup_flag),sample:bool(old.sample),images:array(old.images),afterImages:array(old.after_images),history:array(old.history)} : {occurDate:koreanToday()};
  const issue = validateIssue({...previous,...body,history:body.history??[]}, id, old);
  if(Object.hasOwn(body,'product')&&issue.product!==old?.product&&issue.product){
    issue.product=issue.product.trim();
    if(!issue.product||issue.product==='직접입력')throw new ApiError(400,'실제 제품명을 입력하세요.');
  }
  // The primary-key namespace makes the number stable on retry and unique for new records.
  // Existing management numbers are immutable, including legacy formats.
  issue.issueNo = old ? old.issue_no || '' : 'HPM-'+id;
  if(!old&&await env.DB.prepare('SELECT id FROM issues WHERE issue_no=? AND id<>? LIMIT 1').bind(issue.issueNo,id).first())throw new ApiError(409,'이미 사용 중인 관리번호입니다. 새로 작성에서 서버 관리번호를 다시 발급받으세요.');
  issue.reporterId = old ? old.reporter_id || '' : user.id;
  issue.reporter = old ? old.reporter || '' : user.name;
  for(const [field,column]of [['images','images'],['afterImages','after_images']])if(old&&!Object.hasOwn(body,field))issue[field]=array(old[column]);
  for (const key of new Set([...issue.images, ...issue.afterImages])) {
    if (photoKey(key) && !await env.PHOTOS.head(photoKey(key))) throw new ApiError(400, '사진이 존재하지 않습니다. 사진을 다시 선택하세요.');
  }
  const now = new Date().toISOString();
  const created = old?.created_at ?? now;
  issue.registerDate=old?.register_date??koreanToday();
  issue.status=old?issue.status:(issue.status||'접수');
  issue.priority=old?issue.priority:(issue.priority||'보통');
  const columns = await env.DB.prepare('PRAGMA table_info(issues)').all();
  const hasLegacyPayload = columns.results.some(column => column.name === 'payload');
  const extra = body;
  const supplemental = ['yard','hullNo','productNo','remark','part','factory'];
  for (const key of supplemental) if (extra[key] != null && (typeof extra[key] !== 'string' || extra[key].length > 1000)) throw new ApiError(400, '추가 필드를 확인하세요.');
  const savedExtras = Object.fromEntries(supplemental.map(key=>[key,extra[key] ?? old?.[key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())] ?? '']));
  const previousExtras=old?Object.fromEntries(supplemental.map(key=>[key,old[key.replace(/[A-Z]/g,c=>'_'+c.toLowerCase())]??''])):null;
  const changes=issueChanges(old?{...previous,...previousExtras}:null,{...issue,...savedExtras});
  // Existing history is append-only; old clients cannot replace it with a stale array.
  // Historical entries supplied when importing a new record remain intact.
  issue.history=old?array(old.history):issue.history;
  if(changes.length)issue.history=[...issue.history,{at:now,actor:user.name,status:issue.status,note:changes.join(' · ')}];
  const values = [
    id, issue.issueNo, issue.occurDate, issue.registerDate, issue.product,
    issue.projectNo, issue.processPnd, issue.deliveryDate, issue.process, issue.issueType, issue.title,
    issue.description, issue.finder, issue.reporter, issue.reporterId, issue.responsibleDept,
    issue.status, issue.priority, issue.dueDate, issue.feedbackOwner, issue.causeFeedback,
    issue.actionDetail, issue.completedDate, issue.verifier, issue.prevention, Number(issue.followupFlag),
    JSON.stringify(issue.images), JSON.stringify(issue.afterImages), created, now,
    JSON.stringify(issue.history), Number(issue.sample),
  ];
  // Preserve unknown legacy payload keys as well as the normalized columns.
  let previousPayload={};try{const value=JSON.parse(old?.payload||'{}');if(value&&typeof value==='object'&&!Array.isArray(value))previousPayload=value;}catch{}
  if (hasLegacyPayload) values.push(JSON.stringify({...previousPayload,...issue,...savedExtras,createdAt:created,updatedAt:now}));
  const guard=old?' WHERE issues.updated_at IS ? AND issues.history IS ?':' WHERE 0';
  if(old)values.push(old.updated_at,old.history);
  const results=await env.DB.batch([
    env.DB.prepare((hasLegacyPayload ? UPSERT_ISSUE_WITH_PAYLOAD : UPSERT_ISSUE)+guard).bind(...values),
    env.DB.prepare('UPDATE issues SET yard=?,hull_no=?,product_no=?,remark=?,part=?,factory=? WHERE id=? AND changes()=1').bind(...supplemental.map(k=>savedExtras[k]),id),
  ]);
  if(results[0].meta.changes!==1)throw new ApiError(409,'다른 PC에서 문제점을 변경했습니다. 입력과 사진을 보관하고 새로 조회해 비교하세요.');
  const photosCleaned = await cleanupPhotos(env, rowPhotoKeys(old));
  const saved=await env.DB.prepare('SELECT * FROM issues WHERE id=?').bind(id).first();
  return json({ ok: true, issue:toIssue(saved), photosCleaned });
}
async function deleteIssues(env, ids) {
  const rows = [];
  for (const id of ids) {
    const row = await env.DB.prepare('SELECT * FROM issues WHERE id = ?').bind(id).first();
    if (row) rows.push(row);
  }
  // Commit D1 first: a database failure must not leave live records with missing photos.
  // D1 batch is transactional; cleanup checks every remaining reference.
  await env.DB.batch(ids.map(id => env.DB.prepare('DELETE FROM issues WHERE id = ?').bind(id)));
  const photosCleaned = await cleanupPhotos(env, rows.flatMap(rowPhotoKeys));
  return json({ ok: true, deleted: rows.length, ids, photosCleaned });
}
function imageType(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return ['image/jpeg', 'jpg'];
  if ([137,80,78,71,13,10,26,10].every((b, i) => bytes[i] === b)) return ['image/png', 'png'];
  const head = new TextDecoder().decode(bytes.slice(0, 12));
  if (head.startsWith('RIFF') && head.slice(8) === 'WEBP') return ['image/webp', 'webp'];
  return null;
}
async function uploadPhoto(request, env) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.startsWith('multipart/form-data')) throw new ApiError(400, '사진 업로드 형식이 올바르지 않습니다.');
  const bytes = await readLimited(request, MAX_PHOTO_BYTES + 65536);
  let form;
  try { form = await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData(); }
  catch { throw new ApiError(400, '사진 업로드 형식이 올바르지 않습니다.'); }
  const file = form.get('file'), id = form.get('issueId'), category = form.get('category');
  if (!(file instanceof File) || !validId(id) || !['before', 'after'].includes(category)) throw new ApiError(400, '파일, 문제점 ID, 사진 구분을 확인하세요.');
  if (file.size > MAX_PHOTO_BYTES) throw new ApiError(413, '사진은 5MB 이하로 업로드하세요.');
  const data = new Uint8Array(await file.arrayBuffer());
  const detected = imageType(data);
  if (!detected || file.type !== detected[0]) throw new ApiError(400, 'JPEG, PNG, WebP 이미지 파일만 업로드할 수 있습니다.');
  const key = 'issues/' + id + '/' + category + '/' + crypto.randomUUID() + '.' + detected[1];
  await env.PHOTOS.put(key, data, { httpMetadata: { contentType: detected[0] }, customMetadata: { issueId: id, category } });
  return json({ ok: true, key, url: photoUrl(key), contentType: detected[0] }, 201);
}
const calendarDefinitions = {
  'as-events': {
    fields: ['id', 'startDate', 'endDate', 'yard', 'hullNo', 'asType', 'asDetail', 'workerInfo', 'carInfo', 'memo', 'createdById', 'createdByName', 'createdAt', 'updatedAt'],
    required: ['yard', 'asType', 'carInfo'],
    list: 'SELECT * FROM as_events ORDER BY start_date, end_date, id',
    get: 'SELECT * FROM as_events WHERE id = ?',
    remove: 'DELETE FROM as_events WHERE id = ?',
    insertOnly: `INSERT INTO as_events (
      id, start_date, end_date, yard, hull_no, as_type, as_detail, worker_info, car_info, memo,
      created_by_id, created_by_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING RETURNING *`,
    upsert: `INSERT INTO as_events (
      id, start_date, end_date, yard, hull_no, as_type, as_detail, worker_info, car_info, memo,
      created_by_id, created_by_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      start_date=excluded.start_date, end_date=excluded.end_date, yard=excluded.yard,
      hull_no=excluded.hull_no, as_type=excluded.as_type, as_detail=excluded.as_detail,
      worker_info=excluded.worker_info, car_info=excluded.car_info, memo=excluded.memo,
      updated_at=excluded.updated_at
    RETURNING *`,
  },
  'team-events': {
    fields: ['id', 'startDate', 'endDate', 'startTime', 'endTime', 'teamType', 'title', 'members', 'location', 'detail', 'createdById', 'createdByName', 'createdAt', 'updatedAt'],
    required: ['teamType', 'title'],
    list: 'SELECT * FROM team_events ORDER BY start_date, start_time, end_date, id',
    get: 'SELECT * FROM team_events WHERE id = ?',
    remove: 'DELETE FROM team_events WHERE id = ?',
    insertOnly: `INSERT INTO team_events (
      id, start_date, end_date, start_time, end_time, team_type, title, members, location, detail,
      created_by_id, created_by_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO NOTHING RETURNING *`,
    upsert: `INSERT INTO team_events (
      id, start_date, end_date, start_time, end_time, team_type, title, members, location, detail,
      created_by_id, created_by_name, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      start_date=excluded.start_date, end_date=excluded.end_date,
      start_time=excluded.start_time, end_time=excluded.end_time, team_type=excluded.team_type,
      title=excluded.title, members=excluded.members, location=excluded.location, detail=excluded.detail,
      updated_at=excluded.updated_at
    RETURNING *`,
  },
};
function calendarToClient(row, definition) {
  const event = {};
  for (const name of definition.fields) {
    const column = name.replace(/[A-Z]/g, letter => '_' + letter.toLowerCase());
    event[name] = String(row[column] ?? '');
  }
  return event;
}
async function readCalendars(env) {
  const current={};
  for(const type of ['as','team']) {
    const definition=calendarDefinitions[type+'-events'];
    const {results}=await env.DB.prepare(definition.list).all();
    current[type]=results.map(row=>calendarToClient(row,definition));
  }
  return current;
}
async function calendarBackupApi(request, env) {
  if(!env.DB) throw new ApiError(503,'데이터베이스 연결을 확인하세요.');
  if(request.method==='GET') return json({ok:true,backup:calendarBackup(await readCalendars(env))});
  const backup=await readJson(request);
  const mode=new URL(request.url).searchParams.get('mode')||'preview';
  if(!['preview','apply'].includes(mode)) throw new ApiError(400,'가져오기 방식을 확인하세요.');
  const before=await readCalendars(env);
  let plan;
  try{plan=planCalendarImport(backup,before);}catch(error){throw new ApiError(400,error.message);}
  if(mode==='preview') return json({ok:true,dryRun:true,report:plan.report});
  const now=new Date().toISOString();
  const statements=plan.candidates.map(({type,event})=>{
    const definition=calendarDefinitions[type+'-events'];
    const saved={...event,createdAt:event.createdAt||now,updatedAt:event.updatedAt||event.createdAt||now};
    return env.DB.prepare(definition.insertOnly).bind(...definition.fields.map(name=>saved[name]));
  });
  // D1 batches execute transactionally, including both calendar tables.
  const results=statements.length?await env.DB.batch(statements):[];
  const inserted={as:[],team:[]};
  results.forEach((result,index)=>{if(result.meta?.changes>0){const row=plan.candidates[index];inserted[row.type].push(row.event.id);}});
  // Re-read after DO NOTHING to report concurrent inserts as duplicates or conflicts.
  const current=await readCalendars(env), after=planCalendarImport(backup,current).report;
  for(const type of ['as','team']) {
    after[type].insertedIds=inserted[type];
    after[type].duplicateIds=after[type].duplicateIds.filter(id=>!inserted[type].includes(id));
  }
  return json({ok:true,dryRun:false,report:after});
}
async function calendarApi(request, env, collection, id) {
  if (!env.DB) throw new ApiError(503, '데이터베이스 연결을 확인하세요.');
  const definition = calendarDefinitions[collection];
  if (!id && request.method === 'GET') {
    const { results } = await env.DB.prepare(definition.list).all();
    return json({ ok: true, events: results.map(row => calendarToClient(row, definition)) });
  }
  if (!validId(id)) throw new ApiError(400, '일정 ID가 올바르지 않습니다.');
  if (request.method === 'DELETE') {
    const result = await env.DB.prepare(definition.remove).bind(id).run();
    return json({ ok: true, id, deleted: result.meta?.changes > 0 });
  }
  const body = await readJson(request);
  if (!body || typeof body !== 'object' || Array.isArray(body) || (body.id !== undefined && body.id !== id)) {
    throw new ApiError(400, '일정 데이터 또는 ID가 올바르지 않습니다.');
  }
  let event;
  try { event=normalizeCalendar(collection==='as-events'?'as':'team',body,id); }
  catch(error) { throw new ApiError(400,error.message); }
  const now = new Date().toISOString();
  if (event.createdAt && !Number.isFinite(Date.parse(event.createdAt))) throw new ApiError(400, '등록 시각이 올바르지 않습니다.');
  event.createdAt = event.createdAt ? new Date(event.createdAt).toISOString() : now;
  event.updatedAt = now;
  // Import old browser backups without overwriting a newer shared record, including on retry.
  const importOnly = new URL(request.url).searchParams.get('migration') === '1';
  const sql = importOnly ? definition.insertOnly : definition.upsert;
  let saved = await env.DB.prepare(sql).bind(...definition.fields.map(name => event[name])).first();
  if (!saved && importOnly) saved = await env.DB.prepare(definition.get).bind(id).first();
  if (!saved) throw new ApiError(409, '일정이 변경되었습니다. 다시 불러온 뒤 재시도하세요.');
  return json({ ok: true, event: calendarToClient(saved, definition) });
}
// Read-only fire integration. Mirrors AdminStatus.jsx at reference commit 7a6472a.
// The original browser uses local dates; this Korean portal uses Asia/Seoul.
const FIRE_OFFSET_MS = 9 * 60 * 60 * 1000;
function fireTime(value) {
  if (typeof value !== 'string' || !value.trim()) return NaN;
  const date = value.trim();
  // Legacy timestamps without a zone represent local Korean time.
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(date) ? date + 'T00:00:00+09:00'
    : /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(date) ? date + '+09:00' : date);
}
function fireIdentity(value) {
  return typeof value === 'string' && value.length ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : null;
}
function fireAggregate(fires, history, year, month) {
  const latest = new Map();
  for (const entry of history) {
    if (!entry || typeof entry !== 'object') continue;
    const no = fireIdentity(entry.no), time = fireTime(entry.inspected_at);
    const local = new Date(time + FIRE_OFFSET_MS);
    if (no === null || !Number.isFinite(time) || local.getUTCFullYear() !== year || local.getUTCMonth() + 1 !== month) continue;
    // Stable first row on equal timestamps, as in the source's stable sort.
    if (!latest.has(no) || time > latest.get(no).time) latest.set(no, { time, status: entry.status });
  }
  const groups = new Map();
  for (const fire of fires) {
    if (!fire || typeof fire !== 'object' || Array.isArray(fire)) continue;
    const company = typeof fire.company === 'string' && fire.company.trim() ? fire.company : '미지정';
    if (!groups.has(company)) groups.set(company, { company, total: 0, normal: 0, abnormal: 0, pending: 0, completed: 0 });
    const row = groups.get(company), checked = latest.get(fireIdentity(fire.no));
    row.total++;
    if (!checked) row.pending++;
    else {
      row.completed++;
      if (checked.status === '정상') row.normal++;
      if (checked.status === '이상') row.abnormal++;
    }
  }
  const companies = [...groups.values()].map(({ completed, ...row }) => ({ ...row, inspectionRate: Math.round(completed / row.total * 100) }));
  const summary = { total: 0, normal: 0, abnormal: 0, pending: 0, inspectionRate: 0 };
  for (const row of companies) for (const field of ['total', 'normal', 'abnormal', 'pending']) summary[field] += row[field];
  // Source subtotal deliberately counts only recognized statuses, unlike company rates.
  summary.inspectionRate = summary.total ? Math.round((summary.normal + summary.abnormal) / summary.total * 100) : 0;
  return { ok: true, year, month, companies, summary };
}
function fireFailure(kind, table, status = 0) {
  // Never log remote bodies, URLs, headers, credentials or exception messages.
  console.error('Fire status upstream failure', { kind, table, status });
  return new ApiError(kind === 'timeout' ? 504 : 502, '소화기 점검 현황을 불러오지 못했습니다. 잠시 후 다시 시도하세요.');
}
async function fireRows(env, table, query, signal) {
  const rows = [];
  for (let offset = 0; offset < 50000;) {
    const url = new URL('/rest/v1/' + table, env.FIRE_SUPABASE_URL);
    url.search = new URLSearchParams({ ...query, limit: '1000', offset: String(offset) }).toString();
    let response;
    try {
      response = await fetch(url, { method: 'GET', headers: {
        apikey: env.FIRE_SUPABASE_KEY, Accept: 'application/json', Prefer: 'count=exact',
      }, signal, redirect: 'manual' });
    } catch { throw fireFailure(signal.aborted ? 'timeout' : 'network', table); }
    // workerd supports manual/follow only. Never forward credentials to redirects.
    if (response.status >= 300 && response.status < 400) throw fireFailure('unexpected_redirect', table, response.status);
    if (!response.ok) {
      const kind = [401, 403].includes(response.status) ? 'access_denied' : response.status >= 500 ? 'unavailable' : 'query_rejected';
      throw fireFailure(kind, table, response.status);
    }
    let data;
    try { data = await response.json(); }
    catch { throw fireFailure(signal.aborted ? 'timeout' : 'invalid_json', table); }
    if (!Array.isArray(data)) throw fireFailure('invalid_shape', table);
    const range = response.headers.get('Content-Range') || '';
    const totalText = range.split('/')[1];
    if (!/^\d+$/.test(totalText || '')) throw fireFailure('invalid_range', table);
    const total = Number(totalText);
    if (total > 50000 || (data.length === 0 && offset < total)) throw fireFailure('incomplete_result', table);
    rows.push(...data); offset += data.length;
    if (offset >= total) return rows;
  }
  throw fireFailure('incomplete_result', table);
}
async function fireStatus(url, env) {
  const yearText = url.searchParams.get('year'), monthText = url.searchParams.get('month');
  if (url.searchParams.getAll('year').length !== 1 || url.searchParams.getAll('month').length !== 1 ||
      !/^\d{4}$/.test(yearText || '') || Number(yearText) < 1900 || Number(yearText) > 9998 ||
      !/^(0?[1-9]|1[0-2])$/.test(monthText || '')) throw new ApiError(400, '연도(1900~9998)와 월(1~12)을 올바르게 선택하세요.');
  if (!env.FIRE_SUPABASE_URL || !env.FIRE_SUPABASE_KEY) throw new ApiError(503, '소화기 현황 연결 설정이 필요합니다. 관리자에게 문의하세요.');
  let endpoint;
  try { endpoint = new URL(env.FIRE_SUPABASE_URL); } catch {}
  if (!endpoint || endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
      endpoint.pathname !== '/' || endpoint.search || endpoint.hash || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(env.FIRE_SUPABASE_KEY)) {
    throw new ApiError(503, '소화기 현황 연결 설정을 확인해 주세요.');
  }
  const year = Number(yearText), month = Number(monthText);
  const start = new Date(Date.UTC(year, month - 1, 1) - FIRE_OFFSET_MS).toISOString();
  const end = new Date(Date.UTC(year, month, 1) - FIRE_OFFSET_MS).toISOString();
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 12000);
  try {
    const [fires, history] = await Promise.all([
      fireRows(env, 'fire_extinguishers', { select: 'no,company', order: 'no.asc' }, controller.signal),
      fireRows(env, 'fire_inspection_history', { select: 'no,status,inspected_at', order: 'inspected_at.desc',
        and: `(inspected_at.gte.${start},inspected_at.lt.${end})` }, controller.signal),
    ]);
    return json(fireAggregate(fires, history, year, month));
  } finally { clearTimeout(timer); controller.abort(); }
}
async function route(request, env, context) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
  const url = new URL(request.url), method = request.method;
  // CORS is separate from authentication; all record and file APIs require a server session.
  const origin = request.headers.get('Origin');
  if (origin && origin !== ALLOWED_ORIGIN && !['GET', 'HEAD'].includes(method)) throw new ApiError(403, '허용되지 않은 요청 출처입니다.');
  if (url.pathname === '/api/fire-status') {
    if (method !== 'GET') throw new ApiError(405, '소화기 현황은 조회만 가능합니다.');
    return fireStatus(url, env);
  }
  if (url.pathname.startsWith('/api/auth/')) return json({ok:true,...await authApi(request,env)});
  if (url.pathname === '/api/health' && method === 'GET') {
    let database=false;try{database=!!env.DB&&(await env.DB.prepare('SELECT 1 AS ok').first())?.ok===1;}catch{}
    return json({ok:database&&!!env.PHOTOS,database,photos:!!env.PHOTOS},database&&env.PHOTOS?200:503);
  }
  const user=await authenticate(request,env);
  context.user=user;
  if (url.pathname.startsWith('/api/business/')) {
    const result=await businessApi(request,env,user);
    if(result instanceof Response){const headers=new Headers(result.headers);for(const [k,v] of Object.entries(corsHeaders))headers.set(k,v);return new Response(result.body,{status:result.status,headers});}
    return json({ok:true,...result});
  }
  if ((url.pathname==='/api/calendars/export' && method==='GET') ||
      (url.pathname==='/api/calendars/import' && method==='POST')) return calendarBackupApi(request,env);
  const calendarMatch = url.pathname.match(/^\/api\/(as-events|team-events)(?:\/([^/]+))?$/);
  if (calendarMatch && ((!calendarMatch[2] && method === 'GET') || (calendarMatch[2] && ['PUT', 'DELETE'].includes(method)))) {
    return calendarApi(request, env, calendarMatch[1], calendarMatch[2]);
  }
  if (url.pathname.startsWith('/api/photos/') && ['GET', 'DELETE'].includes(method)) {
    if (!env.PHOTOS) throw new ApiError(503, '사진 저장소 연결을 확인하세요.');
    let key;
    try { key = decodeURIComponent(url.pathname.slice('/api/photos/'.length)); } catch { throw new ApiError(400, '사진 경로가 올바르지 않습니다.'); }
    if (!validKey(key)) throw new ApiError(400, '사진 경로가 올바르지 않습니다.');
    if (method === 'DELETE') {
      if (!env.DB) throw new ApiError(503, '데이터베이스 연결을 확인하세요.');
      if ((await referencedKeys(env)).has(key)) return json({ ok: true, deleted: false, reason: 'referenced' });
      await env.PHOTOS.delete(key);
      return json({ ok: true, deleted: true });
    }
    const object = await env.PHOTOS.get(key);
    if (!object) throw new ApiError(404, '사진을 찾을 수 없습니다.');
    const headers = new Headers(corsHeaders);
    object.writeHttpMetadata(headers);
    headers.set('ETag', object.httpEtag);
    headers.set('Cache-Control', 'private, no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    if (request.headers.get('If-None-Match') === object.httpEtag) return new Response(null, { status: 304, headers });
    return new Response(object.body, { headers });
  }
  if (url.pathname === '/api/issues' && method === 'GET') {
    if (!env.DB) throw new ApiError(503, '데이터베이스 연결을 확인하세요.');
    const { results } = await env.DB.prepare("SELECT * FROM issues ORDER BY COALESCE(NULLIF(updated_at, ''), created_at, '') DESC, id DESC").all();
    return json({ ok: true, issues: results.map(toIssue) });
  }
  if (url.pathname==='/api/issues/draft' && method==='GET') {
    const id=crypto.randomUUID();return json({ok:true,id,issueNo:'HPM-'+id,date:koreanToday(),reporter:user.name});
  }
  const issueMatch = url.pathname.match(/^\/api\/issues\/([A-Za-z0-9_-]{1,128})$/);
  if ((url.pathname === '/api/photos' && method === 'POST') ||
      (url.pathname === '/api/issues/bulk-delete' && method === 'POST') ||
      (issueMatch && ['PUT', 'DELETE'].includes(method))) {
    if (!env.DB || !env.PHOTOS) throw new ApiError(503, 'DB 및 PHOTOS 연결을 확인하세요.');
    if (url.pathname === '/api/photos') return uploadPhoto(request, env);
    if (method === 'POST') {
      const body = await readJson(request);
      if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 100 || body.ids.some(id => !validId(id))) {
        throw new ApiError(400, '삭제할 ID를 1~100개 지정하세요.');
      }
      for(const id of body.ids){const row=await env.DB.prepare('SELECT reporter_id FROM issues WHERE id=?').bind(id).first();if(row&&user.role!=='admin'&&row.reporter_id!==user.id)throw new ApiError(403,'본인이 등록한 문제점만 삭제할 수 있습니다.');}
      return deleteIssues(env, [...new Set(body.ids)]);
    }
    if(method==='DELETE'){const row=await env.DB.prepare('SELECT reporter_id FROM issues WHERE id=?').bind(issueMatch[1]).first();if(row&&user.role!=='admin'&&row.reporter_id!==user.id)throw new ApiError(403,'본인이 등록한 문제점만 삭제할 수 있습니다.');}
    return method === 'PUT' ? saveIssue(request.clone(), env, issueMatch[1],user) : deleteIssues(env, [issueMatch[1]]);
  }
  throw new ApiError(404, '요청한 API를 찾을 수 없습니다.');
}
export default {
  async fetch(request, env) {
    try {
      const context={},response=await route(request,env,context);
      if(response.ok)await auditRequest(env,context.user,request);
      return response;
    }
    catch (error) {
      if (error instanceof ApiError || error instanceof BusinessError) {
        const response=json({ok:false,error:error.message,code:error.code||(error.status===403?'FORBIDDEN':undefined),...(error.retryAfterSeconds?{retryAfterSeconds:error.retryAfterSeconds}:{})},error.status);
        if(error.retryAfterSeconds)response.headers.set('Retry-After',String(error.retryAfterSeconds));
        return response;
      }
      console.error('Worker request failed. Check database schema and storage bindings.');
      return json({ ok: false, error: '서버 처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.' }, 500);
    }
  },
};
