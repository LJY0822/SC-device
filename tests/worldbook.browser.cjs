// Start tools/serve.cjs, then run with Playwright installed. Each context has its own IndexedDB.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const menuName = 'SC背景·仅管理用';
const launch = process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {};

async function run(browser) {
  async function device(width) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 810 } });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    await page.goto(process.env.SC_TEST_URL || 'http://127.0.0.1:4173/');
    await page.waitForFunction(() => window.__ydAppReady && Storage.db);
    return page;
  }
  const [a,b,c] = await Promise.all([device(375), device(1024), device(800)]);
  const book = [{ comment: '沿革', content: '旧沿革', enabled: true, extension: { keep: true } },
    { comment: '指挥部', content: '关键词设定', keys: ['夜巡'], enabled: '0' }];
  await Promise.all([a,b,c].map(page => page.evaluate(async entries => {
    await Storage.kvRemove(WorldbookStore.key);
    Storage.set(WorldbookStore.key, {character_book: {entries}});
    await Storage.kvSet(SCSync.KV.CURSOR, Date.now());
  }, book)));
  const delta = page => page.evaluate(() => SCSync.buildDelta());
  const apply = (page, pkg) => page.evaluate(value => SCSync.applyDelta(value), pkg);
  const read = page => page.evaluate(() => WorldbookStore.read());
  const stale = await delta(a);
  assert.equal(stale.settings.kv.find(x => x.key === 'worldbook_global_entries').value.entries.length, 2);
  assert.equal(await a.evaluate(() => Storage.get(WorldbookStore.key)), null);
  await b.evaluate(() => WorldbookStore.edit(rows => rows.push({ comment:'电脑私有', content:'电脑本地补充' })));
  await a.evaluate(async group => {
    for (const id of ['alpha','beta']) {
      const entries = { duty: { comment:'角色沿革', content:id + '正文', enabled:true, _wbGroup:group }};
      await Storage.dbAdd('characters', {id, name:id, data:{name:id}, character_book:{entries}});
    }
    State.switchPage('page-worldbook');
  }, menuName);
  const section = a.locator('#worldbook-global-list');
  const globalMenu = section.locator('.wb-menu').filter({has: a.locator('.wb-name', {hasText:menuName})});
  await section.getByRole('button', {name:'整理分组'}).click();
  const dialog = a.getByRole('dialog');
  await dialog.getByRole('checkbox', {name:/沿革/}).check();
  await dialog.getByRole('checkbox', {name:/指挥部/}).check();
  await dialog.getByRole('combobox').fill(menuName);
  await dialog.getByRole('button', {name:'移动所选条目'}).click();
  await dialog.waitFor({state:'hidden'});
  await globalMenu.locator('[data-wb-on]').click();
  await a.waitForFunction(() => document.querySelector('#worldbook-global-list [data-wb-on]')?.disabled && document.querySelector('#worldbook-global-list .wb-fold small')?.textContent.startsWith('2/2'));
  const alpha = a.locator('.yd-worldbook-role-group').filter({has: a.locator('.yd-worldbook-role-group__title',{hasText:'alpha'})});
  await alpha.locator('[data-wb-off]').click();
  await a.waitForFunction(() => [...document.querySelectorAll('.yd-worldbook-role-group')].some(section => section.textContent.includes('alpha') && section.querySelector('.wb-fold small')?.textContent.startsWith('0/1')));
  const checkPrompt = async (page, wantKeyword, group) => {
    const packets = await page.evaluate(async ({word, group}) => {
      const chars = await Promise.all(['alpha','beta'].map(id => Storage.dbGet('characters', id)));
      const globalWorldBook = await WorldbookStore.read();
      return [0,1].map(conversationMode => JSON.stringify(ChatMessageBuilder.buildChatMessages({
        mode:group?'group':'single', conversationMode, characters:chars.map(raw => Character.normalizeCard(raw)),
        globalWorldBook, userInput:word
      })));
    }, {word:wantKeyword?'夜巡':'天气', group});
    for (const packet of packets) {
      assert.ok(!packet.includes(menuName) && !packet.includes('_wbGroup'));
      assert.ok(packet.includes('沿革'));
      assert.equal(packet.includes('关键词设定'), wantKeyword);
      assert.ok(!packet.includes('alpha正文'));
      assert.equal(packet.includes('beta正文'), group);
    }
  };
  await checkPrompt(a, false, false);
  const unfolded = await read(a);
  await globalMenu.locator('.wb-fold').click();
  assert.equal(await globalMenu.locator('.wb-members').isVisible(), false);
  assert.deepEqual(await read(a), unfolded);
  await checkPrompt(a, true, true);
  await a.reload();
  await a.waitForFunction(() => window.__ydAppReady && Storage.db);
  await a.evaluate(() => State.switchPage('page-worldbook'));
  await globalMenu.locator('.wb-fold[aria-expanded=false]').waitFor();
  await globalMenu.locator('.wb-fold').click();
  const edit = title => section.locator('.yd-collapse-item').filter({has:a.locator('.yd-collapse-item__title',{hasText:title})}).getByRole('button',{name:'编辑'}).click();
  await edit('沿革');
  await a.locator('#yd-worldbook-title').fill('沿革修订');
  await a.locator('#yd-worldbook-content').fill('更正后的沿革正文');
  await a.locator('#yd-worldbook-save').click();
  await a.locator('#yd-worldbook-dialog').waitFor({state:'hidden'});
  await edit('指挥部');
  a.once('dialog', d => d.accept());
  await a.locator('#yd-worldbook-delete').click();
  await a.locator('#yd-worldbook-dialog').waitFor({state:'hidden'});
  const revised = await delta(a);
  assert.ok(!JSON.stringify(revised).includes('sc_worldbook_fold_local'));
  await apply(b, revised);
  await apply(b, stale);
  await apply(b, revised);
  const result = await read(b);
  assert.deepEqual(result.entries.map(row => row.comment).sort(), ['沿革修订','电脑私有'].sort());
  const saved = result.entries.find(row => row.comment === '沿革修订');
  assert.equal(saved.content, '更正后的沿革正文');
  assert.equal(saved._wbGroup, menuName);
  assert.deepEqual(saved.extension, {keep:true});
  assert.equal(result._wbDeleted.length, 1);
  assert.equal(await b.evaluate(() => Storage.get(WorldbookGroups.foldKey)), null);
  assert.equal(await b.evaluate(async () => (await Storage.dbGet('characters','alpha')).data.character_book.entries.duty.enabled), false);
  assert.equal(await b.evaluate(async () => (await Storage.dbGet('characters','beta')).character_book.entries.duty.enabled), true);
  await apply(c, await delta(b));
  assert.deepEqual((await read(c)).entries.map(r => r.comment).sort(),result.entries.map(r => r.comment).sort());
  const old = {version:1, exportMode:'delta', data:{}, tombstones:[]};
  await apply(c, old);
  assert.equal((await read(c)).entries.length,2);
  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  // Re-edit through the character form, which saves the card outside Storage.dbPut.
  await a.evaluate(async () => {
    const row = await Storage.dbGet('characters','beta');
    row.createdAt = Date.now() - 10 * 86400000;
    Character.showCreateForm(row);
    Character.openBookEntryEditor(0);
  });
  await a.locator('#yd-worldbook-content').fill('角色卡世界书新修订');
  await a.locator('#wb-group-name').fill('角色卡分组');
  await a.locator('#yd-worldbook-save').click();
  await a.waitForFunction(() => !document.querySelector('#char-home-assistant').disabled);
  assert.equal(await a.evaluate(() => Character.saveCharacter()), true);
  const file = await a.evaluate(async () => {
    let file;
    const download = Storage.downloadBlob;
    Storage.downloadBlob = async (blob, name) => { file = {bytes:[...new Uint8Array(await blob.arrayBuffer())], name}; };
    try { await SCSync.exportDelta(); } finally { Storage.downloadBlob = download; }
    return file;
  });
  await b.evaluate(f => SCSync.importFile(new File([new Uint8Array(f.bytes)], f.name)), file);
  await apply(b, revised);
  const roleEntry = await b.evaluate(async () => (await Storage.dbGet('characters','beta')).data.character_book.entries.duty);
  assert.equal(roleEntry.content, '角色卡世界书新修订');
  assert.equal(roleEntry._wbGroup, '角色卡分组');

  // Importing another device's package must not skip older local edits still waiting to export.
  await c.evaluate(async () => {
    const now = Date.now();
    await Storage.kvSet(SCSync.KV.LAST_EXPORT, now - 4 * 86400000);
    const book = await WorldbookStore.read();
    for (const row of book.entries) row._wbSeen = now - (row.comment === '电脑私有' ? 2 : 8) * 86400000;
    await Storage.kvSet(WorldbookStore.key,book);
    await SCSync.applyDelta({version:1,exportMode:'delta',data:{},cursor:now});
  });
  const unsent = (await delta(c)).settings.kv.find(r => r.key === 'worldbook_global_entries');
  assert.deepEqual(unsent.value.entries.map(r => r.comment), ['电脑私有']);
  const conflicts = await c.evaluate(async () => {
    await Storage.kvSet(WorldbookStore.key, [{ comment:'旧版同名', content:'版本 A' }]);
    const original = (await WorldbookStore.read()).entries[0];
    const patch = {version:1, entries:[{...original, content:'版本 B'}], deleted:[]};
    await WorldbookStore.merge(patch);
    await WorldbookStore.merge(patch);
    return (await WorldbookStore.read()).entries;
  });
  assert.deepEqual(conflicts.map(row => row.content).sort(), ['版本 A','版本 B']);
  assert.equal(conflicts.find(row => row._wbGroup === '旧版待核对').enabled, false);
  console.log('PASS worldbook: mobile menu, role scope, fold persistence, online/offline prompts, edits, delete, migration, old packages and three-device sync');
}

(async () => {
  const browser = await chromium.launch(launch);
  try { await run(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
