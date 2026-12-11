/**
 * On the web there is no keychain. The refresh token lives in localStorage, which is the
 * usual trade-off for a single-page app; sessions can be reviewed and revoked in Settings.
 */
const ls = () => (typeof window !== 'undefined' ? window.localStorage : null);

export const secureStore = {
  get: async (key: string) => ls()?.getItem(`omni.${key}`) ?? null,
  set: async (key: string, value: string) => ls()?.setItem(`omni.${key}`, value),
  remove: async (key: string) => ls()?.removeItem(`omni.${key}`),
};

export const localPrefs = {
  get: async (key: string) => ls()?.getItem(`omni.pref.${key}`) ?? null,
  set: async (key: string, value: string) => ls()?.setItem(`omni.pref.${key}`, value),
  remove: async (key: string) => ls()?.removeItem(`omni.pref.${key}`),
};
