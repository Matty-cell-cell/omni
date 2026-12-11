import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Limits } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { useSession } from '@/lib/session';
import { space } from '@/theme/tokens';
import { Banner, Button, Field, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

/** Opened from the reset email (web link) or by pasting the code from it. */
export default function ResetPassword() {
  const params = useLocalSearchParams<{ token?: string }>();
  const [token, setToken] = useState(params.token ?? '');
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const signedIn = useSession((s) => s.status === 'signedIn');
  const { busy, error, fields, run } = useSubmit();
  const submit = () =>
    run(async () => {
      await api('POST', '/auth/password/reset', { token: token.trim(), password }, { anonymous: true });
      setDone(true);
    });
  return (
    <Screen scroll>
      <Header title="Choose a new password" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        {done ? (
          <>
            <T v="body">Your password was changed and every device was signed out.</T>
            <Button title={signedIn ? 'Done' : 'Sign in'} onPress={() => router.replace(signedIn ? '/' : '/sign-in')} />
          </>
        ) : (
          <>
            {!params.token ? <Field label="Code from the email" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} error={fields.token} /> : null}
            <Field label="New password" value={password} onChangeText={setPassword} secureToggle autoComplete="new-password" error={fields.password} hint={`At least ${Limits.passwordMin} characters.`} onSubmitEditing={submit} />
            <Button title="Change password" onPress={submit} loading={busy} disabled={!token || password.length < Limits.passwordMin} />
          </>
        )}
      </FormColumn>
    </Screen>
  );
}
