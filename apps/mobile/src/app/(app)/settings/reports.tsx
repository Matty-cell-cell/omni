import { useQuery } from '@tanstack/react-query';
import { FlatList, View } from 'react-native';
import type { Report } from '@omni/shared';
import { errorMessage, get } from '@/lib/api';
import { relativeTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { EmptyState, ErrorState, Spinner, T } from '@/ui/primitives';
import { Header } from '@/ui/Screen';
import { REASON_LABELS, REPORT_STATUS_LABEL } from '@/features/moderation/reasons';

const TARGET = { message: 'A message', user: 'A person', server: 'A server' } as const;

/** What happened to the reports you sent. You see the outcome, never the other side’s details. */
export default function MyReports() {
  const { c } = useTheme();
  const q = useQuery({ queryKey: ['reports-mine'], queryFn: () => get<Report[]>('/reports/mine') });
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Header title="Your reports" />
      <FlatList
        data={q.data ?? []}
        keyExtractor={(r) => r.id}
        onRefresh={() => void q.refetch()}
        refreshing={q.isRefetching}
        renderItem={({ item: r }) => (
          <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md, borderBottomWidth: 1, borderColor: c.border, gap: 2 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md }}>
              <T v="bodyStrong" style={{ flex: 1 }}>
                {`${TARGET[r.targetType]} · ${REASON_LABELS[r.reason]?.label ?? r.reason}`}
              </T>
              <T v="small" tone={r.status === 'open' ? 'muted' : r.status === 'actioned' ? 'success' : 'muted'}>
                {REPORT_STATUS_LABEL[r.status]}
              </T>
            </View>
            <T v="small" tone="muted">
              {`Sent ${relativeTime(r.createdAt)}${r.resolvedAt ? ` · reviewed ${relativeTime(r.resolvedAt)}` : ''}`}
            </T>
            {r.resolutionNote ? (
              <T v="small" style={{ marginTop: space.xs }}>
                {r.resolutionNote}
              </T>
            ) : null}
          </View>
        )}
        ListEmptyComponent={
          q.isPending ? <Spinner /> : q.isError ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <EmptyState icon="Flag" title="No reports" body="If something breaks the rules or makes you feel unsafe, report it from the message, profile or server menu. You’ll see what happened here." />
        }
      />
    </View>
  );
}
