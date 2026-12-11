import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { useSession } from '@/lib/session';
import { space } from '@/theme/tokens';
import { Banner, Button, Field, Spinner, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

/** Opened from the confirmation email, or with the code pasted in. */
export default function VerifyEmail() {
  const params = useLocalSearchParams<{ token?: string }>();
  const [token, setToken] = useState(params.token ?? '');
  const [done, setDone] = useState(false);
  const signedIn = useSession((s) => s.status === 'signedIn');
  const { busy, error, run } = useSubmit();
  const submit = (t = token) =>
    run(async () => {
      await api('POST', '/auth/email/verify', { token: t.trim() }, { anonymous: true });
      setDone(true);
    });
  useEffect(() => {
    if (params.token) void submit(params.token);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.token]);
  return (
    <Screen scroll>
      <Header title="Confirm your email" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        {done ? (
          <>
            <T v="body">Thanks, your email is confirmed.</T>
            <Button title="Continue" onPress={() => router.replace(signedIn ? '/' : '/sign-in')} />
          </>
        ) : busy && params.token ? (
          <Spinner />
        ) : (
          <>
            <T v="body" tone="muted">
              Paste the code from the email we sent you.
            </T>
            <Field label="Code" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} onSubmitEditing={() => submit()} testID="verify-code" />
            <Button title="Confirm" onPress={() => submit()} loading={busy} disabled={!token.trim()} />
          </>
        )}
      </FormColumn>
    </Screen>
  );
}
