type GatewayEnv={AGENT_BRIDGE_TOKEN?:string;APP:{call(name:string,args:unknown):Promise<unknown>}};
const reply=(body:unknown,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function validBridgeToken(provided:string,expected:string){
 const encoder=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',encoder.encode(expected),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
 const signature=await crypto.subtle.sign('HMAC',key,encoder.encode(provided));
 return crypto.subtle.verify('HMAC',key,signature,encoder.encode(expected));
}
export default {
 async fetch(request:Request,env:GatewayEnv){
  if(new URL(request.url).pathname!=='/tools'||request.method!=='POST')return reply({error:'Não encontrado.'},404);
  const token=request.headers.get('authorization')?.replace(/^Bearer /,'')||'';
  if(!env.AGENT_BRIDGE_TOKEN||!await validBridgeToken(token,env.AGENT_BRIDGE_TOKEN))return reply({error:'Não autorizado.'},401);
  if(!request.headers.get('content-type')?.includes('application/json'))return reply({error:'Envie JSON.'},415);
  const reader=request.body?.getReader();if(!reader)return reply({error:'JSON obrigatório.'},400);
  const chunks:Uint8Array[]=[];let size=0;
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256000){await reader.cancel();return reply({error:'Pedido muito grande.'},413);}chunks.push(value);}
  try{
   const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
   const b=JSON.parse(new TextDecoder().decode(bytes));
   if(!b||typeof b.name!=='string'||Object.keys(b).some(k=>!['name','arguments'].includes(k)))return reply({error:'Operação inválida.'},400);
   return reply({result:await env.APP.call(b.name,b.arguments??{})});
  }catch(e){
   // Never send SQL, service-binding details or credentials to the caller.
   const message=e instanceof Error?e.message:'';
   if(/D1_|SQLITE|stale_training_plan|malformed JSON|constraint failed/i.test(message))return reply({error:'Os dados mudaram ou a gravação não pôde ser concluída. Consulte novamente antes de tentar salvar.'},409);
   if(e instanceof SyntaxError)return reply({error:'JSON inválido.'},400);
   if(message.startsWith('['))return reply({error:'Revise os parâmetros do treino; campos desconhecidos, datas e valores inválidos não são aceitos.'},400);
   return reply({error:message||'Falha ao processar o treino.'},400);
  }
 }
} satisfies ExportedHandler<GatewayEnv>;
