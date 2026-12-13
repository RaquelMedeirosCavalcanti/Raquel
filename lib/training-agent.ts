import {env} from 'cloudflare:workers';
import {defaultsForUser} from './training-plan';
import {trainingArguments,trainingTools,type TrainingToolName} from './training-tools.ts';
import {ordered,planMutation,revisionFor,scopeRevision,stableJson,withRevision,type PlanningMutation} from './training-planning.ts';
import {normalizeSessionDistances} from './distances.ts';
import {sessionExercises as prescriptionExercises} from './strength-series.ts';
import {sessionKind} from './modalities.ts';
import {garminConfigured,readSyncState,syncGarmin} from './garmin-sync';
import {sessionsForUser} from './session-store';
import type {Session} from './runs.ts';
import {reconcileIntervalsCalendar} from './intervals-connection';

type Stored={id:string;user_id:string;data:string;updated_at:string};
type Saved={operationId:string;saved:true;verified:true;persistedIds:string[];replacedIds:string[];preserved:PlanningMutation['preserved'];sessions:unknown[]};
function db(){if(!env.DB)throw Error('Banco indisponível.');return env.DB.withSession('first-primary');}
async function snapshot(database:ReturnType<typeof db>,userId:string){
 const {results}=await database.prepare('SELECT id,user_id,data,updated_at FROM run_sessions WHERE user_id=? ORDER BY id').bind(userId).all<Stored>();
 const rows=new Map(results.map(r=>[r.id,r]));
 const stored=results.map(r=>JSON.parse(r.data) as Session&{deleted?:boolean});
 return {rows,sessions:[...defaultsForUser(userId).filter(s=>!rows.has(s.id)),...stored.filter(s=>!s.deleted)].map(normalizeSessionDistances).map(s=>sessionKind(s)==='strength'&&!s.exercises?{...s,exercises:prescriptionExercises(s)}:s)};
}
async function acquire(database:ReturnType<typeof db>,userId:string){
 const now=Date.now(),until=now+300000;
 const initial=JSON.stringify({enabled:true,since:new Date().toISOString().slice(0,10),completed:0,imported:0,review:[]});
 const r=await database.prepare('INSERT INTO garmin_sync(user_id,data,lock_until) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET lock_until=excluded.lock_until WHERE garmin_sync.lock_until < ?').bind(userId,initial,until,now).run();
 if(r.meta.changes!==1)throw Error('Há uma sincronização ou gravação em andamento. Aguarde e tente novamente.');
 return until;
}
async function release(database:ReturnType<typeof db>,userId:string,until:number){await database.prepare('UPDATE garmin_sync SET lock_until=0 WHERE user_id=? AND lock_until=?').bind(userId,until).run();}
export async function runTrainingTool(name:string,input:unknown):Promise<unknown>{
 const userId=env.OWNER_USER_ID;if(!userId)throw Error('Proprietária não configurada.');
 if(name==='garmin_sync_status'){
  const activities=(await sessionsForUser(userId)).filter(s=>s.sourceId?.startsWith('garmin:')).map(s=>({id:s.id,date:s.actualDate,title:s.title,kind:sessionKind(s),status:s.status,timeSeconds:s.time,calories:s.calories,avgHr:s.avgHr,distanceKm:s.distance,paceSecondsPerKm:s.distance&&s.time?s.time/s.distance:null}));
  return {dataSource:'cloudflare',configured:garminConfigured(env.SITE_OWNER_EMAIL||''),state:await readSyncState(userId),activities};
 }
 if(name==='sync_garmin_runs'){
  const intervalsCalendar=await reconcileIntervalsCalendar(userId);
  const imported=await syncGarmin(userId,env.SITE_OWNER_EMAIL||'');
  return {...imported,intervalsCalendar};
 }
 if(!Object.hasOwn(trainingArguments,name))throw Error('Ferramenta desconhecida.');
 const tool=name as TrainingToolName,args=trainingArguments[tool].parse(input??{}),database=db();
 if(tool==='list_training_sessions'){
  const a=trainingArguments.list_training_sessions.parse(args);
  if(a.startDate&&a.endDate&&a.startDate>a.endDate)throw Error('O período inicial deve vir antes do final.');
  const {sessions}=await snapshot(database,userId);
  const filtered=ordered(sessions.filter(s=>(!a.startDate||s.date>=a.startDate)&&(!a.endDate||s.date<=a.endDate)&&(!a.kind||sessionKind(s)===a.kind)&&(!a.status||s.status===a.status)));
  return {dataSource:'cloudflare',units:{time:'seconds',pace:'seconds/km',distance:'km',heartRate:'bpm'},scopeRevision:await scopeRevision(filtered),total:filtered.length,nextOffset:a.offset+a.limit<filtered.length?a.offset+a.limit:null,sessions:await Promise.all(filtered.slice(a.offset,a.offset+a.limit).map(withRevision))};
 }
 if(tool==='verify_training_sessions'){
  const a=trainingArguments.verify_training_sessions.parse(args),{rows,sessions}=await snapshot(database,userId);
  return {dataSource:'cloudflare',records:await Promise.all(a.ids.map(async id=>{const row=rows.get(id),session=sessions.find(s=>s.id===id);return {id,persisted:!!row,deleted:row?!!JSON.parse(row.data).deleted:false,session:session?await withRevision(session):null};}))};
 }
 const dryRun=tool==='replace_training_week'&&trainingArguments.replace_training_week.parse(args).dryRun;
 const clean={...args} as Record<string,unknown>;delete clean.expectedRevision;delete clean.dryRun;
 const requestHash=await revisionFor([tool,clean]);
 const requestId='requestId' in args?args.requestId:await revisionFor(args);
 const operationId=await revisionFor([userId,tool,requestId]);
 const previous=await database.prepare('SELECT request_hash,data FROM training_plan_operations WHERE id=? AND user_id=?').bind(operationId,userId).first<{request_hash:string;data:string}>();
 if(previous){
  if(previous.request_hash!==requestHash)throw Error('requestId já foi usado para outro conteúdo. Use um novo identificador.');
  const saved=JSON.parse(previous.data).receipt as Saved;
  return {...saved,replayed:true,current:saved.persistedIds.length?await runTrainingTool('verify_training_sessions',{ids:saved.persistedIds}):{records:[]}};
 }
 const lock=await acquire(database,userId);
 try{
  const before=await snapshot(database,userId),mutation=await planMutation(tool,args,before.sessions,userId);
  if(dryRun)return {dataSource:'cloudflare',dryRun:true,saved:false,scopeRevision:mutation.scopeBefore,remove:mutation.changes.filter(c=>c.after.deleted).map(c=>c.before),add:mutation.changes.filter(c=>!c.after.deleted).map(c=>c.after),preserved:mutation.preserved};
  const stamp=new Date().toISOString();
  const statements:D1PreparedStatement[]=[];
  // Guard the stored snapshot inside the same transaction as the writes. One
  // JSON bulk statement keeps a full week within D1 query/parameter limits.
  const expectedRows=JSON.stringify([...before.rows.values()].map(r=>[r.id,r.data]));
  const payload=JSON.stringify(mutation.changes.map(({after})=>({id:after.id,data:JSON.stringify(after)})));
  statements.push(database.prepare("SELECT json(CASE WHEN (SELECT json_group_array(json_array(id,data)) FROM (SELECT id,data FROM run_sessions WHERE user_id=? ORDER BY id))=? THEN 'true' ELSE 'stale_training_plan' END)").bind(userId,expectedRows));
  statements.push(database.prepare("SELECT json(CASE WHEN NOT EXISTS(SELECT 1 FROM run_sessions r JOIN json_each(?) p ON r.id=json_extract(p.value,'$.id') WHERE r.user_id<>?) THEN 'true' ELSE 'stale_training_plan' END)").bind(payload,userId));
  statements.push(database.prepare("INSERT INTO run_sessions(id,user_id,data,updated_at) SELECT json_extract(value,'$.id'),?,json_extract(value,'$.data'),? FROM json_each(?) WHERE true ON CONFLICT(id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at WHERE run_sessions.user_id=excluded.user_id").bind(userId,stamp,payload));
  const persistedIds=mutation.changes.filter(c=>!c.after.deleted).map(c=>c.after.id),replacedIds=mutation.changes.filter(c=>c.after.deleted).map(c=>c.after.id);
  const receipt:Saved={operationId,saved:true,verified:true,persistedIds,replacedIds,preserved:mutation.preserved,sessions:await Promise.all(mutation.changes.filter(c=>!c.after.deleted).map(c=>withRevision(c.after)))};
  statements.push(database.prepare('INSERT INTO training_plan_operations(id,user_id,operation,request_hash,data,created_at) VALUES(?,?,?,?,?,?)').bind(operationId,userId,tool,requestHash,JSON.stringify({receipt,before:mutation.changes.map(c=>({id:c.after.id,row:before.rows.get(c.after.id)??null})),after:mutation.changes.map(c=>c.after)}),stamp));
  await database.batch(statements);
  const readBack=await snapshot(database,userId);
  for(const change of mutation.changes){const row=readBack.rows.get(change.after.id);if(!row||stableJson(JSON.parse(row.data))!==stableJson(change.after))throw Error('A gravação ocorreu, mas os dados mudaram antes da conferência. Consulte os IDs novamente.');}
  return {...receipt,dataSource:'cloudflare'};
 }finally{await release(database,userId,lock);}
}

export {trainingTools};
