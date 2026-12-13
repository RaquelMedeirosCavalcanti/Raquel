import type {Session} from './runs.ts';
import type {IntervalsWorkout} from './intervals-workouts.ts';

// The builder does not parse bpm. Translate the prescribed absolute limits using
// the athlete's current Intervals max HR; keep the app's prescription unchanged.
export function withHeartRateTargets(session:Session,workout:IntervalsWorkout,maxHeartRate?:number):IntervalsWorkout {
 const parts=(session.steps||[]).flatMap(step=>/^\s*Repetir\s+\d+\s+vezes\s*$/i.test(step.label)?step.detail.split('+'):[step.detail]);
 let index=0,hasHeartRate=false;
 const description=workout.description.split('\n').map(line=>{
  if(!line.trim().startsWith('-'))return line;
  const detail=parts[index++]||'';
  const matches=[...detail.matchAll(/\b(\d{2,3})(?:\s*[-–—]\s*(\d{2,3}))?\s*(?:bpm|batimentos\s*\/\s*min)\b/gi)];
  if(!matches.length)return line;
  if(matches.length!==1)throw Error('Informe somente uma faixa de frequência cardíaca por etapa.');
  const low=Number(matches[0][1]),high=Number(matches[0][2]||matches[0][1]);
  if(low<40||high>250||low>high)throw Error('Confira os limites de frequência cardíaca da etapa.');
  if(/\/km Pace\b/.test(line))throw Error('Use uma meta de pace ou frequência cardíaca em cada etapa.');
  if(typeof maxHeartRate!=='number'||!Number.isFinite(maxHeartRate)||maxHeartRate<40||maxHeartRate>250)throw Error('Configure a frequência cardíaca máxima da corrida no Intervals.icu antes de enviar metas cardíacas.');
  if(high>maxHeartRate)throw Error('A meta cardíaca supera a frequência máxima configurada no Intervals.icu. Confira essa configuração antes de enviar.');
  // Round upward to avoid losing one bpm when Intervals floors resolved values.
  const percent=(bpm:number)=>Math.ceil(bpm*100_000_000/maxHeartRate)/1_000_000;
  hasHeartRate=true;
  return line.replace(/ intensity=/,` ${percent(low)}${low===high?'':'-'+percent(high)}% HR intensity=`);
 }).join('\n');
 return {...workout,description,target:hasHeartRate?'AUTO':workout.target};
}
