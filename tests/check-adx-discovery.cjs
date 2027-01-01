// Read-only release check. No browser session, credentials or tool execution.
const {check}=require('../api/_adx-discovery.js');
module.exports=check;
if (require.main===module) check(process.env.ADX_MCP_PUBLIC_BASE,process.env.ADX_MCP_ISSUER)
  .then(()=>console.log('Discovery passed. Sign-up, consent and renewal still require client tests.'))
  .catch(e=>{console.error(e.message);process.exitCode=1});
