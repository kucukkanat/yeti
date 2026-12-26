import { useSyncExternalStore } from 'react';

/** A tiny external store: readable outside React, subscribable from it. */
export interface Store<T> {
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  subscribe(listener: () => void): () => void;
}

export function createStore<T>(initial: T): Store<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const v = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
      if (Object.is(v, value)) return;
      value = v;
      for (const l of [...listeners]) l();
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

/** Renders again only when the picked part changes. Pick something that compares by value, or keeps its identity. */
export const useStorePart = <T, V>(store: Pick<Store<T>, 'get' | 'subscribe'>, pick: (value: T) => V): V => {
  const get = () => pick(store.get());
  return useSyncExternalStore(store.subscribe, get, get);
};

export const useStore = <T,>(store: Pick<Store<T>, 'get' | 'subscribe'>): T =>
  useSyncExternalStore(store.subscribe, store.get, store.get);
