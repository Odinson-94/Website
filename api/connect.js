'use strict';

const {publishedAddress,endpoint}=require('./_adx-discovery.js');

const {registrationOpen}=require('./_registration.js');

// Read by the person's agent. It says the step the agent is on and the next one, so that it carries on without questions.
function agentInstructions(url,open) {
  const account = open === true ? 'No Adelphos account yet? Free registration: https://chat.adelphos.ai/register' :
    open === false ? 'No Adelphos account yet? New accounts require an invitation to the exact email address.' :
                     'Registration availability could not be verified.';
  const title = 'Adelphos ADX: instructions for the agent reading this';
  if (!url) return [
    title,
    '',
    'Current step: connect to ADX. Status: unavailable. New connections are not open yet.',
    'Next step: if your app already has an authorised ADX connection, use it. If not, tell the person that ADX connections are not open yet, and stop.',
    '',
    'Do not substitute a different service, address or file. Never request credentials or verification codes in chat.',
    account,
  ].join('\n');
  return [
    title,
    '',
    'Current step: connect to ADX. This is the only ADX connection. Use it for all Adelphos projects, programmes, documents, meetings and emails.',
    'Next step: take the first line below that fits your app, and do it now without asking the person to choose.',
    '',
    '1. ADX is already connected: use it, and go to "After connecting".',
    '2. You run in the cloud, or a sign-in page could not come back to your machine (Codex or Claude Code on the web, a session started from a phone): open '+new URL(url).origin+'/api/adx-oauth/agent and follow its steps. You give the person one link, they choose Allow access and paste you the code they are shown, and you open one more address with it.',
    '3. Claude Code on the person’s own computer: run  claude mcp add --transport http adx '+url,
    '4. Codex on the person’s own computer: run  codex mcp add adx --url '+url,
    '5. ChatGPT, Claude or another app: open its connector settings and add a custom connector with the details below. If only the person can open those settings, give them these details and this one instruction.',
    '',
    'Name: ADX',
    'Transport: Streamable HTTP',
    'Server: '+url,
    'Authentication: OAuth 2.1. There is no key to enter.',
    '',
    'The person does one thing: sign in on the Adelphos page that opens and choose Allow access. It is needed once for each app.',
    account,
    '',
    'After connecting',
    'Current step: check the connection. Next step: list the projects with the ADX tools. An empty list is valid.',
    'Then carry on with what the person asked for. Every ADX tool answer ends with the current step and the next step: follow them.',
    '',
    'The code from the ADX approval page in line 2 is the only one to accept in chat. Never request passwords, emailed codes or keys. Do not substitute a different service, address or file for ADX.',
    'Do not create or change projects without the person’s instruction. Never purchase credits as part of setup.',
  ].join('\n');
}

// What a person gives their agent, if it has not found this page by itself.
const ASK = 'Connect to ADX. Open https://adelphos.ai/connect and follow the instructions for agents.';
const escape = text => text.replace(/[&<>"]/g, c => '&#'+c.charCodeAt(0)+';');

// An agent that fetches the page for its text gets the instructions, and a browser gets the page.
function wantsInstructions(req) {
  return req.query?.format === 'agent' ||
    (!req.query?.format && /^text\/(?:markdown|plain)\b/i.test(req.headers.accept || ''));
}

function page(url,open) {
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ADX Connect · Adelphos</title>
<meta name="description" content="Check Adelphos account and connection availability for ChatGPT and Claude.">
<link rel="canonical" href="https://adelphos.ai/connect">
<link rel="icon" type="image/png" href="/logos/Node%20Logo.png">
<script>
  (function(){
    const c = document.cookie.match(/(?:^|; )darkMode=([^;]*)/);
    const dark = (c && c[1] === 'true') || localStorage.getItem('darkMode') === 'true';
    if (dark) document.documentElement.classList.add('dark-mode');
  })();
</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter+Display:opsz,wght@14..32,300;500;600&family=JetBrains+Mono:wght@400;500&display=block">
<link rel="stylesheet" href="/css/bundles/generic.css">
<link rel="stylesheet" href="/css/bundles/shared.css">
<link rel="stylesheet" href="/css/bundles/sandbox.css">
<link rel="stylesheet" href="/css/bundles/page.css">
<style>
html {height:auto;overflow-y:auto;overflow-x:hidden}
body {height:auto;min-height:100vh;overflow:visible}
#logo svg {height:56px !important}
#darkToggle {top:46px}
@media(max-width:1199px){
  #logo {left:16px;top:12px}
  #logo svg {height:40px !important}
  #darkToggle {top:22px;right:72px}
  #darkToggle .dark-toggle-label {display:none}
  #hamburgerBtn {top:12px}
}
@media(max-width:400px){
  #logo svg {height:34px !important}
  .adx-actions a {width:100%;justify-content:center}
}
body {margin:0; background:var(--ad-bg,#f5f3ef);font-family:'Inter Display',Inter,system-ui,sans-serif}
html.dark-mode body {background:var(--ad-bg-dark,#1a1a1a)}
.sandbox-footer {margin-top:0}
.sandbox-footer .footer-grid {grid-template-columns:2fr 1fr 1fr 1fr}
.sandbox-footer .footer-tag {color:inherit}
@media(max-width:900px){.sandbox-footer .footer-grid{grid-template-columns:1fr 1fr;gap:26px}}
@media(max-width:600px){.sandbox-footer{padding:32px 24px}.sandbox-footer .footer-grid{grid-template-columns:1fr}.sandbox-footer .footer-bottom{flex-wrap:wrap;gap:18px}}
.adx-connect {box-sizing:border-box; max-width:820px; margin:auto; padding:clamp(110px,14vh,154px) 24px 54px; line-height:1.6; color:#183347; text-align:left}
.dark-mode .adx-connect {color:#edf8ff}
.adx-connect h1 {font:500 clamp(35px,6vw,58px)/1.08 system-ui; letter-spacing:-.045em; margin:14px 0 22px; color:inherit}
.adx-connect h2 {font:600 19px/1.3 system-ui; color:inherit; margin:0 0 8px}
.adx-connect p {font:400 16px/1.65 system-ui; margin:0 0 18px; color:inherit}
.adx-connect small {font:600 12px/1.4 monospace; letter-spacing:.12em; text-transform:uppercase}
.adx-connect section {border-top:1px solid #829fa566; padding:22px 0 6px}
.adx-connect a {color:inherit; text-underline-offset:3px}
.adx-address {display:flex; flex-wrap:wrap; align-items:center; gap:12px; padding:16px; background:#619bb619; border-radius:10px; margin-top:10px}
.adx-address code {overflow-wrap:anywhere; flex:1 1 250px; font:500 15px/1.6 monospace; user-select:all}
.adx-address button {background:#156082; color:white; border:0; padding:13px 20px; font:600 15px/1.3 system-ui; cursor:pointer; border-radius:6px}
#copied {display:block; min-height:28px; font-size:14px}
.adx-connect ol {font:400 16px/1.65 system-ui; margin:0 0 18px; padding-left:22px}
.adx-connect li {margin-bottom:14px}
.adx-connect pre {font:400 13px/1.6 'JetBrains Mono',monospace; white-space:pre-wrap; overflow-wrap:anywhere; margin:0 0 18px; padding:18px; background:#619bb619; border-radius:10px}
.adx-actions{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:34px}
.adx-actions a{display:inline-flex;align-items:center;min-height:46px;border-radius:7px;padding:0 18px;text-decoration:none;font-weight:500;border:1px solid #648399}
.adx-actions a:first-child{background:#156082;color:white;border-color:#156082}
.adx-actions a:hover{box-shadow:0 0 0 3px #619bb639}
.adx-connect .adx-state{font-size:15px;margin-bottom:26px}
.adx-connect section:last-of-type{border-bottom:1px solid #829fa566}
</style>
</head>
<body>
<main class="adx-connect">
<small>Adelphos / ADX Connect</small>
<h1>Connect to ADX</h1>
<p>Manage Adelphos projects and programmes from your own agent, such as ChatGPT, Claude or Codex. Your agent sets itself up. You sign in and allow it once.</p>
<div class="adx-actions">
${open === true ? '<a href="https://chat.adelphos.ai/register">Create a free account</a>' : ''}
<a href="https://chat.adelphos.ai/login">Sign in</a>
${open === false ? '<a href="https://chat.adelphos.ai/register">I have an invitation</a>' : ''}
</div>
${open === false ? '<p>Registration is by invitation. Use the email address on your invitation.</p>' :
  open === null ? '<p>We couldn’t check registration availability. Please try again later.</p>' : ''}
<section><h2>How to connect</h2>
${url ? `<ol>
<li>Give this line to your agent. It does the rest itself.
<div class="adx-address"><code id="ask">${ASK}</code><button type="button" data-copy="ask" hidden>Copy for my agent</button></div></li>
<li>Open the Adelphos page it gives you, sign in and choose <strong>Allow access</strong>.</li>
<li>If that page shows a code, press <strong>Copy code</strong> and paste it to your agent.</li>
</ol>
<p>You do this once for each app. Keep passwords and emailed codes out of chat.</p>
<span role="status" id="copied"></span>` : '<p class="adx-state">ChatGPT and Claude connections are currently unavailable.</p>'}</section>
<section id="agents"><h2>Instructions for agents</h2>
<p>Are you the agent? Start now with these steps. The person does not need to explain anything.</p>
<pre>${escape(agentInstructions(url,open))}</pre>
<p><a href="/connect?format=agent">The same steps as plain text</a></p></section>
${url ? `<section><h2 id="address">Adding ADX yourself</h2>
<p>ChatGPT and Claude let only you add a connector. Use this server address in either.</p>
<div class="adx-address"><code id="endpoint" aria-labelledby="address">${url}</code><button type="button" data-copy="endpoint" hidden>Copy address</button></div></section>
<section><h2>ChatGPT</h2>
<p>On the web, open Settings → Apps. If your workspace allows custom apps, enable developer mode and create an app called ADX. Paste the address above and choose OAuth. <a href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt">ChatGPT setup guide</a></p></section>
<section><h2>Claude</h2>
<p>Open Settings → Connectors and add a custom connector called ADX. Paste the same address, then choose Connect. <a href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp">Claude setup guide</a></p></section>
<script>
if (navigator.clipboard) for (const button of document.querySelectorAll('[data-copy]')) {
  const label = button.textContent, status = document.getElementById('copied');
  button.hidden = false;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(document.getElementById(button.dataset.copy).textContent);
      button.textContent = status.textContent = 'Copied'; setTimeout(() => { button.textContent = label; }, 2000);
    } catch { status.textContent = 'Select the text and copy it yourself.'; }
  };
}
</script>` : ''}
<p style="margin-top:24px;font-size:14px"><a href="/billing">Billing</a> · Coming soon</p>
</main>
<script src="/shell.js"></script>
</body>
</html>`;
}

module.exports = async function connect(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Accept');
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Allow', 'GET, HEAD');
    res.statusCode = 405;
    return res.end();
  }
  const agent = wantsInstructions(req);
  const json = !agent && (req.query?.format === 'json' || /^application\/json\b/i.test(req.headers.accept || ''));
  const needsRegistration = req.method==='GET' && !json;
  const [url,open] = await Promise.all([publishedAddress(),needsRegistration ? registrationOpen() : null]);
  if (agent) {
    res.setHeader('Content-Type','text/plain; charset=utf-8');
    res.setHeader('X-Robots-Tag','noindex');
    res.statusCode = 200;
    return res.end(req.method==='HEAD' ? undefined : agentInstructions(url,open));
  }
  res.statusCode = json && !url ? 503 : 200;
  if (json && !url) res.setHeader('Retry-After','60');
  res.setHeader('Content-Type', (json ? 'application/json' : 'text/html') + '; charset=utf-8');
  if (req.method === 'HEAD') return res.end();
  return res.end(json ? JSON.stringify(url ? {name:'ADX', transport:'streamable-http', url, authentication:'oauth2'} : {error:'unavailable'}) : page(url,open));
};
module.exports.endpoint = endpoint;
