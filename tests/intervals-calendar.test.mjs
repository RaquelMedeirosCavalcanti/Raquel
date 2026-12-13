import test from 'node:test';
import assert from 'node:assert/strict';
import {staleIntervalsEvents} from '../lib/intervals-calendar.ts';
import {intervalsRequest} from '../lib/intervals-api.ts';

test('preserves active, untracked, past, foreign and manually edited calendar entries',()=>{
 const base={id:42,category:'WORKOUT',external_id:'meu-ritmo:old',start_date_local:'2026-12-17T00:00:00',updated:'2026-11-27T21:59:14.081Z'};
 const receipt={old:{eventId:'42',sentAt:'2026-11-27T21:59:14.310Z'}};
 const deleted=new Set(['old']);
 const variants=[base,{...base,category:'NOTE'},{...base,external_id:'manual:old'},{...base,external_id:'meu-ritmo:active'},{...base,id:43},{...base,start_date_local:'2026-12-10T00:00:00'},{...base,start_date_local:'2026-12-30T00:00:00'},{...base,updated:'2026-12-13T00:00:00Z'}];
 assert.deepEqual(staleIntervalsEvents(variants,deleted,receipt,'2026-12-14','2026-12-20'),[base]);
});
test('removes a retired event through the authenticated API without following redirects or parsing an empty response',async()=>{
 const result=await intervalsRequest('example-test-key','/events/42',undefined,async(url,options)=>{
  assert.equal(url,'https://intervals.icu/api/v1/athlete/0/events/42');
  assert.equal(options.method,'DELETE');assert.equal(options.redirect,'manual');assert.equal(options.body,undefined);
  return new Response(null,{status:204});
 },'DELETE');
 assert.equal(result,null);
});
