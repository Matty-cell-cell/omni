import * as SecureStore from 'expo-secure-store';

/** Secrets (refresh tokens) go to the platform keychain/keystore. */
export const secureStore = {
  get: (key: string) => SecureStore.getItemAsync(key),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value),
  remove: (key: string) => SecureStore.deleteItemAsync(key),
};

/** Non-secret preferences that only matter on this device (e.g. per-person voice volume). */
const memory = new Map<string, string>();
/** SecureStore keys may only contain letters, digits, '.', '-' and '_'. */
const prefKey = (key: string) => `pref.${key.replace(/[^A-Za-z0-9._-]/g, '_')}`;
export const localPrefs = {
  get: async (key: string) => memory.get(key) ?? (await SecureStore.getItemAsync(prefKey(key))) ?? null,
  set: async (key: string, value: string) => {
    memory.set(key, value);
    await SecureStore.setItemAsync(prefKey(key), value);
  },
  remove: async (key: string) => {
    memory.delete(key);
    await SecureStore.deleteItemAsync(prefKey(key));
  },
};
