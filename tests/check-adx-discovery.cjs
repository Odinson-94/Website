// Read-only release check. No browser session, credentials or tool execution.
const assert = require('node:assert/strict');
const {endpoint} = require('../api/connect.js');
async function check(base,issuer,send=fetch) {
  const resource = endpoint(base);
  assert(resource,'Set ADX_MCP_PUBLIC_BASE to the public HTTPS Adelphos host and path');
  const authority = new URL(issuer);
  assert(authority.protocol==='https:' && !authority.username && !authority.password && !authority.hash && !authority.search);
  const metadata = resource.slice(0,-8)+'/.well-known/oauth-protected-resource';
  const get=(url,options={})=>send(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)});
  const response = await get(resource,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})});
  assert.equal(response.status,401);
  const challenge = response.headers.get('www-authenticate')||'';
  assert.match(challenge,/^Bearer /i);
  assert(challenge.includes('resource_metadata="'+metadata+'"'));
  const load=async url=>{const r=await get(url); assert.equal(r.status,200);return r.json()};
  const doc=await load(metadata);
  assert.equal(doc.resource,resource);
  assert.deepEqual(doc.authorization_servers,[issuer]);
  assert(doc.scopes_supported.includes('resource.invoke'));
  const auth=await load(authority.origin+'/.well-known/oauth-authorization-server'+authority.pathname.replace(/\/$/,''));
  assert.equal(auth.issuer,issuer);
  for(const key of ['authorization_endpoint','token_endpoint']) assert.equal(new URL(auth[key]).protocol,'https:');
  assert(auth.code_challenge_methods_supported.includes('S256'));
  for (const grant of ['authorization_code','refresh_token']) assert(auth.grant_types_supported.includes(grant));
  for (const scope of ['resource.invoke','offline_access']) assert(auth.scopes_supported.includes(scope));
}
module.exports=check;
if (require.main===module) check(process.env.ADX_MCP_PUBLIC_BASE,process.env.ADX_MCP_ISSUER)
  .then(()=>console.log('Discovery passed. Sign-up, consent and renewal still require client tests.'))
  .catch(e=>{console.error(e.message);process.exitCode=1});
