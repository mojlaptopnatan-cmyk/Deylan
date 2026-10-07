const readline = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const accountFile = path.join(process.env.CODEX_HOME, 'fixture-account.json');
const send = x => process.stdout.write(JSON.stringify(x) + '\n');
let signedIn = fs.existsSync(accountFile); let thread = 0;
readline.createInterface({ input: process.stdin }).on('line', line => {
  const m = JSON.parse(line); if (m.id === undefined) return;
  const result = value => send({ id: m.id, result: value });
  if (m.method === 'initialize') { if (m.params.clientInfo.name !== 'myai_desktop' || !m.params.capabilities.experimentalApi) throw Error('Bad initialization'); result({ userAgent: 'fixture' }); }
  else if (m.method === 'account/login/start') { result({ type: 'chatgpt', loginId: 'fixture-login', authUrl: 'https://auth.openai.com/authorize?state=fixture' }); setTimeout(() => { signedIn = true; fs.writeFileSync(accountFile, '{"fixture":true}'); send({ method: 'account/login/completed', params: { loginId: 'fixture-login', success: true } }); }, 25); }
  else if (m.method === 'account/read') result({ account: signedIn ? { type: 'chatgpt', email: 'fixture@example.test', planType: 'plus' } : null });
  else if (m.method === 'account/logout') { signedIn = false; fs.rmSync(accountFile, { force: true }); result({}); }
  else if (m.method === 'model/list') result({ data: [{ id: 'fixture-gpt', model: 'fixture-gpt', displayName: 'Fixture model', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'low', inputModalities: ['text', 'image'] }], nextCursor: null });
  else if (m.method === 'thread/start') {
    if (m.params.environments.length || m.params.config.features.shell_tool || m.params.config.features.stable_environment_tools || m.params.config.web_search !== 'disabled' || m.params.sandbox !== 'read-only') throw Error('Unsafe inference configuration');
    result({ thread: { id: 'thread-' + ++thread } });
  } else if (m.method === 'turn/start') {
    if (m.params.effort && !['low', 'high'].includes(m.params.effort)) throw Error('Unsupported fixture effort');
    fs.appendFileSync(path.join(process.env.CODEX_HOME, 'fixture-turns.jsonl'), JSON.stringify(m.params) + '\n');
    const threadId = m.params.threadId; result({ turn: { id: 'turn-' + thread } });
    const text = JSON.stringify({ text: 'Fixture subscription reply', calls: [] });
    send({ method: 'item/completed', params: { threadId, item: { type: 'agentMessage', text } } });
    send({ method: 'turn/completed', params: { threadId, turn: { id: 'turn-' + thread, status: 'completed', items: [] } } });
  } else result({});
});
