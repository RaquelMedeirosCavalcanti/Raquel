export type CalendarEvent={id:number|string;external_id?:string;start_date_local?:string;updated?:string;category?:string;[key:string]:unknown};
export type SentEvent={eventId:string;sentAt:string};

// Only retire future exports that this app sent and the owner later deleted.
// Preserve events edited directly in Intervals after their last app export.
export function staleIntervalsEvents(events:CalendarEvent[],deleted:Set<string>,sent:Record<string,SentEvent>,from:string,to:string){
 return events.filter(event=>{
  if(event.category!=='WORKOUT'||!event.external_id?.startsWith('meu-ritmo:')||!/^\d+$/.test(String(event.id)))return false;
  const id=event.external_id.slice('meu-ritmo:'.length),date=event.start_date_local?.slice(0,10);
  const receipt=sent[id];
  if(!deleted.has(id)||!receipt||receipt.eventId!==String(event.id)||!date||date<from||date>to)return false;
  const updated=Date.parse(event.updated||''),exported=Date.parse(receipt.sentAt);
  return Number.isFinite(updated)&&Number.isFinite(exported)&&updated<=exported+5000;
 });
}
