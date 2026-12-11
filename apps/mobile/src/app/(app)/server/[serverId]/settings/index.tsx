import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import type { Member } from '@omni/shared';
import { api, get } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { MODERATION_PERMS, Permission, canAny, has, useServerPerms } from '@/lib/permissions';
import { useStore } from '@/lib/store';
import { space } from '@/theme/tokens';
import { Avatar, ServerIcon } from '@/ui/Avatar';
import { Sheet, toast } from '@/ui/overlays';
import { Button, EmptyState, Field, Row, Section, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

function TransferSheet({ serverId, visible, onClose }: { serverId: string; visible: boolean; onClose: () => void }) {
  const meId = useStore((s) => s.me?.id);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Member[]>([]);
  const [pick, setPick] = useState<Member | null>(null);
  const [password, setPassword] = useState('');
  const { busy, error, fields, run } = useSubmit();
  const search = async (text: string) => {
    setQ(text);
    if (text.trim().length < 1) return setResults([]);
    try {
      setResults((await get<Member[]>(`/servers/${serverId}/members`, { q: text.trim(), limit: 10 })).filter((m) => m.user.id !== meId && !m.user.deleted));
    } catch {
      /* typing; ignore */
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Transfer ownership">
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <T v="small" tone="muted">
          The new owner gets full control, including deleting the server. You stay a member with your current roles.
        </T>
        {pick ? (
          <Row title={pick.user.displayName} subtitle={`@${pick.user.username}`} leading={<Avatar user={pick.user} size={32} />} onPress={() => setPick(null)} value="Change" last />
        ) : (
          <>
            <Field label="New owner" value={q} onChangeText={(t) => void search(t)} placeholder="Search members" autoCapitalize="none" />
            {results.map((m) => (
              <Row key={m.user.id} title={m.nickname ?? m.user.displayName} subtitle={`@${m.user.username}`} leading={<Avatar user={m.user} size={32} />} onPress={() => setPick(m)} />
            ))}
          </>
        )}
        {error ? (
          <T v="small" tone="danger">
            {error}
          </T>
        ) : null}
        <Field label="Your password" value={password} onChangeText={setPassword} secureToggle error={fields.password ?? null} />
        <Button
          title="Transfer"
          variant="danger"
          disabled={!pick || !password}
          loading={busy}
          onPress={async () => {
            const r = await run(() => api('POST', `/servers/${serverId}/transfer`, { userId: pick!.user.id, password }));
            if (r !== undefined) {
              toast(`${pick!.user.displayName} now owns this server`);
              onClose();
            }
          }}
        />
      </View>
    </Sheet>
  );
}

function DeleteSheet({ serverId, name, visible, onClose }: { serverId: string; name: string; visible: boolean; onClose: () => void }) {
  const [confirmName, setConfirmName] = useState('');
  const { busy, error, run } = useSubmit();
  return (
    <Sheet visible={visible} onClose={onClose} title={`Delete ${name}?`}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <T v="small" tone="muted">
          Every channel, message and file in this server is deleted for everyone. This can’t be undone.
        </T>
        {error ? (
          <T v="small" tone="danger">
            {error}
          </T>
        ) : null}
        <Field label={`Type “${name}” to confirm`} value={confirmName} onChangeText={setConfirmName} autoCapitalize="none" testID="delete-server-name" />
        <Button
          title="Delete server"
          variant="danger"
          disabled={confirmName.trim() !== name}
          loading={busy}
          testID="delete-server-confirm"
          onPress={async () => {
            const r = await run(() => api('POST', `/servers/${serverId}/delete`, { confirmName: confirmName.trim() }));
            if (r !== undefined) {
              onClose();
              router.dismissTo('/');
            }
          }}
        />
      </View>
    </Sheet>
  );
}

export default function ServerSettings() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const server = useStore((s) => s.servers[serverId]);
  const meId = useStore((s) => s.me?.id);
  const perms = useServerPerms(serverId);
  const [sheet, setSheet] = useState<'transfer' | 'delete' | null>(null);
  if (!server) return null;
  const owner = server.ownerId === meId;
  const go = (p: string) => () => router.push(`/server/${serverId}/settings/${p}`);
  const manage = has(perms, Permission.MANAGE_SERVER);
  const anything = manage || has(perms, Permission.MANAGE_ROLES) || has(perms, Permission.MANAGE_CHANNELS) || canAny(perms, MODERATION_PERMS) || owner;
  return (
    <Screen scroll>
      <Header title="Server settings" subtitle={server.name} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg }}>
        <ServerIcon name={server.name} iconUrl={server.iconUrl} size={56} />
        <View style={{ flex: 1 }}>
          <T v="heading">{server.name}</T>
          <T v="small" tone="muted">
            {`${server.memberCount} ${server.memberCount === 1 ? 'member' : 'members'} · ${server.visibility === 'public' ? (server.discoverable ? 'Public, listed in Discover' : 'Public') : 'Private'}`}
          </T>
        </View>
      </View>
      {!anything ? <EmptyState icon="Lock" title="Nothing to manage" body="You don’t have permission to change this server’s settings." /> : null}
      {manage || has(perms, Permission.MANAGE_ROLES) || has(perms, Permission.MANAGE_CHANNELS) ? (
        <Section label="Server">
          {manage ? <Row icon="PencilSimple" title="Overview" subtitle="Name, icon, description, Discover" onPress={go('overview')} chevron testID="ss-overview" /> : null}
          {has(perms, Permission.MANAGE_ROLES) ? <Row icon="Tag" title="Roles" subtitle="Who can do what" onPress={go('roles')} chevron testID="ss-roles" /> : null}
          {has(perms, Permission.MANAGE_CHANNELS) ? <Row icon="ListBullets" title="Channels" subtitle="Order and categories" onPress={go('channels')} chevron testID="ss-channels" /> : null}
          {manage ? <Row icon="Link" title="Invites" onPress={go('invites')} chevron last testID="ss-invites" /> : <View />}
        </Section>
      ) : null}
      {canAny(perms, MODERATION_PERMS) || manage ? (
        <Section label="Moderation">
          {manage ? <Row icon="ShieldCheck" title="Safety" subtitle="Verification, raid protection" onPress={go('safety')} chevron testID="ss-safety" /> : null}
          {has(perms, Permission.MANAGE_REPORTS) ? <Row icon="Flag" title="Reports" onPress={go('reports')} chevron testID="ss-reports" /> : null}
          {canAny(perms, Permission.TIMEOUT_MEMBERS | Permission.KICK_MEMBERS | Permission.BAN_MEMBERS | Permission.VIEW_AUDIT_LOG) ? <Row icon="Gavel" title="Moderation history" onPress={go('moderation')} chevron testID="ss-cases" /> : null}
          {has(perms, Permission.BAN_MEMBERS) ? <Row icon="Prohibit" title="Bans" onPress={go('bans')} chevron testID="ss-bans" /> : null}
          {has(perms, Permission.VIEW_AUDIT_LOG) ? <Row icon="ClipboardText" title="Audit log" subtitle="Every settings and moderation change" onPress={go('audit')} chevron last testID="ss-audit" /> : <View />}
        </Section>
      ) : null}
      {owner ? (
        <Section label="Ownership">
          <Row icon="Crown" title="Transfer ownership" onPress={() => setSheet('transfer')} />
          <Row icon="Trash" title="Delete server" destructive onPress={() => setSheet('delete')} last testID="ss-delete" />
        </Section>
      ) : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        <T v="caption" tone="faint" style={{ textAlign: 'center' }}>
          Every server feature is free, for every server, regardless of size.
        </T>
      </FormColumn>
      <TransferSheet serverId={serverId} visible={sheet === 'transfer'} onClose={() => setSheet(null)} />
      <DeleteSheet serverId={serverId} name={server.name} visible={sheet === 'delete'} onClose={() => setSheet(null)} />
    </Screen>
  );
}
