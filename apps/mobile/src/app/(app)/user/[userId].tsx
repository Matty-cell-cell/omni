import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Limits, Permission, has, isTimedOut, type Member, type UserProfile } from '@omni/shared';
import { api, errorMessage, get, mediaUrl } from '@/lib/api';
import { useMyRank, useServerPerms } from '@/lib/permissions';
import { useStore } from '@/lib/store';
import { joinVoice } from '@/lib/voice';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { Avatar, ServerIcon, presenceLabel } from '@/ui/Avatar';
import { confirm, toast } from '@/ui/overlays';
import { Button, ErrorState, Field, Icon, Row, Section, Spinner, T } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { Markdown } from '@/features/chat/Markdown';
import { openDm } from '@/features/social/dm';
import { BanSheet, NicknameSheet, ReasonSheet, RolesSheet, TimeoutSheet } from '@/features/moderation/ModSheets';

function monthYear(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function NoteField({ userId, initial }: { userId: string; initial: string }) {
  const [note, setNote] = useState(initial);
  const [saved, setSaved] = useState(initial);
  useEffect(() => {
    setNote(initial);
    setSaved(initial);
  }, [initial]);
  return (
    <Field
      value={note}
      onChangeText={setNote}
      maxLength={Limits.noteMax}
      multiline
      placeholder="Only you can see this"
      testID="profile-note"
      onBlur={async () => {
        if (note === saved) return;
        try {
          await api('PUT', `/users/${userId}/note`, { note });
          setSaved(note);
        } catch (e) {
          toast(errorMessage(e), 'error');
        }
      }}
    />
  );
}

type ModSheet = 'nick' | 'roles' | 'timeout' | 'warn' | 'kick' | 'ban' | null;

export default function Profile() {
  const { userId, serverId } = useLocalSearchParams<{ userId: string; serverId?: string }>();
  const { c } = useTheme();
  const qc = useQueryClient();
  const meId = useStore((s) => s.me?.id);
  const rel = useStore((s) => s.relationships[userId]);
  const presence = useStore((s) => s.presences[userId]);
  const server = useStore((s) => (serverId ? s.servers[serverId] : undefined));
  const roles = useStore((s) => (serverId ? s.roles[serverId] : undefined));
  const perms = useServerPerms(serverId);
  const myRank = useMyRank(serverId ?? '');
  const [sheet, setSheet] = useState<ModSheet>(null);
  const [busy, setBusy] = useState(false);

  const key = ['profile', userId, serverId ?? null];
  const q = useQuery({ queryKey: key, queryFn: () => get<UserProfile>(`/users/${userId}`, serverId ? { serverId } : undefined) });
  const memberQ = useQuery({
    queryKey: ['member', serverId, userId],
    enabled: !!serverId && !!server,
    queryFn: () => get<Member>(`/servers/${serverId}/members/${userId}`).catch(() => null),
  });
  const member = memberQ.data ?? null;
  // Relationship changes arrive over the gateway; keep the profile in step.
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ['profile', userId] });
  }, [rel?.type, qc, userId]);

  const p = q.data;
  const self = userId === meId;
  const relType = rel?.type ?? null;
  const theirRoles = (roles ?? []).filter((r) => member?.roles.includes(r.id) && !r.isDefault).sort((a, b) => b.position - a.position);
  const theirRank = server && member ? (member.user.id === server.ownerId ? Number.POSITIVE_INFINITY : Math.max(0, ...theirRoles.map((r) => r.position))) : 0;
  const outranks = !!server && !!member && !self && myRank > theirRank;
  const timedOut = isTimedOut(member?.timeoutUntil);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const updateMember = (m: Member) => qc.setQueryData(['member', serverId, userId], m);

  if (!p) {
    return (
      <Screen>
        <Header title="Profile" />
        {q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <Spinner />}
      </Screen>
    );
  }

  const status = presence?.status ?? p.status;
  const custom = (presence?.customStatus ?? p.customStatus)?.text ? (presence?.customStatus ?? p.customStatus) : null;
  const banner = mediaUrl(p.bannerUrl);
  const bannerColor = p.bannerColor ?? p.profileColor ?? c.surface2;
  const name = member?.nickname ?? p.displayName;

  const friendButton = () => {
    if (self) return <Button title="Edit profile" icon="PencilSimple" variant="secondary" onPress={() => router.push('/settings/profile')} style={{ flex: 1 }} testID="profile-edit" />;
    if (relType === 'blocked') return null;
    if (relType === 'friend')
      return (
        <Button
          title="Friends"
          icon="Check"
          variant="secondary"
          style={{ flex: 1 }}
          loading={busy}
          testID="profile-friend"
          onPress={async () => {
            if (await confirm({ title: `Remove ${p.displayName} as a friend?`, confirmLabel: 'Remove friend', destructive: true })) void run(() => api('DELETE', `/relationships/${userId}`));
          }}
        />
      );
    if (relType === 'incoming') return <Button title="Accept request" icon="UserPlus" style={{ flex: 1 }} loading={busy} onPress={() => void run(() => api('PUT', `/relationships/${userId}`, { type: 'friend' }))} testID="profile-accept" />;
    if (relType === 'outgoing') return <Button title="Request sent" icon="Clock" variant="secondary" style={{ flex: 1 }} loading={busy} onPress={() => void run(() => api('DELETE', `/relationships/${userId}`))} accessibilityLabel="Cancel friend request" testID="profile-cancel" />;
    return <Button title="Add friend" icon="UserPlus" variant="secondary" style={{ flex: 1 }} loading={busy} onPress={() => void run(() => api('POST', '/relationships', { userId }))} testID="profile-add" />;
  };

  return (
    <Screen scroll>
      <Header title={self ? 'Your profile' : 'Profile'} />
      <View style={{ height: 104, backgroundColor: bannerColor }}>{banner ? <Image source={{ uri: banner }} style={{ width: '100%', height: '100%' }} contentFit="cover" /> : null}</View>
      <View style={{ paddingHorizontal: space.lg, marginTop: -40 }}>
        <View style={{ alignSelf: 'flex-start', borderRadius: 48, borderWidth: 4, borderColor: c.bg }}>
          <Avatar user={p} size={80} presence={p.deleted ? undefined : status} ringColor={c.bg} />
        </View>
        <T v="title" style={{ marginTop: space.sm }} testID="profile-name">
          {name}
        </T>
        <T v="small" tone="muted">
          {`@${p.username}`}
          {member?.nickname ? `  ·  ${p.displayName}` : ''}
          {p.pronouns ? `  ·  ${p.pronouns}` : ''}
        </T>
        <T v="small" tone="muted" style={{ marginTop: space.xs }}>
          {custom ? `${custom.emoji ? `${custom.emoji} ` : ''}${custom.text}` : presenceLabel(status)}
        </T>
        {timedOut && member ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.sm }}>
            <Icon name="Hourglass" size={16} color={c.warning} />
            <T v="small" tone="muted">{`Timed out until ${new Date(member.timeoutUntil!).toLocaleString()}`}</T>
          </View>
        ) : null}
        {!p.deleted ? (
          <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.lg }}>
            {!self && relType !== 'blocked' ? (
              <>
                <Button
                  title="Message"
                  icon="ChatsCircle"
                  style={{ flex: 1 }}
                  testID="profile-message"
                  onPress={async () => {
                    const ch = await openDm(userId);
                    if (ch) router.push(`/channel/${ch.id}`);
                  }}
                />
                <Button
                  title=""
                  icon="Phone"
                  variant="secondary"
                  accessibilityLabel={`Call ${p.displayName}`}
                  onPress={async () => {
                    const ch = await openDm(userId);
                    if (!ch) return;
                    await joinVoice(ch.id, { ring: true });
                    router.push(`/voice/${ch.id}`);
                  }}
                />
              </>
            ) : null}
            {friendButton()}
          </View>
        ) : null}
      </View>

      {p.bio ? (
        <Section label="About">
          <View style={{ padding: space.lg }}>
            <Markdown content={p.bio} />
          </View>
        </Section>
      ) : null}

      <Section label={server ? `In ${server.name}` : 'Member since'}>
        <Row icon="Calendar" title={`Joined OMNI in ${monthYear(p.createdAt)}`} last={!member} />
        {member ? <Row icon="DoorOpen" title={`Joined this server in ${monthYear(member.joinedAt)}`} last={!theirRoles.length} /> : null}
        {member && theirRoles.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, padding: space.lg }} accessibilityLabel={`Roles: ${theirRoles.map((r) => r.name).join(', ')}`}>
            {theirRoles.map((r) => (
              <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.sm, paddingVertical: 4, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: r.color ?? c.textFaint }} />
                <T v="caption">{r.name}</T>
              </View>
            ))}
          </View>
        ) : null}
      </Section>

      {!self && p.mutualServers.length ? (
        <Section label={`Mutual servers · ${p.mutualServers.length}`}>
          {p.mutualServers.map((s, i) => (
            <Row key={s.id} title={s.name} subtitle={s.nickname ? `Goes by ${s.nickname}` : null} leading={<ServerIcon name={s.name} iconUrl={s.iconUrl} size={32} />} onPress={() => router.push(`/server/${s.id}`)} chevron last={i === p.mutualServers.length - 1} />
          ))}
        </Section>
      ) : null}
      {!self && p.mutualFriends.length ? (
        <Section label={`Mutual friends · ${p.mutualFriends.length}`}>
          {p.mutualFriends.map((u, i) => (
            <Row key={u.id} title={u.displayName} subtitle={`@${u.username}`} leading={<Avatar user={u} size={32} presence />} onPress={() => router.push(`/user/${u.id}`)} chevron last={i === p.mutualFriends.length - 1} />
          ))}
        </Section>
      ) : null}

      {!self ? (
        <Section label="Note">
          <View style={{ padding: space.md }}>
            <NoteField userId={userId} initial={p.note} />
          </View>
        </Section>
      ) : null}

      {server && member ? (
        <ModerationSection
          self={self}
          perms={perms}
          outranks={outranks}
          timedOut={timedOut}
          onSheet={setSheet}
          onRemoveTimeout={() =>
            void run(async () => {
              updateMember(await api<Member>('POST', `/servers/${serverId}/members/${userId}/timeout`, { seconds: 0 }));
              toast('Timeout removed');
            })
          }
        />
      ) : null}

      {!self && !p.deleted ? (
        <Section>
          <Row
            icon="Prohibit"
            title={relType === 'blocked' ? 'Unblock' : 'Block'}
            destructive={relType !== 'blocked'}
            testID="profile-block"
            onPress={async () => {
              if (relType === 'blocked') return void run(() => api('DELETE', `/relationships/${userId}`));
              if (await confirm({ title: `Block ${p.displayName}?`, body: 'They won’t be able to message you, call you or send friend requests, and you won’t see their messages. They aren’t notified.', confirmLabel: 'Block', destructive: true }))
                void run(() => api('PUT', `/relationships/${userId}`, { type: 'blocked' }));
            }}
          />
          <Row icon="Flag" title="Report" destructive last onPress={() => router.push({ pathname: '/report', params: { type: 'user', id: userId } })} />
        </Section>
      ) : null}

      {server && member ? (
        <>
          <NicknameSheet serverId={server.id} userId={userId} current={member.nickname} visible={sheet === 'nick'} onClose={() => setSheet(null)} onDone={updateMember} />
          <RolesSheet serverId={server.id} member={member} myRank={myRank} visible={sheet === 'roles'} onClose={() => setSheet(null)} onDone={updateMember} />
          <TimeoutSheet serverId={server.id} user={{ id: userId, displayName: name }} visible={sheet === 'timeout'} onClose={() => setSheet(null)} onDone={updateMember} />
          <ReasonSheet
            visible={sheet === 'warn'}
            onClose={() => setSheet(null)}
            title={`Warn ${name}`}
            body="They get a notification with your reason. Warnings are kept in the moderation history."
            confirmLabel="Send warning"
            reasonRequired
            onSubmit={async (reason) => {
              await api('POST', `/servers/${server.id}/members/${userId}/warn`, { reason });
              toast('Warning sent');
            }}
          />
          <ReasonSheet
            visible={sheet === 'kick'}
            onClose={() => setSheet(null)}
            title={`Remove ${name}?`}
            body="They’re removed from the server. They can come back with an invite."
            confirmLabel="Remove"
            destructive
            onSubmit={async (reason) => {
              await api('POST', `/servers/${server.id}/members/${userId}/kick`, { reason });
              toast(`${name} was removed`);
              router.back();
            }}
          />
          <BanSheet serverId={server.id} user={{ id: userId, displayName: name }} visible={sheet === 'ban'} onClose={() => setSheet(null)} onDone={() => router.back()} />
        </>
      ) : null}
    </Screen>
  );
}

function ModerationSection({ self, perms, outranks, timedOut, onSheet, onRemoveTimeout }: { self: boolean; perms: bigint; outranks: boolean; timedOut: boolean; onSheet: (s: ModSheet) => void; onRemoveTimeout: () => void }) {
  const rows: { key: string; el: (last: boolean) => React.ReactNode }[] = [];
  if (self ? has(perms, Permission.CHANGE_NICKNAME) || has(perms, Permission.MANAGE_NICKNAMES) : has(perms, Permission.MANAGE_NICKNAMES) && outranks)
    rows.push({ key: 'nick', el: (last) => <Row icon="PencilSimple" title={self ? 'Change my nickname' : 'Change nickname'} onPress={() => onSheet('nick')} last={last} testID="mod-nick" /> });
  if (has(perms, Permission.MANAGE_ROLES) && (outranks || self)) rows.push({ key: 'roles', el: (last) => <Row icon="Tag" title="Manage roles" onPress={() => onSheet('roles')} chevron last={last} testID="mod-roles" /> });
  if (!self && outranks && has(perms, Permission.TIMEOUT_MEMBERS)) {
    rows.push({ key: 'warn', el: (last) => <Row icon="Warning" title="Warn" onPress={() => onSheet('warn')} last={last} testID="mod-warn" /> });
    rows.push({
      key: 'timeout',
      el: (last) => (timedOut ? <Row icon="Hourglass" title="Remove timeout" onPress={onRemoveTimeout} last={last} /> : <Row icon="Hourglass" title="Time out" destructive onPress={() => onSheet('timeout')} last={last} testID="mod-timeout" />),
    });
  }
  if (!self && outranks && has(perms, Permission.KICK_MEMBERS)) rows.push({ key: 'kick', el: (last) => <Row icon="UserMinus" title="Remove from server" destructive onPress={() => onSheet('kick')} last={last} testID="mod-kick" /> });
  if (!self && outranks && has(perms, Permission.BAN_MEMBERS)) rows.push({ key: 'ban', el: (last) => <Row icon="Gavel" title="Ban" destructive onPress={() => onSheet('ban')} last={last} testID="mod-ban" /> });
  if (!rows.length) return null;
  return (
    <Section label={self ? 'This server' : 'Moderation'}>
      {rows.map((r, i) => (
        <View key={r.key}>{r.el(i === rows.length - 1)}</View>
      ))}
    </Section>
  );
}
