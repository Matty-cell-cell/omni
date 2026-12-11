import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import type { AuthResponse } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { signIn } from '@/lib/session';
import { space } from '@/theme/tokens';
import { Banner, Button, Field, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

export default function Mfa() {
  const { ticket } = useLocalSearchParams<{ ticket: string }>();
  const [code, setCode] = useState('');
  const { busy, error, run } = useSubmit();
  const submit = () =>
    run(async () => {
      const res = await api<AuthResponse>('POST', '/auth/mfa', { ticket, code: code.replace(/\s/g, '') }, { anonymous: true });
      await signIn(res);
    });
  return (
    <Screen scroll>
      <Header title="Two-step sign in" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        <T v="body" tone="muted">
          Enter the 6-digit code from your authenticator app. You can also use one of your backup codes.
        </T>
        <Field label="Code" value={code} onChangeText={setCode} autoFocus autoCapitalize="none" autoComplete="one-time-code" textContentType="oneTimeCode" keyboardType="default" onSubmitEditing={submit} testID="mfa-code" />
        <Button title="Continue" onPress={submit} loading={busy} disabled={code.trim().length < 6} />
      </FormColumn>
    </Screen>
  );
}
