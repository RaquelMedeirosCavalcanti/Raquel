import {trainingArguments,type TrainingToolName} from './training-tools.ts';
import {validateSession,type Session,type Exercise} from './runs.ts';
import {normalizeSessionDistances} from './distances.ts';
import {sessionKind} from './modalities.ts';

export function stableJson(value:unknown):string {
 if(Array.isArray(value))return '['+value.map(stableJson).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value).filter(([,v])=>v!==undefined).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+stableJson(v)).join(',')+'}';
 return JSON.stringify(value);
}
export async function revisionFor(value:unknown){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(stableJson(value)))),b=>b.toString(16).padStart(2,'0')).join('');}
export const ordered=(sessions:Session[])=>[...sessions].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
export const scopeRevision=(sessions:Session[])=>revisionFor(ordered(sessions));
export async function withRevision(session:Session){return {...session,revision:await revisionFor(session)};}
export function protectedReasons(s:Session):string[]{
 const reasons:string[]=[];
 if(s.status!=='planned')reasons.push('situação '+s.status);
 if(s.sourceId)reasons.push('atividade sincronizada');
 if(s.actualDate||[s.distance,s.time,s.effort,s.avgHr,s.calories].some(v=>v!=null))reasons.push('resultados registrados');
 if(s.notes?.trim()||s.strengthLog?.trim()||s.feedback)reasons.push('anotações registradas');
 if(s.exercises?.some(e=>e.load?.trim()||e.actualReps?.trim()))reasons.push('cargas ou repetições registradas');
 return reasons;
}
type PlanInput=ReturnType<typeof trainingArguments.create_training_session.parse>['session'];
function makeSession(id:string,input:PlanInput):Session {
 const s:Session={id,hasPlan:true,actualDate:'',status:'planned',plannedDistance:null,plannedTime:null,plannedPace:null,planNotes:'',distance:null,time:null,effort:null,notes:'',...input,exercises:input.exercises?.map(e=>({...e,load:e.load??''}))};
 return checked(s);
}
function checked(s:Session):Session {
 const error=validateSession(s);if(error)throw Error(error);
 if(s.plannedPaceMin&&s.plannedPaceMax&&s.plannedPaceMin>s.plannedPaceMax)throw Error('O pace mínimo deve ser menor ou igual ao máximo.');
 return normalizeSessionDistances(s);
}
const normalizedName=(name:string)=>name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
function mergeExercises(before:Exercise[],incoming:NonNullable<PlanInput['exercises']>):Exercise[]{
 const previous=new Map<string,Exercise>();
 for(const e of before){const name=normalizedName(e.name);if(previous.has(name))throw Error('Há exercícios repetidos; edite as cargas pelo aplicativo antes de substituir a lista.');previous.set(name,e);}
 const names=incoming.map(e=>normalizedName(e.name));
 if(new Set(names).size!==names.length)throw Error('Informe nomes de exercícios distintos.');
 for(const e of before)if((e.load?.trim()||e.actualReps?.trim())&&!names.includes(normalizedName(e.name)))throw Error('Não é possível remover um exercício com carga ou repetições registradas.');
 return incoming.map(e=>({...previous.get(normalizedName(e.name)),...e,load:e.load??previous.get(normalizedName(e.name))?.load??''}));
}
export type PlanningChange={before:Session|null;after:Session&{deleted?:boolean}};
export type PlanningMutation={changes:PlanningChange[];preserved:{id:string;reasons:string[]}[];scopeBefore?:string};
export async function planMutation(name:TrainingToolName,args:unknown,existing:Session[],userId:string):Promise<PlanningMutation> {
 if(name==='create_training_session'){
  const a=trainingArguments[name].parse(args),id='agent:'+(await revisionFor([userId,a.requestId])).slice(0,32),after=makeSession(id,a.session);
  if(existing.some(s=>s.id===id))throw Error('Este identificador de cadastro já foi usado. Consulte o treino existente.');
  return {changes:[{before:null,after}],preserved:[]};
 }
 if(name==='update_training_session'){
  const a=trainingArguments[name].parse(args),before=existing.find(s=>s.id===a.id);
  if(!before)throw Error('Treino não encontrado.');
  if(await revisionFor(before)!==a.expectedRevision)throw Error('O treino foi alterado. Consulte novamente antes de editar.');
  if(before.status!=='planned'||before.sourceId||before.actualDate||[before.distance,before.time,before.effort,before.avgHr,before.calories].some(v=>v!=null))throw Error('A realização e os dados Garmin são preservados. Edite apenas treinos ainda planejados.');
  const after=checked({...before,...a.patch,exercises:a.patch.exercises?mergeExercises(before.exercises||[],a.patch.exercises):before.exercises});
  return {changes:[{before,after}],preserved:[]};
 }
 if(name!=='replace_training_week')throw Error('Operação de planejamento inválida.');
 const a=trainingArguments[name].parse(args),end=new Date(a.weekStart+'T12:00:00Z');
 if(end.getUTCDay()!==1)throw Error('weekStart deve ser uma segunda-feira.');
 end.setUTCDate(end.getUTCDate()+6);const weekEnd=end.toISOString().slice(0,10);
 if(new Set(a.kinds).size!==a.kinds.length)throw Error('As modalidades não devem se repetir.');
 const week=existing.filter(s=>s.date>=a.weekStart&&s.date<=weekEnd);
 const revisionScope=a.kinds.length===1?week.filter(s=>sessionKind(s)===a.kinds[0]):week;
 const scopeBefore=await scopeRevision(revisionScope);
 if(scopeBefore!==a.expectedRevision)throw Error('O planejamento desta semana foi alterado. Consulte a semana novamente.');
 if(new Set(a.sessions.map(s=>s.key)).size!==a.sessions.length)throw Error('As keys dos treinos devem ser distintas.');
 for(const s of a.sessions)if(s.date<a.weekStart||s.date>weekEnd||!a.kinds.includes(s.kind))throw Error('Todos os novos treinos devem pertencer à semana e às modalidades selecionadas.');
 const preserved=week.filter(s=>a.kinds.includes(sessionKind(s) as typeof a.kinds[number])&&protectedReasons(s).length).map(s=>({id:s.id,reasons:protectedReasons(s)}));
 // A preserved activity may already satisfy this day's prescription. Require review,
 // rather than silently adding a second plan for the same date and modality.
 for(const s of a.sessions)if(week.some(p=>preserved.some(x=>x.id===p.id)&&p.date===s.date&&sessionKind(p)===s.kind))throw Error('Há um treino preservado em '+s.date+' nesta modalidade. Retire o novo treino desse dia e consulte a prévia.');
 const changes:PlanningChange[]=week.filter(s=>a.kinds.includes(sessionKind(s) as typeof a.kinds[number])&&!protectedReasons(s).length).map(s=>({before:s,after:{...s,deleted:true}}));
 for(const s of a.sessions){
  const {key,...input}=s,id='agent:'+(await revisionFor([userId,a.requestId])).slice(0,32)+':'+key;
  if(existing.some(p=>p.id===id))throw Error('Este identificador já foi usado. Consulte o planejamento existente.');
  changes.push({before:null,after:makeSession(id,input)});
 }
 return {changes,preserved,scopeBefore};
}
