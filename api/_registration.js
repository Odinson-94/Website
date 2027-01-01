'use strict';
// Only a boolean leaves this function. The public application configuration is
// fetched without forwarding any cookies, headers or parameters from visitors.
async function registrationOpen() {
  try {
    const result = await fetch('https://chat.adelphos.ai/api/config', {
      redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: {Accept:'application/json'}
    });
    if (!result.ok || !/^application\/json\b/i.test(result.headers.get('content-type') || '')) return null;
    const {registrationEnabled} = await result.json();
    return typeof registrationEnabled === 'boolean' ? registrationEnabled : null;
  } catch {
    return null;
  }
}
module.exports = {registrationOpen};
