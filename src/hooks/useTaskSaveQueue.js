import { useCallback, useEffect, useRef } from 'react';
import { changedFields } from '../utils/myTasksItems';
import { persistChanges } from '../utils/myTasksPersist';

const DEBOUNCE_MS = 400;

// Optimistic, debounced saving per task. A change shows at once, is written
// after a short pause and is rolled back if writing fails.
export const useTaskSaveQueue = ({ setItems, onSaved, onFailed }) => {
  // key → { before, after, timer }: changes not yet written
  const pendingRef = useRef(new Map());
  // key → { after, promise }: writes in progress
  const writingRef = useRef(new Map());
  // key → item changed since the latest load started
  const changedRef = useRef(new Map());
  const callbacksRef = useRef({ onSaved, onFailed });
  callbacksRef.current = { onSaved, onFailed };

  const replaceItem = useCallback((item) => {
    setItems(prev => prev.map(i => (i.key === item.key ? item : i)));
  }, [setItems]);

  const flush = useCallback((key) => {
    const entry = pendingRef.current.get(key);
    if (!entry) return writingRef.current.get(key)?.promise;
    clearTimeout(entry.timer);
    pendingRef.current.delete(key);

    const { before, after } = entry;
    const changes = changedFields(before, after);
    if (Object.keys(changes).length === 0) return writingRef.current.get(key)?.promise;

    const write = async () => {
      await persistChanges(after, changes);
      callbacksRef.current.onSaved(after, before, after);
    };
    // Writes of one task run in order
    const previous = writingRef.current.get(key)?.promise;
    const promise = (previous ? previous.then(write) : write())
      .catch((error) => {
        console.error('Saving task failed:', error);
        clearTimeout(pendingRef.current.get(key)?.timer);
        pendingRef.current.delete(key);
        changedRef.current.delete(key);
        replaceItem(before);
        callbacksRef.current.onFailed();
      })
      .finally(() => {
        if (writingRef.current.get(key)?.promise === promise) writingRef.current.delete(key);
      });
    writingRef.current.set(key, { after, promise });
    return promise;
  }, [replaceItem]);

  const flushAll = useCallback(() => {
    const keys = new Set([...pendingRef.current.keys(), ...writingRef.current.keys()]);
    return Promise.all([...keys].map(flush));
  }, [flush]);

  const queueChange = useCallback((item, updates) => {
    const { key } = item;
    const pending = pendingRef.current.get(key);
    clearTimeout(pending?.timer);
    const current = pending?.after ?? writingRef.current.get(key)?.after ?? item;
    const after = { ...current, ...updates };
    pendingRef.current.set(key, {
      before: pending?.before ?? current,
      after,
      timer: setTimeout(() => flush(key), DEBOUNCE_MS),
    });
    changedRef.current.set(key, after);
    replaceItem(after);
  }, [flush, replaceItem]);

  // Changes made while a load was running must not be overwritten by its result
  const trackChanges = useCallback(() => changedRef.current.clear(), []);
  const withChanges = useCallback(
    (items) => items.map(item => changedRef.current.get(item.key) ?? item),
    [],
  );

  // Do not lose the last change when leaving the page
  useEffect(() => {
    window.addEventListener('pagehide', flushAll);
    return () => {
      window.removeEventListener('pagehide', flushAll);
      flushAll();
    };
  }, [flushAll]);

  return { queueChange, flushAll, trackChanges, withChanges };
};
