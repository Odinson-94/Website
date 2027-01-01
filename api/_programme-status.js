'use strict';

// Test only the production ADX programme route. No user input, client session,
// credential or tool call is forwarded. Never echo the upstream body.
const target = 'https://chat.adelphos.ai/adx/api/programmes-mcp';
let cache;
async function probe(send=fetch) {
  try {
    const r=await send(target,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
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
    if (r.status>=300 && r.status<400) return 'redirected';
    if (r.status===405) return 'post_not_allowed';
    if (r.status===403) return 'access_denied';
    if (r.status===401) return 'unrecognised_auth_challenge';
    if (r.status===429) return 'rate_limited';
    if (r.status>=500) return 'service_error';
    if (r.status===200) return json ? 'unexpected_schema' : 'non_mcp_response';
    return 'unavailable';
  } catch (error) {
    if (error.name==='TimeoutError' || error.name==='AbortError') return 'timeout';
    if (error.name==='SyntaxError') return 'invalid_json';
    return 'unavailable';
  }
}
function current(){
  if (!cache || Date.now()>=cache.until) cache={until:Date.now()+60000,value:probe()};
  return cache.value;
}
module.exports={probe,current};
