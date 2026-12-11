import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, type SelfUser } from '@omni/shared';
import { api, mediaUrl } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Banner, Button, Field, T, Touchable } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';
import { ImageField } from '@/features/common/ImageUpload';

/** Banner colours for people without a banner picture. Every option is free. */
const SWATCHES = ['#3A3935', '#8F5400', '#A93C15', '#46661F', '#126964', '#2A52BE', '#5A3DC2', '#A82A50', '#6B5B45', '#2F4858'];

type Img = { key: string | null; url: string | null };

export default function EditProfile() {
  const { c } = useTheme();
  const me = useStore((s) => s.me);
  const [displayName, setDisplayName] = useState(me?.displayName ?? '');
  const [pronouns, setPronouns] = useState(me?.pronouns ?? '');
  const [bio, setBio] = useState(me?.bio ?? '');
  const [bannerColor, setBannerColor] = useState<string | null>(me?.bannerColor ?? null);
  // undefined: unchanged. Image keys are only sent when the person changed them.
  const [avatar, setAvatar] = useState<Img | undefined>(undefined);
  const [banner, setBanner] = useState<Img | undefined>(undefined);
  const { busy, error, fields, run } = useSubmit();
  if (!me) return null;

  const avatarUrl = avatar ? avatar.url : mediaUrl(me.avatarUrl);
  const bannerUrl = banner ? banner.url : mediaUrl(me.bannerUrl);

  const save = async () => {
    const body: Record<string, unknown> = { displayName: displayName.trim(), pronouns: pronouns.trim(), bio, bannerColor };
    if (avatar) body.avatarKey = avatar.key;
    if (banner) body.bannerKey = banner.key;
    const self = await run(() => api<SelfUser>('PATCH', '/users/@me', body));
    if (self) {
      applyDispatch('USER_UPDATE', self);
      router.back();
    }
  };

  return (
    <Screen scroll>
      <Header title="Edit profile" right={<Button title="Save" size="sm" loading={busy} onPress={() => void save()} testID="profile-save" />} />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.lg }}>
        <ImageField purpose="banner" shape="wide" label="Banner" url={bannerUrl} onChange={(v) => setBanner(v ? { key: v.key, url: v.url } : { key: null, url: null })} fallback={<View style={{ flex: 1, alignSelf: 'stretch', backgroundColor: bannerColor ?? c.surface2 }} />} />
        {!bannerUrl ? (
          <View style={{ gap: space.sm }}>
            <T v="smallStrong" tone="muted">
              Banner colour
            </T>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
              <Touchable onPress={() => setBannerColor(null)} accessibilityRole="radio" accessibilityState={{ selected: bannerColor === null }} accessibilityLabel="No colour" style={{ width: 36, height: 36, borderRadius: radius.sm, borderWidth: bannerColor === null ? 2 : 1, borderColor: bannerColor === null ? c.text : c.border, backgroundColor: c.surface2 }} />
              {SWATCHES.map((hex) => (
                <Touchable key={hex} onPress={() => setBannerColor(hex)} accessibilityRole="radio" accessibilityState={{ selected: bannerColor === hex }} accessibilityLabel={`Colour ${hex}`} style={{ width: 36, height: 36, borderRadius: radius.sm, backgroundColor: hex, borderWidth: bannerColor === hex ? 2 : 0, borderColor: c.text }} />
              ))}
            </View>
          </View>
        ) : null}
        <ImageField purpose="avatar" shape="circle" label="Profile picture" url={avatarUrl} onChange={(v) => setAvatar(v ? { key: v.key, url: v.url } : { key: null, url: null })} fallback={<Avatar user={{ ...me, avatarUrl: null }} size={88} />} testID="avatar-field" />
        <Field label="Display name" value={displayName} onChangeText={setDisplayName} maxLength={Limits.displayNameMax} error={fields.displayName ?? null} hint={`How you appear to others. Your username stays @${me.username}.`} testID="profile-display-name" />
        <Field label="Pronouns" value={pronouns} onChangeText={setPronouns} maxLength={Limits.pronounsMax} placeholder="Optional" error={fields.pronouns ?? null} />
        <Field label="About me" value={bio} onChangeText={setBio} maxLength={Limits.bioMax} multiline placeholder="A line or two about you" error={fields.bio ?? null} hint={`${bio.length}/${Limits.bioMax}. Markdown works here.`} style={{ minHeight: 96, textAlignVertical: 'top' }} testID="profile-bio" />
      </FormColumn>
    </Screen>
  );
}
