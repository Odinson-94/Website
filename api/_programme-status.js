'use strict';

// Test only the production ADX programme route. No user input, client session,
// credential or tool call is forwarded. Never echo the upstream body.
const target = 'https://chat.adelphos.ai/adx/api/programmes-mcp';
let cache;
async function probe(send=fetch) {
  try {
    const r=await send(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(3500),
      headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}})});
    const json=/^application\/json\b/i.test(r.headers.get('content-type')||'');
    if (r.status===401 && json) {
      const body=await r.json();
      if (body?.code==='adx.signed_out' || body?.error?.code==='adx.signed_out' || body?.error==='adx.signed_out') return 'sign_in_required';
    }
    if (r.status===200 && json) {
      const body=await r.json();
      const tools=body?.result?.tools;
      if (body?.jsonrpc==='2.0' && body.id===1 && Array.isArray(tools) &&
          ['filter_programme_list','read_programme','new_programme','add_task','link_tasks'].every(
            suffix=>tools.some(t=>t?.name==='Desktop_app_ADX_Programmes_'+suffix && t?.inputSchema?.type==='object'))) return 'schemas_reachable';
    }
    if (!r.bodyUsed) await r.body?.cancel();
    if (r.status===404) return 'route_not_found';
    return 'unavailable';
  } catch {return 'unavailable';}
}
function current(){
  if (!cache || Date.now()>=cache.until) cache={until:Date.now()+60000,value:probe()};
  return cache.value;
}
module.exports={probe,current};
