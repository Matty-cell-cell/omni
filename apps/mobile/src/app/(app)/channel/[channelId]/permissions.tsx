import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { PERMISSION_INFO, Permission, parsePermissions, type Channel } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { confirm, toast } from '@/ui/overlays';
import { Button, Icon, Section, T, Touchable } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { channelPermissionNames, setTri, triState, type TriState } from '@/features/channel/permissionSets';

/** Three-way switch: deny, inherit from the role, allow. Labelled for screen readers. */
function Tri({ value, onChange, label }: { value: TriState; onChange: (v: TriState) => void; label: string }) {
  const { c } = useTheme();
  const opts: { v: TriState; icon: 'X' | 'Minus' | 'Check'; a11y: string; color: string }[] = [
    { v: 'deny', icon: 'X', a11y: 'Deny', color: c.danger },
    { v: 'inherit', icon: 'Minus', a11y: 'Use role setting', color: c.textMuted },
    { v: 'allow', icon: 'Check', a11y: 'Allow', color: c.success },
  ];
  return (
    <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: c.border, borderRadius: radius.sm, overflow: 'hidden' }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {opts.map((o) => {
        const on = value === o.v;
        return (
          <Touchable
            key={o.v}
            onPress={() => onChange(o.v)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={`${label}: ${o.a11y}`}
            style={{ width: 40, height: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.surface2 : 'transparent', borderLeftWidth: o.v === 'deny' ? 0 : 1, borderColor: c.border }}
          >
            <Icon name={o.icon === 'Minus' ? 'MinusCircle' : o.icon} size={18} color={on ? o.color : c.textFaint} weight={on ? 'bold' : 'regular'} />
          </Touchable>
        );
      })}
    </View>
  );
}

export default function ChannelPermissions() {
  const { channelId, target, type } = useLocalSearchParams<{ channelId: string; target: string; type: 'role' | 'member' }>();
  const { c } = useTheme();
  const ch = useStore((s) => s.channels[channelId]);
  const role = useStore((s) => (ch?.serverId && type === 'role' ? s.roles[ch.serverId]?.find((r) => r.id === target) : undefined));
  const user = useStore((s) => (type === 'member' ? s.users[target] : undefined));
  const ow = ch?.overwrites.find((o) => o.id === target);
  const [allow, setAllow] = useState(parsePermissions(ow?.allow));
  const [deny, setDeny] = useState(parsePermissions(ow?.deny));
  const [busy, setBusy] = useState(false);
  if (!ch) return null;
  const name = role ? (role.isDefault ? '@everyone' : role.name) : (user?.displayName ?? 'Member');
  const dirty = allow !== parsePermissions(ow?.allow) || deny !== parsePermissions(ow?.deny);

  const save = async () => {
    setBusy(true);
    try {
      const res = await api<Channel>('PUT', `/channels/${channelId}/permissions/${target}`, { type, allow: allow.toString(), deny: deny.toString() });
      applyDispatch('CHANNEL_UPDATE', res);
      router.back();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll>
      <Header title={name} subtitle={`Permissions in ${ch.name}`} right={dirty ? <Button title="Save" size="sm" loading={busy} onPress={() => void save()} testID="perm-save" /> : undefined} />
      <T v="small" tone="muted" style={{ padding: space.lg }}>
        These override the role’s server-wide permissions in this channel only. The middle option keeps the role’s setting.
      </T>
      <Section>
        {channelPermissionNames(ch.type).map((n, i, all) => {
          const flag = Permission[n];
          const info = PERMISSION_INFO[n];
          return (
            <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: i === all.length - 1 ? 0 : 1, borderColor: c.border }}>
              <View style={{ flex: 1 }}>
                <T v="body">{info.label}</T>
                <T v="small" tone="muted">
                  {info.description}
                </T>
              </View>
              <Tri
                label={info.label}
                value={triState(allow, deny, flag)}
                onChange={(v) => {
                  const next = setTri(allow, deny, flag, v);
                  setAllow(next.allow);
                  setDeny(next.deny);
                }}
              />
            </View>
          );
        })}
      </Section>
      {ow ? (
        <View style={{ padding: space.lg }}>
          <Button
            title="Remove these overrides"
            variant="dangerQuiet"
            onPress={async () => {
              if (!(await confirm({ title: `Remove overrides for ${name}?`, body: 'They’ll use their server-wide permissions here.', confirmLabel: 'Remove', destructive: true }))) return;
              try {
                const res = await api<Channel>('DELETE', `/channels/${channelId}/permissions/${target}`);
                applyDispatch('CHANNEL_UPDATE', res);
                router.back();
              } catch (e) {
                toast(errorMessage(e), 'error');
              }
            }}
          />
        </View>
      ) : null}
    </Screen>
  );
}
