import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import ts from 'typescript';
import * as tools from '../lib/training-tools.ts';
import * as planning from '../lib/training-planning.ts';
import * as distances from '../lib/distances.ts';
import * as modalities from '../lib/modalities.ts';
const base=(id,date='2026-12-14')=>({id,date,actualDate:'',kind:'run',title:'Original',status:'planned',hasPlan:true,plannedDistance:5,plannedTime:null,plannedPace:null,planNotes:'',distance:null,time:null,effort:null,notes:''});
function harness(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec('CREATE TABLE run_sessions(id TEXT PRIMARY KEY,user_id TEXT,data TEXT,updated_at TEXT);CREATE TABLE garmin_sync(user_id TEXT PRIMARY KEY,data TEXT,lock_until INTEGER);');
 sqlite.exec(readFileSync(new URL('../drizzle/0004_training_plan_operations.sql',import.meta.url),'utf8'));
 let beforeBatch;
 const database={withSession:()=>database,prepare(sql){let params=[];const statement={sql,get params(){return params},bind(...p){params=p;return statement;},async all(){return {results:sqlite.prepare(sql).all(...params)};},async first(){return sqlite.prepare(sql).get(...params)??null;},async run(){const r=sqlite.prepare(sql).run(...params);return {meta:{changes:Number(r.changes)}};}};return statement;},async batch(statements){if(beforeBatch){const fn=beforeBatch;beforeBatch=undefined;fn();}sqlite.exec('BEGIN');try{const r=statements.map(s=>sqlite.prepare(s.sql).all(...s.params));sqlite.exec('COMMIT');return r;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 const env={DB:database,OWNER_USER_ID:'owner',SITE_OWNER_EMAIL:'owner@test.example'};
 const calls=[];
 const defaults=[base('original')];
 const imports={'cloudflare:workers':{env},'./training-plan':{defaultsForUser:()=>defaults},'./training-tools.ts':tools,'./training-planning.ts':planning,'./distances.ts':distances,'./strength-series.ts':{sessionExercises:s=>s.exercises??[]},'./modalities.ts':modalities,'./garmin-sync':{garminConfigured:()=>true,readSyncState:async()=>({enabled:true}),syncGarmin:async()=>({completed:2})},'./session-store':{sessionsForUser:async()=>[]},'./intervals-connection':{reconcileIntervalsCalendar:async owner=>{calls.push(owner);return {removed:3};}}};
 const code=ts.transpileModule(readFileSync(new URL('../lib/training-agent.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};new Function('exports','require',code)(exports,id=>{if(!(id in imports))throw Error(id);return imports[id];});
 const insert=s=>sqlite.prepare('INSERT OR REPLACE INTO run_sessions VALUES(?,?,?,?)').run(s.id,'owner',JSON.stringify(s),'stamp');
 return {run:exports.runTrainingTool,sqlite,insert,calls,beforeBatch:fn=>{beforeBatch=fn}};
}
test('create and update are persisted, confirmed, and idempotent; conflicting request IDs and stale edits do not write',async()=>{
 const h=harness(),args={requestId:'new-run',session:{date:'2026-12-15',kind:'run',title:'Novo',plannedDistance:4}};
 const created=await h.run('create_training_session',args);
 assert.equal(created.saved,true);assert.equal(created.verified,true);assert.equal(created.persistedIds.length,1);
 const repeated=await h.run('create_training_session',args);
 assert.equal(repeated.replayed,true);assert.equal(h.sqlite.prepare('SELECT count(*) AS n FROM run_sessions').get().n,1);
 await assert.rejects(()=>h.run('create_training_session',{...args,session:{...args.session,title:'Outro'}}),/requestId/);
 const list=await h.run('list_training_sessions',{}),session=list.sessions.find(s=>s.title==='Novo');
 const patch={id:session.id,expectedRevision:session.revision,patch:{title:'Atualizado',plannedDistance:6}};
 assert.equal((await h.run('update_training_session',patch)).verified,true);
 assert.equal((await h.run('update_training_session',patch)).replayed,true);
 await assert.rejects(()=>h.run('update_training_session',{...patch,patch:{title:'Edição com versão antiga'}}),/alterado/);
 const verified=await h.run('verify_training_sessions',{ids:[session.id]});
 assert.equal(verified.records[0].persisted,true);assert.equal(verified.records[0].session.title,'Atualizado');
 assert.equal(h.sqlite.prepare('SELECT count(*) AS n FROM training_plan_operations').get().n,2);
});
test('weekly preview is read-only, then replacement tombstones only pending plans and retains a recovery copy',async()=>{
 const h=harness(),completed={...base('done','2026-12-16'),status:'completed',actualDate:'2026-12-01',distance:5,time:1800};h.insert(completed);
 const listed=await h.run('list_training_sessions',{startDate:'2026-12-14',endDate:'2026-12-20',kind:'run'});
 const args={requestId:'replace',weekStart:'2026-12-14',kinds:['run'],expectedRevision:listed.scopeRevision,sessions:[{key:'sun',date:'2026-12-20',kind:'run',title:'Leve',plannedDistance:6}]};
 const preview=await h.run('replace_training_week',args);assert.equal(preview.saved,false);assert.equal(preview.preserved[0].id,'done');
 assert.equal(h.sqlite.prepare('SELECT count(*) AS n FROM run_sessions').get().n,1);
 const saved=await h.run('replace_training_week',{...args,dryRun:false});assert.equal(saved.verified,true);
 assert.equal(JSON.parse(h.sqlite.prepare('SELECT data FROM run_sessions WHERE id=?').get('original').data).deleted,true);
 assert.deepEqual(JSON.parse(h.sqlite.prepare('SELECT data FROM run_sessions WHERE id=?').get('done').data),completed);
 const record=JSON.parse(h.sqlite.prepare('SELECT data FROM training_plan_operations').get().data);
 assert.equal(record.before.find(r=>r.id==='original').row,null);assert.equal(record.after[0].title,'Original');
 assert.equal((await h.run('replace_training_week',{...args,dryRun:false})).replayed,true);
});
test('transaction guards roll back every change and receipt when the app changes a planned row after preparation',async()=>{
 const h=harness();h.insert(base('original'));
 const listed=await h.run('list_training_sessions',{startDate:'2026-12-14',endDate:'2026-12-20',kind:'run'});
 h.beforeBatch(()=>h.insert({...base('original'),notes:'Edição concorrente'}));
 await assert.rejects(()=>h.run('replace_training_week',{requestId:'race',weekStart:'2026-12-14',kinds:['run'],expectedRevision:listed.scopeRevision,sessions:[{key:'sun',date:'2026-12-20',kind:'run',title:'Novo'}],dryRun:false}));
 const rows=h.sqlite.prepare('SELECT data FROM run_sessions').all();assert.equal(rows.length,1);assert.equal(JSON.parse(rows[0].data).notes,'Edição concorrente');
 assert.equal(h.sqlite.prepare('SELECT count(*) AS n FROM training_plan_operations').get().n,0);
 assert.equal(h.sqlite.prepare('SELECT lock_until FROM garmin_sync').get().lock_until,0);
});
test('active Garmin lock blocks writes and leaves sessions untouched',async()=>{
 const h=harness();h.sqlite.prepare('INSERT INTO garmin_sync VALUES(?,?,?)').run('owner','{}',Date.now()+60000);
 await assert.rejects(()=>h.run('create_training_session',{requestId:'blocked',session:{date:'2026-12-14',kind:'run',title:'Novo'}}),/andamento/);
 assert.equal(h.sqlite.prepare('SELECT count(*) AS n FROM run_sessions').get().n,0);
});

test('keeps connection status read-only and reconciles cancelled exports only during a synchronization command',async()=>{
 const h=harness();try{
  await h.run('garmin_sync_status',{});assert.deepEqual(h.calls,[]);
  const result=await h.run('sync_garmin_runs',{});
  assert.deepEqual(h.calls,['owner']);assert.equal(result.intervalsCalendar.removed,3);assert.equal(result.completed,2);
 }finally{h.sqlite.close();}
});
