import { useState } from 'react';
import { ApiError } from './api';

/** Tracks a submit: busy state, a general error and per-field errors from the server. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ApiError) {
        setFields(e.fields);
        // Field errors are shown next to the field; only show the banner if nothing else explains it.
        if (!Object.keys(e.fields).length) setError(e.message);
      } else {
        setError('Something went wrong. Please try again.');
      }
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, fields, run, setError };
}
