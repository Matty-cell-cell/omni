import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, PERMISSION_INFO, Permission, parsePermissions, type PermissionName, type Role } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { has, useServerPerms } from '@/lib/permissions';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { confirm, toast } from '@/ui/overlays';
import { Banner, Button, Field, Icon, Section, SwitchRow, T, Touchable } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

const COLORS = ['#E8A33D', '#E0663A', '#D04545', '#C93B64', '#9C4FD6', '#6A6AE8', '#3B82C4', '#2FA6A0', '#4FA35A', '#8A9A3B', '#A0826D', '#8C8A81'];

const GROUPS: { id: 'general' | 'text' | 'voice' | 'moderation' | 'admin'; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'text', label: 'Messages' },
  { id: 'voice', label: 'Voice' },
  { id: 'moderation', label: 'Moderation' },
  { id: 'admin', label: 'Administration' },
];

export default function RoleEditor() {
  const { serverId, roleId } = useLocalSearchParams<{ serverId: string; roleId: string }>();
  const { c } = useTheme();
  const role = useStore((s) => s.roles[serverId]?.find((r) => r.id === roleId));
  const server = useStore((s) => s.servers[serverId]);
  const meId = useStore((s) => s.me?.id);
  const mine = useServerPerms(serverId);
  const [name, setName] = useState(role?.name ?? '');
  const [color, setColor] = useState<string | null>(role?.color ?? null);
  const [hoist, setHoist] = useState(!!role?.hoist);
  const [mentionable, setMentionable] = useState(!!role?.mentionable);
  const [perms, setPerms] = useState(parsePermissions(role?.permissions));
  const { busy, error, fields, run } = useSubmit();
  if (!role || !server) return null;
  const isEveryone = role.isDefault;
  const all = server.ownerId === meId || has(mine, Permission.ADMINISTRATOR);

  const save = async () => {
    const body: Record<string, unknown> = { permissions: perms.toString() };
    if (!isEveryone) Object.assign(body, { name: name.trim(), color, hoist, mentionable });
    const res = await run(() => api<Role>('PATCH', `/servers/${serverId}/roles/${roleId}`, body));
    if (res) {
      applyDispatch('ROLE_UPDATE', res);
      router.back();
    }
  };

  const names = Object.keys(Permission) as PermissionName[];
  return (
    <Screen scroll>
      <Header title={isEveryone ? '@everyone' : role.name} subtitle="Role" right={<Button title="Save" size="sm" loading={busy} onPress={() => void save()} testID="role-save" />} />
      {error ? <Banner tone="danger" text={error} /> : null}
      {!isEveryone ? (
        <>
          <FormColumn style={{ paddingTop: space.lg }}>
            <Field label="Role name" value={name} onChangeText={setName} maxLength={Limits.roleNameMax} error={fields.name ?? null} testID="role-name" />
            <View style={{ gap: space.sm }}>
              <T v="smallStrong" tone="muted">
                Colour
              </T>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }} accessibilityRole="radiogroup">
                <Touchable onPress={() => setColor(null)} accessibilityRole="radio" accessibilityState={{ selected: color === null }} accessibilityLabel="No colour" style={{ width: 34, height: 34, borderRadius: 17, borderWidth: color === null ? 2 : 1, borderColor: color === null ? c.text : c.border, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="Prohibit" size={16} color={c.textFaint} />
                </Touchable>
                {COLORS.map((hex) => (
                  <Touchable key={hex} onPress={() => setColor(hex)} accessibilityRole="radio" accessibilityState={{ selected: color === hex }} accessibilityLabel={`Colour ${hex}`} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: hex, borderWidth: color === hex ? 3 : 0, borderColor: c.text }} />
                ))}
              </View>
            </View>
          </FormColumn>
          <Section>
            <SwitchRow title="Show separately in the member list" value={hoist} onChange={setHoist} />
            <SwitchRow title="Anyone can @mention this role" value={mentionable} onChange={setMentionable} last />
          </Section>
        </>
      ) : (
        <T v="small" tone="muted" style={{ padding: space.lg }}>
          Every member has these permissions. Roles can add more; channel settings can take some away in specific channels.
        </T>
      )}
      {GROUPS.map((g) => {
        const list = names.filter((n) => PERMISSION_INFO[n].group === g.id);
        return (
          <Section key={g.id} label={g.label}>
            {list.map((n, i) => {
              const flag = Permission[n];
              const lacks = !all && !has(mine, flag);
              return (
                <SwitchRow
                  key={n}
                  title={PERMISSION_INFO[n].label}
                  subtitle={lacks ? `${PERMISSION_INFO[n].description} You don’t have this permission, so you can’t give it.` : PERMISSION_INFO[n].description}
                  value={(perms & flag) === flag}
                  disabled={lacks || (n === 'ADMINISTRATOR' && isEveryone)}
                  onChange={(v) => setPerms((p) => (v ? p | flag : p & ~flag))}
                  last={i === list.length - 1}
                  testID={`perm-${n}`}
                />
              );
            })}
          </Section>
        );
      })}
      {(perms & Permission.ADMINISTRATOR) === Permission.ADMINISTRATOR ? (
        <View style={{ margin: space.lg, padding: space.md, borderRadius: radius.sm, borderWidth: 1, borderColor: c.warning }}>
          <T v="small">Administrator grants every permission in every channel, overriding channel settings. Give it only to people you trust completely.</T>
        </View>
      ) : null}
      {!isEveryone ? (
        <View style={{ padding: space.lg }}>
          <Button
            title="Delete role"
            variant="dangerQuiet"
            icon="Trash"
            onPress={async () => {
              if (!(await confirm({ title: `Delete ${role.name}?`, body: 'Members with this role lose it. This can’t be undone.', confirmLabel: 'Delete role', destructive: true }))) return;
              try {
                await api('DELETE', `/servers/${serverId}/roles/${roleId}`);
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
