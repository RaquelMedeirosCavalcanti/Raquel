import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {toIntervalsWorkout} from '../lib/intervals-workouts.ts';
import {withHeartRateTargets} from '../lib/intervals-heart-rate.ts';
import {assertWorkoutStructure} from '../lib/intervals-structure.ts';

const session={id:'plan',kind:'run',hasPlan:true,date:'2026-12-15',title:'Intervalado',planNotes:'',steps:[
 {label:'Aquecimento · Z2',detail:'2 km caminhando ou trotando leve; FC 111–128 batimentos/min.'},
 {label:'Repetir 6 vezes',detail:'800 m a 5:45–5:55 min/km + 2 min caminhando muito leve; FC 92–110 batimentos/min, incluindo após a última repetição.'},
 {label:'Desaquecimento · Z1',detail:'5 min caminhando muito leve; FC 92–110 batimentos/min.'}
]};
const convert=(s,maxHeartRate=200)=>withHeartRateTargets(s,toIntervalsWorkout(s),maxHeartRate);
test('keeps absolute pace for intervals and heart-rate ranges for warmup and recoveries',()=>{
 const workout=convert(session);
 assert.equal(workout.target,'AUTO');
 assert.match(workout.description,/2km 55\.5-64% HR intensity=warmup/);
 assert.match(workout.description,/6x\n- Corrida 800mtr 5:45-5:55\/km Pace intensity=interval\n- Recuperação 120s 46-55% HR intensity=recovery/);
 assert.match(workout.description,/300s 46-55% HR intensity=cooldown/);
 const doc={steps:[{distance:2000,hr:{start:55.5,end:64,units:'%max_hr'},intensity:'warmup'},{reps:6,steps:[{distance:800,pace:{start:345,end:355,units:'secs/km'},intensity:'interval'},{duration:120,hr:{start:46,end:55,units:'%max_hr'},intensity:'recovery'}]},{duration:300,hr:{start:46,end:55,units:'%max_hr'},intensity:'cooldown'}]};
 assert.doesNotThrow(()=>assertWorkoutStructure(workout,doc));
 for(const mutate of [d=>delete d.steps[0].hr,d=>d.steps[0].hr.units='%lthr',d=>d.steps[0].hr.end=65,d=>delete d.steps[1].steps[1].hr,d=>d.steps[2].hr.start=47]){
  const bad=structuredClone(doc);mutate(bad);assert.throws(()=>assertWorkoutStructure(workout,bad));
 }
});
test('uses the current Intervals maximum without changing prescribed bpm or losing a beat to rounding',()=>{
 for(const maximum of [184,197,200]){
  const output=convert(session,maximum);
  const ranges=[...output.description.matchAll(/(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)% HR/g)];
  assert.deepEqual(ranges.map(m=>[Math.floor(Number(m[1])*maximum/100),Math.floor(Number(m[2])*maximum/100)]),[[111,128],[92,110],[92,110]]);
 }
 for(const maximum of [undefined,NaN,0,300,100])assert.throws(()=>withHeartRateTargets(session,toIntervalsWorkout(session),maximum));
});
test('validates the real Intervals JSON export containing resolved HR limits and pace',()=>{
 const s={...session,steps:[{label:'Aquecimento',detail:'5 min; FC 111–128 batimentos/min'},{label:'Corrida',detail:'10 min a 5:45–5:55 min/km'},{label:'Desaquecimento',detail:'5 min; FC 92–110 batimentos/min'}]};
 const doc=JSON.parse(readFileSync(new URL('./fixtures/intervals-hr-pace.json',import.meta.url),'utf8'));
 assert.doesNotThrow(()=>assertWorkoutStructure(convert(s),doc));
 assert.deepEqual([doc.steps[0]._hr.start,doc.steps[0]._hr.end,doc.steps[2]._hr.start,doc.steps[2]._hr.end],[111,128,92,110]);
 const missing=structuredClone(doc);delete missing.steps[0].hr;
 assert.throws(()=>assertWorkoutStructure(convert(s),missing));
});
test('does not guess HR from zones, change existing pace prescriptions or accept conflicting targets',()=>{
 const plain={...session,steps:[{label:'Corrida',detail:'5 km a 6:40–7:30 min/km'}]};
 assert.deepEqual(convert(plain),toIntervalsWorkout(plain));
 for(const detail of ['5 min FC 128–111 batimentos/min','5 min FC 30–110 batimentos/min','5 min FC 100–260 batimentos/min','5 min FC 92–110 batimentos/min e 111–128 batimentos/min','5 min a 6:40–7:30 min/km; FC 111–128 batimentos/min']){
  assert.throws(()=>convert({...session,steps:[{label:'Aquecimento',detail}]}));
 }
});
