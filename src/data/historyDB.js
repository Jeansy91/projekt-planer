const DB_NAME = 'projekt-planer';
const DB_VERSION = 1;
const STORE_NAME = 'history';

// Kept open: while the page unloads there is no time left to open the database
let connection = null;

const openDB = () => connection ??= new Promise((resolve, reject) => {
  const req = indexedDB.open(DB_NAME, DB_VERSION);
  req.onupgradeneeded = () => {
    const db = req.result;
    if (!db.objectStoreNames.contains(STORE_NAME)) {
      db.createObjectStore(STORE_NAME);
    }
  };
  req.onsuccess = () => {
    const db = req.result;
    // Do not block a deletion or upgrade of the database
    db.onversionchange = () => { connection = null; db.close(); };
    db.onclose = () => { connection = null; };
    resolve(db);
  };
  req.onerror = () => { connection = null; reject(req.error); };
});

export const saveHistory = async (projectId, history) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(history, projectId);
    // Without waiting for the request, which an unloading page may not live to see
    tx.commit?.();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

export const loadHistory = async (projectId) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(projectId);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
};

// File handles of opened files share the store under their own keys, which needs no schema change
const fileHandleKey = (projectId) => `fileHandle:${projectId}`;

export const saveFileHandle = (projectId, handle) => saveHistory(fileHandleKey(projectId), handle);

export const loadFileHandle = async (projectId) => {
  const stored = await loadHistory(fileHandleKey(projectId));
  return stored.getFile ? stored : null;
};

export const deleteHistory = async (projectId) => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};
