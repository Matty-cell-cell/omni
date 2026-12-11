import { useInfiniteQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { FlatList, View } from 'react-native';
import { PERMISSION_INFO, parsePermissions, permissionNames, type AuditAction, type AuditLogEntry } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { duration, relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { EmptyState, ErrorState, Spinner, T } from '@/ui/primitives';
import { Header } from '@/ui/Screen';

const VERB: Record<AuditAction, string> = {
  server_update: 'updated the server',
  channel_create: 'created a channel',
  channel_update: 'edited a channel',
  channel_delete: 'deleted a channel',
  category_create: 'created a category',
  category_update: 'renamed a category',
  category_delete: 'deleted a category',
  overwrite_update: 'changed channel permissions',
  overwrite_delete: 'removed channel permissions',
  role_create: 'created a role',
  role_update: 'edited a role',
  role_delete: 'deleted a role',
  member_update: 'edited a member',
  member_roles_update: 'changed a member’s roles',
  member_kick: 'removed a member',
  member_ban: 'banned a member',
  member_unban: 'unbanned a member',
  member_timeout: 'timed out a member',
  member_warn: 'warned a member',
  member_voice_update: 'changed a member’s voice state',
  member_voice_disconnect: 'disconnected a member from voice',
  message_delete: 'deleted a message',
  message_bulk_delete: 'deleted messages',
  message_pin: 'pinned a message',
  message_unpin: 'unpinned a message',
  invite_create: 'created an invite',
  invite_delete: 'revoked an invite',
  ownership_transfer: 'transferred ownership',
  raid_lockdown: 'changed invite lockdown',
  report_resolve: 'resolved a report',
};

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function show(v: unknown): string {
  if (v === null || v === undefined || v === '') return 'none';
  if (typeof v === 'string') return ISO.test(v) ? new Date(v).toLocaleString() : v.length > 40 ? `${v.slice(0, 40)}…` : v;
  if (typeof v === 'boolean') return v ? 'on' : 'off';
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'none';
  return typeof v === 'object' ? 'changed' : String(v);
}

const LABEL: Record<string, string> = { timeoutUntil: 'until', slowmode: 'slow mode', userLimit: 'user limit', ageRestricted: '18+', categoryId: 'category', iconKey: 'icon', bannerKey: 'banner', maxAge: 'expires after', maxUses: 'max uses', deletedMessagesSeconds: 'deleted messages from the last' };
const SECONDS = new Set(['slowmode', 'maxAge', 'deletedMessagesSeconds']);
const ZERO_IS_NONE = new Set(['slowmode', 'maxAge', 'maxUses', 'userLimit']);

function showValue(k: string, v: unknown): string {
  if (typeof v === 'number' && v === 0 && ZERO_IS_NONE.has(k)) return k === 'slowmode' ? 'off' : 'no limit';
  if (typeof v === 'number' && SECONDS.has(k)) return duration(v);
  return show(v);
}

/** One readable line per change. Permission bitfields become names. */
function describe(k: string, v: { from?: unknown; to?: unknown }): string {
  if (k === 'permissions') {
    const from = parsePermissions(v.from as string | undefined);
    const to = parsePermissions(v.to as string | undefined);
    const added = permissionNames(to & ~from).map((n) => PERMISSION_INFO[n].label);
    const removed = permissionNames(from & ~to).map((n) => PERMISSION_INFO[n].label);
    return [added.length ? `allowed ${added.join(', ')}` : null, removed.length ? `removed ${removed.join(', ')}` : null].filter(Boolean).join('; ') || 'permissions unchanged';
  }
  const label = LABEL[k] ?? k;
  if ('from' in v && 'to' in v) return `${label}: ${showValue(k, v.from)} → ${showValue(k, v.to)}`;
  if ('to' in v) return `${label}: ${showValue(k, v.to)}`;
  return `${label}: was ${showValue(k, v.from)}`;
}

/** With a member's name, "timed out a member" reads better as "timed out Bea". */
const MEMBER_VERB: Partial<Record<AuditAction, string>> = {
  member_update: 'edited',
  member_roles_update: 'changed the roles of',
  member_kick: 'removed',
  member_ban: 'banned',
  member_unban: 'unbanned',
  member_timeout: 'timed out',
  member_warn: 'warned',
  member_voice_update: 'changed the voice state of',
  member_voice_disconnect: 'disconnected from voice:',
};

function verb(e: AuditLogEntry): string {
  if (e.action === 'member_timeout' && e.changes?.timeoutUntil && !e.changes.timeoutUntil.to) return e.targetLabel ? 'removed the timeout for' : 'removed a member’s timeout';
  if (e.targetType === 'member' && e.targetLabel && MEMBER_VERB[e.action]) return MEMBER_VERB[e.action]!;
  return VERB[e.action] ?? e.action;
}

export default function AuditLog() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const q = useInfiniteQuery({
    queryKey: ['audit', serverId],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => get<AuditLogEntry[]>(`/servers/${serverId}/audit-log`, { before: pageParam, limit: 50 }),
    getNextPageParam: (last) => (last.length === 50 ? last[last.length - 1]!.id : undefined),
  });
  const items = q.data?.pages.flat() ?? [];
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Audit log" />
      <FlatList
        data={items}
        keyExtractor={(e) => e.id}
        onRefresh={() => void q.refetch()}
        refreshing={q.isRefetching}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
        renderItem={({ item: e }) => {
          const changes = Object.entries(e.changes ?? {}).filter(([k, v]) => v && ('from' in v || 'to' in v) && !(e.action === 'member_timeout' && k === 'timeoutUntil' && !v.to));
          return (
            <View style={{ flexDirection: 'row', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border }}>
              {e.actor ? <Avatar user={e.actor} size={32} /> : <View style={{ width: 32 }} />}
              <View style={{ flex: 1, gap: 2 }}>
                <T v="body">
                  <T v="bodyStrong">{e.actor?.displayName ?? 'OMNI'}</T>
                  {` ${verb(e)}`}
                  {e.targetLabel ? <T v="bodyStrong">{` ${e.targetLabel}`}</T> : null}
                </T>
                {changes.slice(0, 6).map(([k, v]) => (
                  <T key={k} v="small" tone="muted">
                    {describe(k, v)}
                  </T>
                ))}
                {e.reason ? <T v="small">{`Reason: ${e.reason}`}</T> : null}
                <T v="caption" tone="faint">
                  {relativeTime(e.createdAt)}
                </T>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="ClipboardText" title="Nothing logged yet" body="Settings and moderation changes appear here." />}
        ListFooterComponent={q.isFetchingNextPage ? <Spinner /> : undefined}
      />
    </View>
  );
}
