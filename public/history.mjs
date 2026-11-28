export function historyEntry(session, report) {
 const { id, date, theme, turns, keepAudio } = session;
 return {
  id, date, theme, turns, report,
  recordings: keepAudio ? session.recordings : new Map(),
  questions: keepAudio ? session.questions : new Map(),
 };
}

export function reviewWords(entries) {
 const words = new Map();
 for (const entry of entries) {
  for (const word of entry.report?.vocabulary ?? []) {
   const key = word.yo.normalize('NFC').trim().toLowerCase();
   if (!words.has(key)) words.set(key, word);
  }
 }
 return [...words.values()];
}

export function openHistory(account) {
 return new Promise((resolve, reject) => {
  const open = indexedDB.open('yoruba-partner', 1);
  open.onupgradeneeded = () => {
   const store = open.result.createObjectStore('sessions', { keyPath: ['account', 'id'] });
   store.createIndex('account', 'account');
  };
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
   const db = open.result;
   function transaction(mode, run) {
    return new Promise((resolve, reject) => {
     const tx = db.transaction('sessions', mode);
     const request = run(tx.objectStore('sessions'));
     tx.oncomplete = () => resolve(request.result);
     tx.onabort = () => reject(tx.error);
    });
   }
   resolve({
    async list() {
     const entries = await transaction('readonly', store => store.index('account').getAll(account));
     return entries.sort((a, b) => b.date - a.date);
    },
    save: entry => transaction('readwrite', store => store.put({ ...entry, account })),
    saveReport: (id, report) => transaction('readwrite', store => {
     const get = store.get([account, id]);
     get.onsuccess = () => {
      if (get.result) store.put({ ...get.result, report });
     };
     return get;
    }),
    remove: id => transaction('readwrite', store => store.delete([account, id])),
    clear: () => transaction('readwrite', store => {
     const cursor = store.index('account').openCursor(account);
     cursor.onsuccess = () => {
      const match = cursor.result;
      if (match) {
       match.delete();
       match.continue();
      }
     };
     return cursor;
    }),
   });
  };
 });
}
