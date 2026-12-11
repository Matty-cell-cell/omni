import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { Role } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { useMyRank } from '@/lib/permissions';
import { applyDispatch, useStore, EMPTY_ARRAY } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { toast } from '@/ui/overlays';
import { Button, Icon, IconButton, Row, Section, T } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';

export default function Roles() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const roles = useStore((s) => s.roles[serverId]) ?? EMPTY_ARRAY;
  const myRank = useMyRank(serverId);
  const [busy, setBusy] = useState(false);
  const counts = useQuery({ queryKey: ['role-counts', serverId, roles.length], queryFn: () => get<(Role & { memberCount: number | null })[]>(`/servers/${serverId}/roles`) });
  const countOf = (id: string) => counts.data?.find((r) => r.id === id)?.memberCount;
  const ordered = [...roles].filter((r) => !r.isDefault).sort((a, b) => b.position - a.position);
  const everyone = roles.find((r) => r.isDefault);

  const move = async (index: number, dir: -1 | 1) => {
    const next = [...ordered];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j]!, next[index]!];
    setBusy(true);
    try {
      await api('PUT', `/servers/${serverId}/roles-order`, { roleIds: next.map((r) => r.id) });
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setBusy(true);
    try {
      const role = await api<Role>('POST', `/servers/${serverId}/roles`, { name: 'New role' });
      applyDispatch('ROLE_CREATE', role);
      router.push(`/server/${serverId}/settings/role/${role.id}`);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll>
      <Header title="Roles" right={<Button title="New" size="sm" icon="Plus" loading={busy} onPress={() => void create()} testID="role-new" />} />
      <T v="small" tone="muted" style={{ padding: space.lg }}>
        Roles higher in the list outrank those below. Members get every permission from every role they have. You can only edit and move roles below your own highest role.
      </T>
      {ordered.length ? (
        <Section>
          {ordered.map((r, i) => {
            const locked = r.position >= myRank;
            const n = countOf(r.id);
            return (
              <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Row
                    title={r.name}
                    subtitle={[n != null ? `${n} ${n === 1 ? 'member' : 'members'}` : null, locked ? 'Above your highest role' : null].filter(Boolean).join(' · ') || null}
                    leading={<View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: r.color ?? c.textFaint }} />}
                    onPress={locked ? undefined : () => router.push(`/server/${serverId}/settings/role/${r.id}`)}
                    chevron={!locked}
                    trailing={locked ? <Icon name="Lock" size={16} color={c.textFaint} /> : undefined}
                    last={i === ordered.length - 1}
                    testID={`role-${r.name}`}
                  />
                </View>
                {!locked ? (
                  <View style={{ flexDirection: 'row', paddingRight: space.sm }}>
                    <IconButton name="ArrowUp" size={18} label={`Move ${r.name} up`} disabled={busy || i === 0 || ordered[i - 1]!.position >= myRank} onPress={() => void move(i, -1)} />
                    <IconButton name="ArrowDown" size={18} label={`Move ${r.name} down`} disabled={busy || i === ordered.length - 1} onPress={() => void move(i, 1)} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </Section>
      ) : (
        <T v="small" tone="faint" style={{ paddingHorizontal: space.lg }}>
          No roles yet. Everyone has the permissions of @everyone below.
        </T>
      )}
      {everyone ? (
        <Section footer="Applies to every member, including people who just joined.">
          <Row icon="Users" title="@everyone" subtitle="Default permissions" onPress={() => router.push(`/server/${serverId}/settings/role/${everyone.id}`)} chevron last testID="role-everyone" />
        </Section>
      ) : null}
    </Screen>
  );
}
