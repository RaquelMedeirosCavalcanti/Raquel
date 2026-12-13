import type {Session} from './runs.ts';
import type {IntervalsWorkout} from './intervals-workouts.ts';

// Apply absolute HR targets on the server. The client preview continues to use
// the original steps, including their readable heart-rate ranges.
export function withHeartRateTargets(session:Session,workout:IntervalsWorkout):IntervalsWorkout {
 const parts=(session.steps||[]).flatMap(step=>/^\s*Repetir\s+\d+\s+vezes\s*$/i.test(step.label)?step.detail.split('+'):[step.detail]);
 let index=0;
 const description=workout.description.split('\n').map(line=>{
  if(!line.trim().startsWith('-'))return line;
  const detail=parts[index++]||'';
  const matches=[...detail.matchAll(/\b(\d{2,3})(?:\s*[-–—]\s*(\d{2,3}))?\s*(?:bpm|batimentos\s*\/\s*min)\b/gi)];
  if(!matches.length)return line;
  if(matches.length!==1)throw Error('Informe somente uma faixa de frequência cardíaca por etapa.');
  const low=Number(matches[0][1]),high=Number(matches[0][2]||matches[0][1]);
  if(low<40||high>250||low>high)throw Error('Confira os limites de frequência cardíaca da etapa.');
  if(/\/km Pace\b/.test(line))throw Error('Use uma meta de pace ou frequência cardíaca em cada etapa.');
  return line.replace(/ intensity=/,` ${low}${low===high?'':'-'+high}bpm intensity=`);
 }).join('\n');
 return {...workout,description};
}
