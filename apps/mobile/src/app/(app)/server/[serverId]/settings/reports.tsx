import { useInfiniteQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { FlatList, View } from 'react-native';
import type { Report, ReportStatus } from '@omni/shared';
import { api, errorMessage, get } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { Sheet, toast } from '@/ui/overlays';
import { Button, EmptyState, ErrorState, Field, Segmented, Spinner, T } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { Markdown } from '@/features/chat/Markdown';
import { REASON_LABELS, REPORT_STATUS_LABEL } from '@/features/moderation/reasons';

function ResolveSheet({ report, onClose, onDone }: { report: Report | null; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const resolve = async (status: 'actioned' | 'dismissed') => {
    if (!report) return;
    setBusy(true);
    try {
      await api('POST', `/reports/${report.id}/resolve`, { status, note: note.trim() || undefined });
      setNote('');
      onDone();
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={!!report} onClose={onClose} title="Resolve report">
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <T v="small" tone="muted">
          The reporter sees the outcome and your note, but not who resolved it. Take any action first — from the message or their profile.
        </T>
        <Field label="Note to the reporter (optional)" value={note} onChangeText={setNote} multiline maxLength={512} />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="No action needed" variant="secondary" style={{ flex: 1 }} disabled={busy} onPress={() => void resolve('dismissed')} />
          <Button title="Action taken" style={{ flex: 1 }} loading={busy} onPress={() => void resolve('actioned')} testID="report-actioned" />
        </View>
      </View>
    </Sheet>
  );
}

export default function ServerReports() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const [status, setStatus] = useState<ReportStatus | 'all'>('open');
  const [resolving, setResolving] = useState<Report | null>(null);
  const q = useInfiniteQuery({
    queryKey: ['server-reports', serverId, status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => get<Report[]>(`/servers/${serverId}/reports`, { status, before: pageParam }),
    getNextPageParam: (last) => (last.length === 50 ? last[last.length - 1]!.id : undefined),
  });
  const items = q.data?.pages.flat() ?? [];
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Reports" />
      <View style={{ padding: space.md }}>
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { value: 'open', label: 'Open' },
            { value: 'actioned', label: 'Actioned' },
            { value: 'dismissed', label: 'Dismissed' },
            { value: 'all', label: 'All' },
          ]}
        />
      </View>
      <FlatList
        data={items}
        keyExtractor={(r) => r.id}
        onRefresh={() => void q.refetch()}
        refreshing={q.isRefetching}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && void q.fetchNextPage()}
        renderItem={({ item: r }) => {
          const msg = r.target?.message;
          const user = r.target?.user ?? msg?.author ?? null;
          return (
            <View style={{ padding: space.lg, gap: space.sm, borderBottomWidth: 1, borderColor: c.border }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
                <T v="bodyStrong" style={{ flex: 1 }}>
                  {REASON_LABELS[r.reason]?.label ?? r.reason}
                </T>
                <T v="small" tone="muted">
                  {r.status === 'open' ? relativeTime(r.createdAt) : REPORT_STATUS_LABEL[r.status]}
                </T>
              </View>
              {r.details ? <T v="small">{`“${r.details}”`}</T> : null}
              {user ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                  <Avatar user={user} size={24} />
                  <T v="small" tone="muted">{`${r.targetType === 'message' ? 'Message by' : 'About'} ${user.displayName} (@${user.username})`}</T>
                </View>
              ) : null}
              {msg ? (
                <View style={{ borderLeftWidth: 3, borderColor: c.border, paddingLeft: space.md }}>
                  {msg.content ? <Markdown content={msg.content} /> : <T v="small" tone="faint">Attachments only</T>}
                </View>
              ) : null}
              {r.resolutionNote ? <T v="small" tone="muted">{`Note: ${r.resolutionNote}`}</T> : null}
              <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                {msg ? <Button title="Go to message" size="sm" variant="secondary" onPress={() => router.push({ pathname: '/channel/[channelId]', params: { channelId: msg.channelId, message: msg.id } })} /> : null}
                {user ? <Button title="Profile" size="sm" variant="secondary" onPress={() => router.push({ pathname: '/user/[userId]', params: { userId: user.id, serverId } })} /> : null}
                {r.status === 'open' ? <Button title="Resolve" size="sm" onPress={() => setResolving(r)} testID="report-resolve" /> : null}
              </View>
            </View>
          );
        }}
        ListEmptyComponent={q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="Flag" title={status === 'open' ? 'No open reports' : 'Nothing here'} body={status === 'open' ? 'When members report messages in this server, they appear here. Reporters stay anonymous to you.' : undefined} />}
        ListFooterComponent={q.isFetchingNextPage ? <Spinner /> : undefined}
      />
      <ResolveSheet report={resolving} onClose={() => setResolving(null)} onDone={() => void q.refetch()} />
    </View>
  );
}
