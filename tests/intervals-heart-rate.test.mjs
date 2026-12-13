import test from 'node:test';
import assert from 'node:assert/strict';
import {toIntervalsWorkout} from '../lib/intervals-workouts.ts';
import {withHeartRateTargets} from '../lib/intervals-heart-rate.ts';
import {assertWorkoutStructure} from '../lib/intervals-structure.ts';

const session={id:'plan',kind:'run',hasPlan:true,date:'2026-12-15',title:'Intervalado',planNotes:'',steps:[
 {label:'Aquecimento · Z2',detail:'2 km caminhando ou trotando leve; FC 111–128 batimentos/min.'},
 {label:'Repetir 6 vezes',detail:'800 m a 5:45–5:55 min/km + 2 min caminhando muito leve; FC 92–110 batimentos/min, incluindo após a última repetição.'},
 {label:'Desaquecimento · Z1',detail:'5 min caminhando muito leve; FC 92–110 batimentos/min.'}
]};
const convert=s=>withHeartRateTargets(s,toIntervalsWorkout(s));
test('keeps absolute pace for intervals and heart-rate ranges for warmup and recoveries',()=>{
 const workout=convert(session);
 assert.match(workout.description,/2km 111-128bpm intensity=warmup/);
 assert.match(workout.description,/6x\n- Corrida 800mtr 5:45-5:55\/km Pace intensity=interval\n- Recuperação 120s 92-110bpm intensity=recovery/);
 assert.match(workout.description,/300s 92-110bpm intensity=cooldown/);
 const doc={steps:[{distance:2000,hr:{start:111,end:128,units:'bpm'},intensity:'warmup'},{reps:6,steps:[{distance:800,pace:{start:345,end:355,units:'secs/km'},intensity:'interval'},{duration:120,hr:{start:92,end:110,units:'bpm'},intensity:'recovery'}]},{duration:300,hr:{start:92,end:110,units:'bpm'},intensity:'cooldown'}]};
 assert.doesNotThrow(()=>assertWorkoutStructure(workout,doc));
 for(const mutate of [d=>delete d.steps[0].hr,d=>d.steps[0].hr.units='%hr',d=>d.steps[0].hr.end=130,d=>delete d.steps[1].steps[1].hr,d=>d.steps[2].hr.start=100]){
  const bad=structuredClone(doc);mutate(bad);assert.throws(()=>assertWorkoutStructure(workout,bad));
 }
});
test('does not guess HR from zones, change existing pace prescriptions or accept conflicting targets',()=>{
 const plain={...session,steps:[{label:'Corrida',detail:'5 km a 6:40–7:30 min/km'}]};
 assert.deepEqual(convert(plain),toIntervalsWorkout(plain));
 for(const detail of ['5 min FC 128–111 batimentos/min','5 min FC 30–110 batimentos/min','5 min FC 100–260 batimentos/min','5 min FC 92–110 batimentos/min e 111–128 batimentos/min','5 min a 6:40–7:30 min/km; FC 111–128 batimentos/min']){
  assert.throws(()=>convert({...session,steps:[{label:'Aquecimento',detail}]}));
 }
});
