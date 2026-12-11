import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Limits, type Attachment, type Channel } from '@omni/shared';
import { api, upload, type LocalFile } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Button, Field, Icon, T, Touchable } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { pickFiles, pickMedia } from '@/features/common/pickers';

export default function NewPost() {
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const { busy, error, fields, run } = useSubmit();
  const media = ch?.type === 'media';
  const tagList = [
    ...new Set(
      tags
        .split(/[,\s]+/)
        .map((t) => t.replace(/^#/, '').toLowerCase().slice(0, 24))
        .filter(Boolean),
    ),
  ].slice(0, 5);
  return (
    <Screen scroll>
      <Header title="New post" subtitle={ch ? `in ${ch.name}` : null} />
      <FormColumn style={{ paddingTop: space.lg }}>
        <Field label="Title" value={title} onChangeText={setTitle} maxLength={Limits.threadTitleMax} error={fields.title ?? null} testID="post-title" autoFocus />
        <Field label={media ? 'Caption (optional)' : 'Message'} value={content} onChangeText={setContent} maxLength={Limits.messageMax} multiline style={{ minHeight: 120, textAlignVertical: 'top' }} testID="post-content" />
        <Field label="Tags (optional)" value={tags} onChangeText={setTags} placeholder="e.g. question, beginner" autoCapitalize="none" hint={tagList.length ? tagList.map((t) => `#${t}`).join('  ') : 'Up to 5, separated by commas.'} />
        <View style={{ gap: space.sm }}>
          <T v="smallStrong" tone="muted">
            {media ? 'Image or video' : 'Attachments (optional)'}
          </T>
          <ScrollView horizontal contentContainerStyle={{ gap: space.sm }}>
            {files.map((f, i) => (
              <Touchable key={`${f.uri}-${i}`} onPress={() => setFiles((x) => x.filter((_, j) => j !== i))} accessibilityLabel={`Remove ${f.name}`} style={{ width: 84, height: 84, borderRadius: radius.md, overflow: 'hidden', backgroundColor: c.surface2, alignItems: 'center', justifyContent: 'center' }}>
                {f.mimeType.startsWith('image/') ? <Image source={{ uri: f.uri }} style={{ width: 84, height: 84 }} contentFit="cover" /> : <Icon name="File" size={24} color={c.textMuted} />}
                <View style={{ position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: c.text, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="X" size={12} color={c.bg} weight="bold" />
                </View>
              </Touchable>
            ))}
            <Touchable
              onPress={async () => {
                const picked = media ? await pickMedia({ multiple: true }) : await pickFiles();
                setFiles((x) => [...x, ...picked].slice(0, Limits.attachmentsPerMessage));
              }}
              accessibilityRole="button"
              accessibilityLabel="Add attachment"
              style={{ width: 84, height: 84, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: c.borderStrong, alignItems: 'center', justifyContent: 'center' }}
              testID="post-attach"
            >
              <Icon name="Plus" size={24} color={c.textMuted} />
            </Touchable>
          </ScrollView>
        </View>
        {progress !== null ? (
          <T v="caption" tone="muted">
            Uploading… {Math.round(progress * 100)}%
          </T>
        ) : null}
        {error ? (
          <T v="small" tone="danger">
            {error}
          </T>
        ) : null}
        <Button
          title="Post"
          loading={busy}
          disabled={!title.trim() || (media && !files.length) || (!media && !content.trim() && !files.length)}
          testID="post-submit"
          onPress={() =>
            run(async () => {
              const ids: string[] = [];
              for (let i = 0; i < files.length; i++) {
                const a = await upload<Attachment>('/attachments', files[i]!, {}, (f) => setProgress((i + f) / files.length));
                ids.push(a.id);
              }
              setProgress(null);
              const thread = await api<Channel>('POST', `/channels/${channelId}/threads`, { title: title.trim(), content: content.trim(), attachmentIds: ids, tags: tagList });
              applyDispatch('CHANNEL_CREATE', thread);
              router.replace(`/channel/${thread.id}`);
            }).finally(() => setProgress(null))
          }
        />
      </FormColumn>
    </Screen>
  );
}
