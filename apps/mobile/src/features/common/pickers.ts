import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import type { LocalFile } from '@/lib/api';
import { toast } from '@/ui/overlays';

function extFor(mime: string): string {
  const sub = mime.split('/')[1] ?? 'bin';
  return sub === 'jpeg' ? 'jpg' : sub.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
}

function fromImageAsset(a: ImagePicker.ImagePickerAsset): LocalFile {
  const mime = a.mimeType ?? (a.type === 'video' ? 'video/mp4' : 'image/jpeg');
  return { uri: a.uri, name: a.fileName ?? `${a.type === 'video' ? 'video' : 'photo'}-${Date.now()}.${extFor(mime)}`, mimeType: mime, size: a.fileSize ?? null, file: a.file ?? null, width: a.width, height: a.height };
}

/** Photos and videos from the library. Returns [] if the person cancels. */
export async function pickMedia(opts: { multiple?: boolean; imagesOnly?: boolean } = {}): Promise<LocalFile[]> {
  if (Platform.OS !== 'web') {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted && perm.accessPrivileges !== 'limited') {
      toast('OMNI needs access to your photos. You can allow it in Settings.', 'error');
      return [];
    }
  }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: opts.imagesOnly ? 'images' : ['images', 'videos'],
    allowsMultipleSelection: !!opts.multiple,
    selectionLimit: opts.multiple ? 10 : 1,
    quality: 0.9,
    exif: false,
  });
  if (res.canceled) return [];
  return res.assets.map(fromImageAsset);
}

export async function takePhoto(): Promise<LocalFile[]> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) {
    toast('OMNI needs access to your camera. You can allow it in Settings.', 'error');
    return [];
  }
  const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'], quality: 0.85, exif: false });
  if (res.canceled) return [];
  return res.assets.map(fromImageAsset);
}

export async function pickFiles(): Promise<LocalFile[]> {
  const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (res.canceled) return [];
  return res.assets.map((a) => ({ uri: a.uri, name: a.name, mimeType: a.mimeType ?? 'application/octet-stream', size: a.size ?? null, file: a.file ?? null }));
}
