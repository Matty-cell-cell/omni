import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, type ReportReason } from '@omni/shared';
import { REASON_LABELS } from '@/features/moderation/reasons';
import { api, get } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { toast } from '@/ui/overlays';
import { Banner, Button, ChoiceRows, Field, Section, Spinner, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

const TARGET_LABEL = { message: 'message', user: 'person', server: 'server' } as const;

/**
 * Reports go to the server’s moderators (for messages in a server) and to OMNI’s safety team.
 * The person reported is never told who reported them.
 */
export default function Report() {
  const { type, id, channelId } = useLocalSearchParams<{ type: 'message' | 'user' | 'server'; id: string; channelId?: string }>();
  const { c } = useTheme();
  const reasons = useQuery({ queryKey: ['report-reasons'], queryFn: () => get<ReportReason[]>('/report-reasons'), staleTime: Infinity });
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [details, setDetails] = useState('');
  const { busy, error, fields, run } = useSubmit();
  const target = TARGET_LABEL[type] ?? 'content';

  return (
    <Screen scroll>
      <Header title={`Report ${target}`} />
      <FormColumn style={{ paddingTop: space.lg }}>
        <T v="small" tone="muted">
          {type === 'message'
            ? 'Moderators of this server and OMNI’s safety team can see what you report. The sender isn’t told who reported it.'
            : 'OMNI’s safety team reviews reports. The person or server you report isn’t told who reported them.'}
        </T>
      </FormColumn>
      {error ? (
        <View style={{ marginTop: space.lg }}>
          <Banner tone="danger" text={error} />
        </View>
      ) : null}
      <Section label="What’s wrong?">
        {reasons.isPending ? (
          <Spinner />
        ) : (
          <ChoiceRows value={reason as ReportReason} onChange={setReason} options={(reasons.data ?? (Object.keys(REASON_LABELS) as ReportReason[])).map((r) => ({ value: r, label: REASON_LABELS[r]?.label ?? r, description: REASON_LABELS[r]?.description }))} />
        )}
      </Section>
      {reason === 'self_harm' ? (
        <FormColumn style={{ paddingTop: space.lg }}>
          <View style={{ borderLeftWidth: 3, borderColor: c.accent, paddingLeft: space.md }}>
            <T v="small">If someone is in immediate danger, contact local emergency services. You can also reach out to them directly — a kind message can help.</T>
          </View>
        </FormColumn>
      ) : null}
      <FormColumn style={{ paddingTop: space.lg }}>
        <Field label={reason === 'other' ? 'Details' : 'Details (optional)'} value={details} onChangeText={setDetails} multiline maxLength={Limits.reportDetailsMax} placeholder="Anything that helps us understand" error={fields.details ?? null} testID="report-details" style={{ minHeight: 96, textAlignVertical: 'top' }} />
        <Button
          title="Send report"
          disabled={!reason || (reason === 'other' && !details.trim())}
          loading={busy}
          testID="report-send"
          onPress={async () => {
            const res = await run(() => api('POST', '/reports', { targetType: type, targetId: id, channelId: channelId || undefined, reason, details: details.trim() || undefined }));
            if (res !== undefined) {
              toast('Thanks — your report was sent');
              router.back();
            }
          }}
        />
        <Button title="See your reports" variant="ghost" size="sm" onPress={() => router.push('/settings/reports')} />
      </FormColumn>
    </Screen>
  );
}
