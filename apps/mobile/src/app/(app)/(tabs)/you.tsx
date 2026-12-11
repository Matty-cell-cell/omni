import { Image } from 'expo-image';
import { router } from 'expo-router';
import { View } from 'react-native';
import { mediaUrl } from '@/lib/api';
import { signOut } from '@/lib/session';
import { useStore } from '@/lib/store';
import { APP_VERSION } from '@/lib/config';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar, PresenceShape } from '@/ui/Avatar';
import { confirm } from '@/ui/overlays';
import { Row, Section, T, Touchable } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { Markdown } from '@/features/chat/Markdown';

const STATUS_LABEL = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', invisible: 'Invisible' } as const;

export default function YouTab() {
  const { c } = useTheme();
  const me = useStore((s) => s.me);
  const pending = useStore((s) => Object.values(s.relationships).filter((r) => r.type === 'incoming').length);
  if (!me) return null;
  const pref = me.statusPreference;
  const custom = me.customStatus?.text ? `${me.customStatus.emoji ? `${me.customStatus.emoji} ` : ''}${me.customStatus.text}` : null;
  return (
    <Screen scroll testID="you-tab">
      <Header large title="You" />
      <View>
        <View style={{ height: 96, backgroundColor: me.bannerColor ?? c.surface2 }}>
          {me.bannerUrl ? <Image source={{ uri: mediaUrl(me.bannerUrl)! }} style={{ flex: 1 }} contentFit="cover" accessibilityIgnoresInvertColors /> : null}
        </View>
        <View style={{ paddingHorizontal: space.lg, marginTop: -36, gap: space.sm }}>
          <View style={{ borderRadius: 44, borderWidth: 4, borderColor: c.bg, alignSelf: 'flex-start' }}>
            <Avatar user={me} size={76} presence={pref === 'invisible' ? 'offline' : pref} ringColor={c.bg} />
          </View>
          <View>
            <T v="title" testID="you-display-name">
              {me.displayName}
            </T>
            <T v="small" tone="muted">
              @{me.username}
              {me.pronouns ? `  ·  ${me.pronouns}` : ''}
            </T>
          </View>
          <Touchable onPress={() => router.push('/settings/status')} accessibilityRole="button" accessibilityLabel={`Status: ${STATUS_LABEL[pref]}${custom ? `, ${custom}` : ''}. Change`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs }} testID="you-status">
            <PresenceShape status={pref === 'invisible' ? 'offline' : pref} size={12} ring={c.bg} />
            <T v="small" style={{ flex: 1 }} numberOfLines={1}>
              {custom ?? STATUS_LABEL[pref]}
              {custom ? <T v="small" tone="muted">{`  ·  ${STATUS_LABEL[pref]}`}</T> : null}
            </T>
            <T v="small" tone="accent">
              Change
            </T>
          </Touchable>
          {me.bio ? <Markdown content={me.bio} muted /> : null}
        </View>
      </View>
      {!me.emailVerified ? (
        <Touchable onPress={() => router.push('/settings/account')} style={{ marginTop: space.lg, marginHorizontal: space.lg, padding: space.md, borderRadius: 8, borderWidth: 1, borderColor: c.border, flexDirection: 'row', gap: space.sm }}>
          <T v="small" style={{ flex: 1 }}>
            Confirm your email so you can recover your account and join servers that ask for it.
          </T>
          <T v="small" tone="accent">
            Confirm
          </T>
        </Touchable>
      ) : null}
      <Section style={{ marginTop: space.lg }}>
        <Row icon="PencilSimple" title="Edit profile" onPress={() => router.push('/settings/profile')} chevron testID="edit-profile" />
        <Row icon="Users" title="Friends" value={pending ? `${pending} waiting` : null} onPress={() => router.push('/friends')} chevron last />
      </Section>
      <Section label="Settings">
        <Row icon="UserGear" title="Account" onPress={() => router.push('/settings/account')} chevron testID="settings-account" />
        <Row icon="ShieldCheck" title="Privacy & safety" onPress={() => router.push('/settings/privacy')} chevron testID="settings-privacy" />
        <Row icon="Bell" title="Notifications" onPress={() => router.push('/settings/notifications')} chevron testID="settings-notifications" />
        <Row icon="Palette" title="Appearance" onPress={() => router.push('/settings/appearance')} chevron testID="settings-appearance" />
        <Row icon="Wheelchair" title="Accessibility" onPress={() => router.push('/settings/accessibility')} chevron />
        <Row icon="DeviceMobile" title="Devices" subtitle="Where you’re signed in" onPress={() => router.push('/settings/sessions')} chevron last />
      </Section>
      <Section label="Support">
        <Row icon="Flag" title="Your reports" onPress={() => router.push('/settings/reports')} chevron />
        <Row icon="Info" title="About OMNI" onPress={() => router.push('/settings/about')} chevron last />
      </Section>
      <Section>
        <Row
          icon="SignOut"
          title="Sign out"
          destructive
          last
          testID="sign-out"
          onPress={async () => {
            if (await confirm({ title: 'Sign out of OMNI?', body: 'You can sign back in any time.', confirmLabel: 'Sign out' })) await signOut();
          }}
        />
      </Section>
      <T v="caption" tone="faint" style={{ textAlign: 'center', marginTop: space.md }}>
        OMNI {APP_VERSION}. Free for everyone, always.
      </T>
    </Screen>
  );
}
