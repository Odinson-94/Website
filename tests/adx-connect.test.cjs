'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const handler=require('../api/connect.js');
const base='https://example.adelphos.ai/adx';
async function request(method='GET',accept='text/html',format) {
  let out={headers:{},setHeader(k,v){this.headers[k]=v},end(v){this.body=v}};
  await handler({method,headers:{accept,host:'wrong.invalid',cookie:'private=never-show',authorization:'Bearer never-show'},query:{format,url:'https://wrong.invalid'}},out);
  return out;
}
test('only explicit Adelphos origins and path components are accepted',()=>{
  assert.equal(handler.endpoint(base+'/'),base+'/api/mcp');
  for (let v of [null, 'https://example.adelphos.ai.evil.org', 'https://user@adelphos.ai', 'http://adelphos.ai', base+'?access_token=s',base+'#fragment', base+'/../evil',base+'<script>',base+'%22',base+'//'])
    assert.equal(handler.endpoint(v),null);
});
test('disabled and incomplete deployments expose no address',async t=>{
  t.mock.method(global,'fetch',async()=>Response.json({registrationEnabled:false}));
  process.env.ADX_MCP_PUBLIC_BASE=base;
  process.env.ADX_MCP_PUBLISHED='off';
  assert.equal((await request()).statusCode,200);
  assert(!(await request()).body.includes('/api/mcp'));
  process.env.ADX_MCP_PUBLISHED='on';
  delete process.env.ADX_MCP_PUBLIC_BASE;
  assert.deepEqual(JSON.parse((await request('GET','application/json')).body),{error:'unavailable'});
});
function fixture(){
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
    if(url==='https://chat.adelphos.ai/api/config')return Response.json({registrationEnabled:true});
    if(url===resource){
      assert.equal(JSON.parse(opts.body).method,'tools/list');
      return new Response(null,{status,headers:{'www-authenticate':'Bearer resource_metadata="'+metadata+'"'}});
    }
    assert(docs[url]);
    return Response.json(docs[url]);
  };
  return {fake,issuer,docs,metadata,setStatus:v=>{status=v}};
}
test('discovery requires a challenge, exact resource, PKCE and renewal',async()=>{
  const check=require('./check-adx-discovery.cjs');
  const {fake,issuer,docs,metadata,setStatus}=fixture();
  const resource=base+'/api/mcp';
  await check(base,issuer,fake);
  setStatus(200); await assert.rejects(check(base,issuer,fake)); setStatus(401);
  docs[metadata].resource=issuer; await assert.rejects(check(base,issuer,fake)); docs[metadata].resource=resource;
  const auth=Object.values(docs)[1];
  auth.code_challenge_methods_supported=[]; await assert.rejects(check(base,issuer,fake)); auth.code_challenge_methods_supported=['S256'];
  auth.grant_types_supported.pop(); await assert.rejects(check(base,issuer,fake));
});
test('both clients see one public OAuth endpoint without JavaScript',async t=>{
  const {fake,issuer}=fixture();
  t.mock.method(global,'fetch',fake);
  process.env.ADX_MCP_ISSUER=issuer;
  process.env.ADX_MCP_PUBLIC_BASE=base;
  process.env.ADX_MCP_PUBLISHED='on';
  const page=(await request());
  assert.equal(page.statusCode,200);
  // The person's box, and the agent's own steps: one address throughout.
  assert.match(page.body,/<code id="endpoint"[^>]*>https:\/\/example\.adelphos\.ai\/adx\/api\/mcp<\/code>/);
  assert.deepEqual([...new Set(page.body.match(/https:[^\s"<]*\/api\/mcp/g))],[base+'/api/mcp']);
  assert.match(page.body,/ChatGPT/); assert.match(page.body,/Claude/);
  assert.match(page.body,/chat.adelphos.ai\/register/);
  assert.doesNotMatch(page.body,/never-show|wrong.invalid|checkout|stripe/i);
  assert.deepEqual(JSON.parse((await request('GET','application/json')).body),{name:'ADX',transport:'streamable-http',authentication:'oauth2',url:base+'/api/mcp'});
  assert.equal((await request('HEAD')).body,undefined);
  assert.equal((await request('POST')).statusCode,405);
});

test('the page itself tells an agent every step, so nobody has to explain it',async t=>{
  const {fake,issuer}=fixture();
  t.mock.method(global,'fetch',fake);
  process.env.ADX_MCP_ISSUER=issuer;
  process.env.ADX_MCP_PUBLIC_BASE=base;
  for(const state of ['on','off']){
    process.env.ADX_MCP_PUBLISHED=state;
    const html=(await request('GET','*/*')).body,agent=(await request('GET','text/plain','agent')).body;
    const shown=html.match(/<pre>([^]*?)<\/pre>/)[1].replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(n));
    assert.equal(shown,agent);
    assert.equal(shown.includes('https://example.adelphos.ai/api/adx-oauth/agent'),state==='on');
    assert.equal(html.includes('Copy for my agent'),state==='on');
  }
});

test('gateway failures hide the address even with publication enabled',async t=>{
  process.env.ADX_MCP_PUBLIC_BASE=base;
  process.env.ADX_MCP_PUBLISHED='on';
  const fn=t.mock.method(global,'fetch',async(url,opts)=>{
    if(url==='https://chat.adelphos.ai/api/config')return Response.json({registrationEnabled:true});
    assert.equal(url,base+'/api/mcp');
    assert.equal(opts.headers.authorization,undefined);
    assert.equal(opts.headers.cookie,undefined);
    return new Response('Chat 404',{status:404});
  });
  process.env.ADX_MCP_ISSUER='https://auth.example.test/outage';
  const [html,json]=await Promise.all([request(),request('GET','application/json')]);
  assert.equal(fn.mock.callCount(),2);
  assert.equal(html.statusCode,200);
  assert.doesNotMatch(html.body,/api\/mcp|Copy address/);
  assert.match(html.body,/chat\.adelphos\.ai\/register/);
  assert.match(html.body,/currently unavailable/);
  assert.doesNotMatch(html.body,/download|schema/i);
  assert.deepEqual(JSON.parse(json.body),{error:'unavailable'});
  assert.equal(json.statusCode,503);
  process.env.ADX_MCP_ISSUER='https://auth.example.test/timeout';
  fn.mock.mockImplementation(async()=>{throw new Error('timed out')});
  assert.equal((await request()).statusCode,200);
  assert.equal(fn.mock.callCount(),4);
});

test('only connection instructions are public in both states',async t=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  const files=fs.readdirSync(path.join(__dirname,'../downloads'));
  assert(!files.some(name=>/adx.*mcp|mcp.*adx/i.test(name)));
  for(const file of ['shell.js','downloads/index.html','vercel.json']) {
    assert.doesNotMatch(read(file),/mcp schemas|schema pack|adx.*mcp[.]json/i);
  }
  const {fake,issuer}=fixture();
  t.mock.method(global,'fetch',fake);
  process.env.ADX_MCP_PUBLIC_BASE=base;
  process.env.ADX_MCP_ISSUER=issuer;
  for(const state of ['on','off']){
    process.env.ADX_MCP_PUBLISHED=state;
    const html=(await request()).body;
    assert.match(html,/bundles\/sandbox[.]css/);
    assert.match(html,/How to connect/);
    assert.match(html,/html \{height:auto;overflow-y:auto/);
    assert.match(html,/@media\(max-width:400px\)/);
    assert.match(html,/shell[.]js/);
    assert.doesNotMatch(html,/download|schema|tools\/list/i);
    const json=JSON.parse((await request('GET','application/json')).body);
    assert.deepEqual(Object.keys(json).sort(),state==='on'?['authentication','name','transport','url']:['error']);
  }
});

test('agent setup uses the same gate and never delivers private material',async t=>{
  const {fake,issuer}=fixture();
  t.mock.method(global,'fetch',fake);
  process.env.ADX_MCP_PUBLIC_BASE=base;
  process.env.ADX_MCP_ISSUER=issuer;
  for(const state of ['off','on']){
    process.env.ADX_MCP_PUBLISHED=state;
    const result=await request('GET','text/plain','agent');
    assert.equal(result.statusCode,200);
    assert.equal(result.headers['Content-Type'],'text/plain; charset=utf-8');
    assert.equal(result.headers['Cache-Control'],'no-store');
    assert.doesNotMatch(result.body,/never-show|wrong.invalid|inputSchema|tools\/list|tools\/call|<script/i);
    if(state==='off'){
      assert.match(result.body,/unavailable/);
      assert.doesNotMatch(result.body,/api\/mcp/);
    } else {
      assert(result.body.includes('Server: '+base+'/api/mcp'));
      assert.match(result.body,/OAuth 2/);
      assert(result.body.includes('claude mcp add --transport http adx '+base+'/api/mcp'));
    }
    assert.match(result.body,/^Current step: /m); assert.match(result.body,/Next step: /);
    // An agent that asks for text is given the instructions at the page's own address.
    for(const accept of ['text/markdown, text/html, */*','text/plain'])
      assert.equal((await request('GET',accept)).body,result.body);
    for(const accept of ['text/html,application/xhtml+xml,*/*;q=0.8','*/*'])
      assert.match((await request('GET',accept)).body,/^<!doctype html>/);
    assert.deepEqual(JSON.parse((await request('GET','*/*','json')).body),JSON.parse((await request('GET','application/json')).body));
    assert.equal((await request('HEAD','text/plain','agent')).body,undefined);
    const html=(await request()).body;
    assert.match(html,/href="\/billing"/);
    assert.match(html,/href="\/connect[?]format=agent"/);
  }
});
test('every way into the site leads an agent to the same instructions',()=>{
  const read=name=>require('node:fs').readFileSync(require('node:path').join(__dirname,'..',name),'utf8');
  const llms=read('llms.txt');
  assert(llms.indexOf('https://adelphos.ai/connect?format=agent')<llms.indexOf('## Apps'));
  assert.match(read('index.html'),/<noscript>[^]*?href="\/connect[?]format=agent"[^]*?<\/noscript>/);
  const {rewrites,headers}=JSON.parse(read('vercel.json'));
  const to=Object.fromEntries(rewrites.map(r=>[r.source,r.destination]));
  assert.equal(to['/.well-known/mcp.json'],'/api/connect?format=json');
  for(const path of ['/agents.md','/AGENTS.md']) assert.equal(to[path],'/api/connect?format=agent');
  assert(headers[0].headers.some(h=>h.key==='Link' && h.value.includes('/connect?format=agent')));
  // The server's address is only ever given by /connect, once it answers.
  for(const text of [llms,read('index.html'),read('vercel.json')]) assert.doesNotMatch(text,/adx\/api\/mcp/);
});
test('billing is a static placeholder with no payment flow',()=>{
  const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../billing/index.html'),'utf8');
  assert.match(html,/<h1>Coming soon<\/h1>/);
  assert.doesNotMatch(html,/<(?:script|form|input|iframe|button)|checkout|stripe|payment/i);
  assert.deepEqual(Array.from(html.matchAll(/<a href="([^"]+)"/g),m=>m[1]),['/connect']);
});

test('public registration follows the live flag independently of MCP status',async t=>{
  delete process.env.ADX_MCP_PUBLISHED;
  let flag;
  const calls=[];
  t.mock.method(global,'fetch',async(url,opts)=>{
    calls.push([url,opts.redirect,opts.headers]);
    if(flag==='timeout')throw new Error('timeout');
    if(flag==='html')return new Response('<html></html>');
    return Response.json({registrationEnabled:flag,unrelated:'must-not-leak'});
  });
  for(flag of [false,true,null,'false','timeout','html']){
    const html=(await request()).body;
    const agent=(await request('GET','text/plain','agent')).body;
    assert.equal(html.includes('Create a free account'),flag===true);
    assert.equal(html.includes('I have an invitation'),flag===false);
    assert.equal(agent.includes('Free registration:'),flag===true);
    assert.equal(agent.includes('require an invitation'),flag===false);
    assert.doesNotMatch(agent+html,/must-not-leak|never-show|registration is open/i);
    assert.equal(html.includes('couldn’t check registration'),typeof flag!=='boolean');
  }
  assert.equal(calls.length,12);
  for(const args of calls)assert.deepEqual(args,['https://chat.adelphos.ai/api/config','error',{Accept:'application/json'}]);
});
