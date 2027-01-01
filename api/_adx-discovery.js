'use strict';
const assert=require('node:assert/strict');
// Deployment configuration is the only source of the public URL.
// Never accept an endpoint, redirect, grant or account identifier from a visitor.
function endpoint(base) {
  if (typeof base !== 'string' ||
      !/^https:\/\/(?:[a-z0-9-]+\.)*adelphos\.ai(?:\/[a-zA-Z0-9_-]+)*\/?$/.test(base)) return null;
  return base.replace(/\/$/, '') + '/api/mcp';
}

async function check(base,issuer,send=fetch) {
  const resource = endpoint(base);
  assert(resource,'Set ADX_MCP_PUBLIC_BASE to the public HTTPS Adelphos host and path');
  const authority = new URL(issuer);
  assert(authority.protocol==='https:' && !authority.username && !authority.password && !authority.hash && !authority.search);
  const metadata = resource.slice(0,-'/api/mcp'.length)+'/.well-known/oauth-protected-resource';
  const signal=AbortSignal.timeout(5000);
  const get=(url,options={})=>send(url,{...options,redirect:'error',signal});
  const response = await get(resource,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
  await response.body?.cancel();
  assert.equal(response.status,401);
  const challenge = response.headers.get('www-authenticate')||'';
  assert.match(challenge,/^Bearer /i);
  assert(challenge.includes('resource_metadata="'+metadata+'"'));
  const load=async url=>{
    const r=await get(url,{headers:{Accept:'application/json'}});
    assert.equal(r.status,200);
    assert.match(r.headers.get('content-type')||'',/^application\/json\b/i);
    return r.json();
  };
  const doc=await load(metadata);
  assert.equal(doc.resource,resource);
  assert.deepEqual(doc.authorization_servers,[issuer]);
  assert(Array.isArray(doc.scopes_supported) && doc.scopes_supported.includes('resource.invoke'));
  const auth=await load(authority.origin+'/.well-known/oauth-authorization-server'+authority.pathname.replace(/\/$/,''));
  assert.equal(auth.issuer,issuer);
  for(const key of ['authorization_endpoint','token_endpoint']) assert.equal(new URL(auth[key]).protocol,'https:');
  for(const key of ['code_challenge_methods_supported','grant_types_supported','scopes_supported']) assert(Array.isArray(auth[key]));
  assert(auth.code_challenge_methods_supported.includes('S256'));
  for (const grant of ['authorization_code','refresh_token']) assert(auth.grant_types_supported.includes(grant));
  for (const scope of ['resource.invoke','offline_access']) assert(auth.scopes_supported.includes(scope));
}

// A page request never supplies the URL or carries user credentials to the checks.
// Limit traffic during a gateway outage and join simultaneous requests on each worker.
let recent;
async function publishedAddress() {
  // The public addresses, not secrets. Set ADX_MCP_PUBLISHED to anything but "on" to take the address off the site.
  const {ADX_MCP_PUBLISHED: flag='on', ADX_MCP_PUBLIC_BASE: base='https://chat.adelphos.ai/adx',
    ADX_MCP_ISSUER: issuer='https://chat.adelphos.ai/api/adx-oauth'}=process.env;
  if (flag!=='on' || !issuer || !endpoint(base)) return null;
  const key=JSON.stringify([base,issuer]);
  if(!recent || recent.key!==key || Date.now()>=recent.until) {
    recent={key,until:Date.now()+15000,
      result:check(base,issuer).then(()=>endpoint(base),()=>null)};
  }
  return recent.result;
}
module.exports={check,endpoint,publishedAddress};
