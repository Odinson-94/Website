'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const pack=require('../downloads/ADX-Programmes-MCP.json');
const {probe}=require('../api/_programme-status.js');
const host='https://chat.adelphos.ai/adx/api/programmes-mcp';
test('pack contains only the 35 ADX Programmes schema records',()=>{
  assert.deepEqual(Object.keys(pack),['tools']);
  assert.equal(new Set(pack.tools.map(t=>t.name)).size,35);
  assert.equal(pack.tools.length,35);
  for(const t of pack.tools){
    assert.match(t.name,/^(Desktop|Server)_app_ADX_Programmes_[a-z_]+$/);
    assert.deepEqual(Object.keys(t).sort(),['annotations','description','inputSchema','name']);
    assert(t.description && typeof t.description==='string');
    assert.deepEqual(Object.keys(t.annotations).sort(),['destructiveHint','readOnlyHint']);
    assert(Object.values(t.annotations).every(x=>typeof x==='boolean'));
    const s=t.inputSchema;
    assert.deepEqual(Object.keys(s).sort(),['additionalProperties','properties','required','type']);
    assert.equal(s.type,'object');assert.equal(s.additionalProperties,false);
    assert(s.required.every(k=>Object.hasOwn(s.properties,k)));
    for (const prop of Object.values(s.properties)){
      assert(Object.keys(prop).every(k=>['description','enum','type'].includes(k)));
      assert(['string','integer','boolean','number'].includes(prop.type));
      assert.equal(typeof prop.description,'string');
    }
  }
  assert.doesNotMatch(JSON.stringify(pack),/https?:|Bearer |(?:\.rs|\.cs|\.exe|\.js)\b|<script|PRIVATE KEY|access_token|client_secret|password|github\.com|Odinson-94/i);
  const input=suffix=>pack.tools.find(t=>t.name==='Desktop_app_ADX_Programmes_'+suffix).inputSchema;
  assert.deepEqual(input('filter_programme_list').required,['project']);
  assert.equal(input('add_task').properties.parent,undefined);
  assert(input('add_task').required.includes('version'));
  assert(!input('show_report').properties.report.enum.includes('gantt'));
});
test('read-only status recognises ADX only, and blocks redirects and false positives',async()=>{
  let count=0;
  const check=async (body,status=200)=>probe(async (url,options)=>{
    count++;
    assert.equal(url,host);assert.equal(options.redirect,'manual');
    assert.deepEqual(Object.keys(options.headers).sort(),['Accept','Content-Type']);
    assert.deepEqual(JSON.parse(options.body),{jsonrpc:'2.0',id:1,method:'tools/list',params:{}});
    return Response.json(body,{status});
  });
  assert.equal(await check({jsonrpc:'2.0',id:1,result:pack}),'schemas_reachable');
  assert.equal(await check({code:'adx.signed_out'},401),'sign_in_required');
  assert.equal(await check({},401),'unrecognised_auth_challenge');
  assert.equal(await check({result:{tools:[]}}),'unexpected_schema');
  assert.equal(await check({},404),'route_not_found');
  assert.equal(await probe(async()=>new Response('<html></html>')),'non_mcp_response');
  assert.equal(await check({},302),'redirected');
  assert.equal(await check({},405),'post_not_allowed');
  assert.equal(await check({},403),'access_denied');
  assert.equal(await check({},502),'service_error');
  assert.equal(await check({},429),'rate_limited');
  assert.equal(await probe(async()=>{throw new DOMException('test','TimeoutError')}),'timeout');
  assert.equal(count,10);
});
test('pack has a stable download path and browser attachment header',()=>{
  const config=require('../vercel.json');
  const route=config.headers.find(h=>h.source==='/downloads/ADX-Programmes-MCP.json');
  assert.match(route.headers.find(h=>h.key==='Content-Disposition').value,/^attachment; filename=ADX-Programmes-MCP\.json$/);
  assert(require('../data/nav.json').items.some(i=>i.href==='/connect'));
});
