'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const handler=require('../api/connect.js');
const base='https://example.adelphos.ai/adx';
function request(method='GET',accept='text/html') {
  let out={headers:{},setHeader(k,v){this.headers[k]=v},end(v){this.body=v}};
  handler({method,headers:{accept,host:'wrong.invalid',cookie:'private=never-show',authorization:'Bearer never-show'},query:{url:'https://wrong.invalid'}},out);
  return out;
}
test('only explicit Adelphos origins and path components are accepted',()=>{
  assert.equal(handler.endpoint(base+'/'),base+'/api/mcp');
  for (let v of [null, 'https://example.adelphos.ai.evil.org', 'https://user@adelphos.ai', 'http://adelphos.ai', base+'?access_token=s',base+'#fragment', base+'/../evil',base+'<script>',base+'%22',base+'//'])
    assert.equal(handler.endpoint(v),null);
});
test('disabled and incomplete deployments expose no address',()=>{
  process.env.ADX_MCP_PUBLIC_BASE=base;
  delete process.env.ADX_MCP_PUBLISHED;
  assert.equal(request().statusCode,503);
  assert(!request().body.includes('/api/mcp'));
  process.env.ADX_MCP_PUBLISHED='on';
  delete process.env.ADX_MCP_PUBLIC_BASE;
  assert.deepEqual(JSON.parse(request('GET','application/json').body),{error:'unavailable'});
});
test('both clients see one public OAuth endpoint without JavaScript',()=>{
  process.env.ADX_MCP_PUBLIC_BASE=base;
  process.env.ADX_MCP_PUBLISHED='on';
  const page=request();
  assert.equal(page.statusCode,200);
  assert.equal(page.body.split(base+'/api/mcp').length,2);
  assert.match(page.body,/ChatGPT/); assert.match(page.body,/Claude/);
  assert.match(page.body,/chat.adelphos.ai\/register/);
  assert.doesNotMatch(page.body,/never-show|wrong.invalid|checkout|stripe/i);
  assert.deepEqual(JSON.parse(request('GET','application/json').body),{name:'ADX',transport:'streamable-http',authentication:'oauth2',url:base+'/api/mcp'});
  assert.equal(request('HEAD').body,undefined);
  assert.equal(request('POST').statusCode,405);
});
test('discovery requires a challenge, exact resource, PKCE and renewal',async()=>{
  const check=require('./check-adx-discovery.cjs');
  const issuer='https://auth.example.test/tenant';
  const resource=base+'/api/mcp', metadata=base+'/.well-known/oauth-protected-resource';
  const docs={
    [metadata]:{resource,authorization_servers:[issuer],scopes_supported:['resource.invoke']},
    ['https://auth.example.test/.well-known/oauth-authorization-server/tenant']:{
      issuer,authorization_endpoint:issuer+'/auth',token_endpoint:issuer+'/token',
      code_challenge_methods_supported:['S256'],grant_types_supported:['authorization_code','refresh_token'],
      scopes_supported:['resource.invoke','offline_access']
    }
  };
  let status=401;
  const fake=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    if(url===resource){
      assert.equal(JSON.parse(opts.body).method,'tools/list');
      return new Response(null,{status,headers:{'www-authenticate':'Bearer resource_metadata="'+metadata+'"'}});
    }
    assert(docs[url]);
    return Response.json(docs[url]);
  };
  await check(base,issuer,fake);
  status=200; await assert.rejects(check(base,issuer,fake)); status=401;
  docs[metadata].resource=issuer; await assert.rejects(check(base,issuer,fake)); docs[metadata].resource=resource;
  const auth=Object.values(docs)[1];
  auth.code_challenge_methods_supported=[]; await assert.rejects(check(base,issuer,fake)); auth.code_challenge_methods_supported=['S256'];
  auth.grant_types_supported.pop(); await assert.rejects(check(base,issuer,fake));
});
