import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** Writes JSON to a cache file and opens the share sheet so the person can keep it. */
export async function saveJson(filename: string, data: unknown): Promise<void> {
  const f = new File(Paths.cache, filename);
  f.create({ overwrite: true });
  await f.write(JSON.stringify(data, null, 2));
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing isn’t available on this device.');
  await Sharing.shareAsync(f.uri, { mimeType: 'application/json', dialogTitle: 'Save your OMNI data', UTI: 'public.json' });
}
