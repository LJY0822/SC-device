// Menu membership travels with each entry. Folding is a device-local display preference.
const WorldbookGroups = {
  nextId: 0,
  foldKey: 'sc_worldbook_fold_local_v1',

  names(entries) {
    return [...new Set(Object.values(entries || {}).map(entry => String(entry?._wbGroup || '').trim()).filter(Boolean))];
  },

  resolve(rows, entry) {
    const row = rows[entry._sourceType === 'array' ? entry._sourceIndex : entry._sourceKey];
    if (!row || JSON.stringify(row) !== JSON.stringify(entry._raw)) throw Error('条目已更新，请重新打开世界书');
    return row;
  },

  async update(scope, entries, edit) {
    if (scope) {
      await Worldbook.editCharacterEntries(scope, rows => entries.forEach(entry => edit(this.resolve(rows, entry))));
    } else {
      await WorldbookStore.edit(rows => {
        const byId = new Map(rows.map(row => [row._wbId, row]));
        for (const entry of entries) {
          const row = byId.get(entry._wbId);
          if (!row || row._wbRev !== entry._raw._wbRev) throw Error('条目已更新，请重新打开世界书');
          edit(row);
        }
      });
    }
    await Worldbook.renderWorldbooks();
  },

  manage(scope, entries) {
    const escape = SCUI.escape;
    const choices = entries.map((entry, i) => `<label class="wb-move-choice"><input type="checkbox" value="${i}"><span>${escape(Worldbook._titleForEntry(entry))}<small>${escape(entry.groupName || '未分组')}</small></span></label>`).join('');
    const names = Worldbook._groupNames.get(scope) || [];
    return SCUI.modal('整理分组', `<div class="wb-move"><fieldset><legend>选择要移动的条目</legend>${choices}</fieldset>
      <label>移至上级菜单<input type="text" maxlength="80" list="wb-move-names" placeholder="输入或选择菜单，留空移回未分组"></label>
      <datalist id="wb-move-names">${names.map(name => `<option value="${escape(name)}"></option>`).join('')}</datalist>
      <div role="status"></div><button type="button" class="sc-primary" data-wb-save disabled>移动所选条目</button></div>`, dialog => {
      const list = dialog.querySelector('fieldset'), save = dialog.querySelector('[data-wb-save]');
      const selected = () => Array.from(list.querySelectorAll('input:checked'), input => entries[Number(input.value)]);
      list.onchange = () => { save.disabled = !list.querySelector('input:checked'); };
      save.onclick = async () => {
        const moving = selected(), name = dialog.querySelector('input[type=text]').value.trim();
        if (!moving.length) return;
        save.disabled = true;
        try {
          await this.update(scope, moving, row => { row._wbGroup = name; });
          dialog.close();
        } catch (error) {
          dialog.querySelector('[role=status]').textContent = error.message;
          save.disabled = false;
        }
      };
    });
  },

  render(container, scope, entries, renderEntry) {
    const groups = new Map();
    for (const entry of entries) {
      const name = entry.groupName.trim();
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(entry);
    }
    Worldbook._groupNames.set(scope, [...groups.keys()].filter(Boolean));
    const manage = document.createElement('button');
    manage.type = 'button';
    manage.className = 'wb-manage';
    manage.textContent = '整理分组';
    manage.onclick = () => this.manage(scope, entries);
    container.append(manage);
    const savedFolds = () => {
      const saved = Storage.get(this.foldKey);
      return new Set(Array.isArray(saved) ? saved : []);
    };
    const folded = savedFolds();
    for (const [name, members] of groups) {
      const key = JSON.stringify([scope, name]), id = 'wb-menu-' + ++this.nextId;
      const section = document.createElement('section');
      section.className = 'wb-menu';
      section.innerHTML = `<div class="wb-menu-head"><button type="button" class="wb-fold" aria-controls="${id}"><span class="wb-name"></span><small></small></button>
        <div class="wb-actions"><button type="button" data-wb-on>全部开启</button><button type="button" data-wb-off>全部关闭</button></div></div>
        <div role="status"></div><div class="yd-worldbook-list wb-members" id="${id}"></div>`;
      container.append(section);
      const fold = section.querySelector('.wb-fold'), list = section.querySelector('.wb-members');
      fold.querySelector('.wb-name').textContent = name || '未分组';
      const active = members.filter(entry => entry.enabled).length;
      fold.querySelector('small').textContent = active + '/' + members.length + ' 已开启';
      const show = collapsed => {
        fold.setAttribute('aria-expanded', String(!collapsed));
        list.hidden = collapsed;
      };
      show(folded.has(key));
      fold.onclick = () => {
        const collapsed = !list.hidden, saved = savedFolds();
        if (collapsed) saved.add(key); else saved.delete(key);
        show(collapsed);
        try { Storage.set(this.foldKey, [...saved]); }
        catch { section.querySelector('[role=status]').textContent = '本机空间不足，本次折叠状态仅在当前页面有效'; }
      };
      const on = section.querySelector('[data-wb-on]'), off = section.querySelector('[data-wb-off]');
      const updateButtons = () => { on.disabled = active === members.length; off.disabled = !active; };
      updateButtons();
      const setEnabled = async enabled => {
        on.disabled = off.disabled = true;
        try {
          await this.update(scope, members.filter(entry => entry.enabled !== enabled), row => { row.enabled = enabled; });
        } catch (error) {
          section.querySelector('[role=status]').textContent = error.message;
          updateButtons();
        }
      };
      on.onclick = () => setEnabled(true);
      off.onclick = () => setEnabled(false);
      members.forEach(entry => renderEntry(entry, list, id));
      Worldbook._bindWorldbookListInteractions(list);
    }
  }
};
