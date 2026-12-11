const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture(fetch) {
  const ctx = vm.createContext({ console, AbortController, setTimeout, clearTimeout, TextDecoder,
    CONFIG: {}, State: { generateId: () => 'task' }, SystemActions: { _routes: {} }, Storage: { get: () => null }, fetch });
  vm.runInContext(fs.readFileSync('scripts/chat.js', 'utf8'), ctx);
  vm.runInContext(fs.readFileSync('scripts/sc-roster.js', 'utf8'), ctx);
  return { ctx, chat: vm.runInContext('Chat', ctx), roster: vm.runInContext('SCRoster', ctx) };
}
const endpoint = { baseUrl: 'https://aux.test/v1', apiKey: 'test-key' };

test('ordinary chat still follows its stream setting and parses streamed content', async () => {
  let stream;
  const { chat } = fixture(async (_, init) => {
    stream = JSON.parse(init.body).stream;
    return new Response('data: {"choices":[{"delta":{"content":"回复"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  chat._isApiStreamEnabled = () => true;
  const data = await chat._postChatCompletionsAndParse({ ...endpoint, payload: {} });
  assert.equal(stream, true);
  assert.equal(data.choices[0].message.content, '回复');
});

test('auxiliary non-stream requests remain non-stream with main chat streaming enabled', async () => {
  let body;
  const { ctx, chat } = fixture(async (_, init) => {
    body = JSON.parse(init.body);
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ choices: [{ message: { content: '{}' } }] }) };
  });
  chat._isApiStreamEnabled = () => true;
  ctx.Storage.get = () => ({ ...endpoint, model: 'cheap' });
  vm.runInContext(fs.readFileSync('scripts/sc-aux-api.js', 'utf8').replace('SCAuxAPI.init();', ''), ctx);
  await vm.runInContext('SCAuxAPI.request([])', ctx);
  assert.equal(body.stream, false);
  assert.equal(body.model, 'cheap');
});

test('caller cancellation aborts an outstanding request and never becomes a successful empty response', async () => {
  let received;
  const { chat } = fixture((_, init) => new Promise((resolve, reject) => {
    received = init.signal;
    init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  const controller = new AbortController();
  const request = chat._postChatCompletionsAndParse({ ...endpoint, payload: { stream: false }, signal: controller.signal });
  controller.abort();
  await assert.rejects(request, /已取消/);
  assert.equal(received.aborted, true);
});

test('deadline covers body reading even after HTTP headers have arrived', async () => {
  const { chat } = fixture(async (_, init) => ({ ok: true,
    headers: { get: () => 'application/json' },
    json: () => new Promise((resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('body aborted')), { once: true }))
  }));
  await assert.rejects(chat._postChatCompletionsAndParse({ ...endpoint, payload: { stream: false }, timeoutMs: 15 }), /超时/);
});

test('roster generation works without AbortSignal.timeout and reports truncation before parsing', async () => {
  const { ctx, roster } = fixture();
  ctx.Chat = vm.runInContext('Chat', ctx);
  let response = { choices: [{ finish_reason: 'length', message: { content: '{"tasks":[' } }] };
  ctx.SCAuxAPI = { request: async () => response, config: () => ({ model: 'cheap' }) };
  await assert.rejects(roster.ai('system', {}), /辅助 API 设置中提高输出长度/);
  response = { choices: [{ message: { content: '' } }] };
  await assert.rejects(roster.ai('system', {}), /未返回日程正文/);
  response = { choices: [{ message: { content: '{"tasks":[]}' } }] };
  assert.equal((await roster.ai('system', {})).value.tasks.length, 0);
});

test('roster owns a 60-second deadline and supplies it as a real abort signal', async () => {
  const { ctx, roster } = fixture();
  let expire, signal;
  ctx.setTimeout = (fn, ms) => { assert.equal(ms, 60000); expire = fn; return 1; };
  ctx.clearTimeout = () => {};
  ctx.SCAuxAPI = { request: async (_, extra, received) => {
    signal = received;
    return new Promise((resolve, reject) => received.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } };
  const request = roster.ai('system', {});
  expire();
  await assert.rejects(request, /等待超过60秒/);
  assert.equal(signal.aborted, true);
});

test('generation prompt includes the current station time and rejects past tasks without writing', async () => {
  const { roster } = fixture();
  const now = new Date().toISOString(), date = now.slice(0, 10), tomorrow = roster.shift(date, 1);
  let captured;
  roster.aiContext = async () => ({ date: tomorrow, timezone: 'UTC', currentTime: date + ' 12:00', notBefore: now });
  roster.ai = async (system, input) => {
    captured = { system, input };
    return { value: { date: tomorrow, tasks: [{ title: '休息', start_time: '09:00', end_time: '10:00', category: 'REST' }] } };
  };
  const base = { sessionId: 's', characterId: 'c', date: tomorrow, revision: 0, tasks: [] };
  assert.equal((await roster.candidate(base, 'fill', '')).tasks.length, 1);
  assert.match(captured.system, /当前时间之后/);
  assert.equal(captured.input.notBefore, now);
  assert.equal(base.tasks.length, 0);
  roster.aiContext = async () => ({ timezone: 'UTC' });
  roster.ai = async () => ({ value: { date, tasks: [{ title: '已过去', start_time: '00:00', end_time: '00:01' }] } });
  await assert.rejects(roster.candidate({ ...base, date }, 'fill', ''), /已过去/);
});

test('a mixed full-day response keeps future tasks for preview and explains skipped past tasks', async () => {
  const { ctx, roster } = fixture();
  const fixed = Date.parse('2031-06-15T12:00:00Z');
  ctx.Date = class extends Date { static now() { return fixed; } };
  roster.aiContext = async () => ({ timezone: 'UTC', contextMode: '当前会话' });
  roster.ai = async () => ({ value: { date: '2031-06-15', tasks: [
    { title: '上午已过去', start_time: '08:00', end_time: '09:00' },
    { title: '仍在进行', start_time: '11:00', end_time: '13:00' },
    { title: '下午可安排', start_time: '14:00', end_time: '15:00' }
  ] } });
  const base = { sessionId: 's', characterId: 'c', date: '2031-06-15', revision: 0, tasks: [] };
  const proposal = await roster.candidate(base, 'fill', '');
  assert.equal(proposal.tasks.length, 1);
  assert.equal(proposal.tasks[0].title, '下午可安排');
  assert.equal(proposal.skippedPastCount, 2);
  assert.equal(base.tasks.length, 0);
});
