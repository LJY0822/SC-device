// Keep the global book in its original kv record so full backups and chat readers stay compatible.
// Per-entry revisions travel between devices. _wbSeen tracks the local export cursor.
const WorldbookStore = {
  get key() { return Storage._worldbookGlobalKey(); },

  rows(raw) {
    if (typeof raw === 'string') raw = JSON.parse(raw);
    const entries = Array.isArray(raw) ? raw : raw?.entries ?? raw?.character_book?.entries;
    if (entries == null && raw && typeof raw === 'object' && (!Object.keys(raw).length || raw.character_book)) return [];
    if (!entries || typeof entries !== 'object') throw Error('世界书条目格式无效');
    return Object.values(entries).filter(row => row && typeof row === 'object');
  },

  legacyHash(text) {
    let hash = 14695981039346656037n;
    for (let i = 0; i < text.length; i++) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 1099511628211n);
    }
    return hash.toString(36);
  },

  migrate(raw, now) {
    const counts = new Map();
    const entries = this.rows(raw).map(entry => {
      // Migrating identical old books independently must produce the same identities.
      const name = JSON.stringify(entry.uid != null ? ['uid', entry.uid] : entry.id != null ? ['id', entry.id] :
        ['title', entry.comment || entry.name || entry.content || entry.value || entry.entry || '']);
      const n = counts.get(name) || 0;
      counts.set(name, n + 1);
      return { ...entry, _wbId: 'legacy-' + this.legacyHash(name) + '-' + n, _wbRev: 0, _wbSeen: now };
    });
    return { entries, _wbVersion: 1, _wbDeleted: [] };
  },

  // Serialize migration, edits and incoming merges with other tabs. Failures never replace a book.
  transaction(update) {
    const key = this.key;
    return new Promise((resolve, reject) => {
      const tx = Storage.db.transaction('kv', 'readwrite'), store = tx.objectStore('kv');
      const request = store.get(key);
      let book, migratedLegacy = false, problem;
      request.onsuccess = () => {
        try {
          let value = request.result?.value;
          if (value == null) {
            value = Storage.get(key);
            migratedLegacy = value != null;
          }
          const needsMigration = value?._wbVersion !== 1;
          if (needsMigration && value?._wbVersion != null) throw Error('世界书版本不兼容，请先更新程序');
          const now = Date.now();
          book = needsMigration ? this.migrate(value ?? { entries: [Storage._defaultWorldbookEntry()] }, now) : value;
          const changed = update ? update(book, now) : false;
          if (needsMigration || changed) store.put({ key, value: book, _syncAt: now });
        } catch (error) { problem = error; tx.abort(); }
      };
      tx.oncomplete = () => {
        if (migratedLegacy) { try { localStorage.removeItem(key); } catch {} }
        resolve(book);
      };
      tx.onabort = () => reject(problem || tx.error || Error('世界书保存失败'));
    });
  },

  async read() {
    const book = await Storage.kvGet(this.key);
    return book?._wbVersion === 1 ? book : this.transaction();
  },

  edit(change) {
    return this.transaction((book, now) => {
      const previous = new Map(book.entries.map(row => [row._wbId, { json: JSON.stringify(row), rev: row._wbRev }]));
      change(book.entries);
      let changed = false;
      for (const row of book.entries) {
        if (!row._wbId) row._wbId = State.generateId();
        const old = previous.get(row._wbId);
        if (!old || old.json !== JSON.stringify(row)) {
          row._wbRev = Math.max(now, (old?.rev || 0) + 1);
          row._wbSeen = now;
          changed = true;
        }
        previous.delete(row._wbId);
      }
      for (const [id, old] of previous) {
        book._wbDeleted.push({ _wbId: id, _wbRev: Math.max(now, old.rev + 1), _wbSeen: now });
        changed = true;
      }
      return changed;
    });
  },

  async delta(since) {
    const book = await this.read();
    const pick = rows => rows.filter(r => !since || r._wbSeen >= since).map(({ _wbSeen, ...entry }) => entry);
    const entries = pick(book.entries), deleted = pick(book._wbDeleted);
    return entries.length || deleted.length ? { key: this.key, value: { version: 1, entries, deleted } } : null;
  },

  async merge(patch) {
    if (patch?.version !== 1 || !Array.isArray(patch.entries) || !Array.isArray(patch.deleted)) throw Error('增量包的世界书格式无效');
    let changed = false;
    await this.transaction((book, now) => {
      const live = new Map(book.entries.map(row => [row._wbId, row]));
      const deleted = new Map(book._wbDeleted.map(row => [row._wbId, row]));
      const apply = (row, remove) => {
        if (!row || typeof row._wbId !== 'string' || !row._wbId || !Number.isSafeInteger(row._wbRev) || row._wbRev < 0) throw Error('增量包的世界书修订无效');
        const id = row._wbId, current = deleted.get(id) || live.get(id);
        if (current && row._wbRev < current._wbRev) return;
        if (current && row._wbRev === current._wbRev) {
          if (deleted.has(id)) return;
          if (!remove) {
            // Simultaneous edits converge even if packets arrive in the opposite order.
            const comparable = item => JSON.stringify(Object.entries(item).filter(([k]) => k !== '_wbSeen').sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0));
            const incoming = comparable(row), local = comparable(current);
            if (incoming === local) return;
            // Old devices have no edit dates. Keep both texts without injecting both into chat.
            const body = entry => entry.content || entry.value || entry.entry || '';
            if (row._wbRev === 0 && body(row) !== body(current)) {
              const other = incoming < local ? row : current;
              const copyId = id + '-copy-' + this.legacyHash(body(other));
              if (!deleted.has(copyId) && !live.has(copyId)) {
                live.set(copyId, { ...other, _wbId: copyId, _wbSeen: now, enabled: false, _wbGroup: '旧版待核对' });
                changed = true;
              }
            }
            if (incoming < local) return;
          }
        }
        if (remove) { live.delete(id); deleted.set(id, { _wbId: id, _wbRev: row._wbRev, _wbSeen: now }); }
        else { deleted.delete(id); live.set(id, { ...row, _wbSeen: now }); }
        changed = true;
      };
      patch.entries.forEach(row => apply(row, false));
      patch.deleted.forEach(row => apply(row, true));
      if (changed) { book.entries = [...live.values()]; book._wbDeleted = [...deleted.values()]; }
      return changed;
    });
    return changed;
  }
};
