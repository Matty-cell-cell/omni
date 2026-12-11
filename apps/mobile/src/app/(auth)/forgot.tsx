import { router } from 'expo-router';
import { useState } from 'react';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { space } from '@/theme/tokens';
import { Banner, Button, Field, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

export default function Forgot() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const { busy, error, fields, run } = useSubmit();
  const submit = () =>
    run(async () => {
      await api('POST', '/auth/password/forgot', { email: email.trim() }, { anonymous: true });
      setSent(true);
    });
  return (
    <Screen scroll>
      <Header title="Reset your password" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        {sent ? (
          <>
            <T v="body">If an account uses {email.trim()}, we’ve sent it a link and a code. It works for one hour.</T>
            <T v="small" tone="muted">
              Didn’t get it? Check your spam folder, or wait a minute and try again.
            </T>
            <Button title="I have a code" onPress={() => router.push('/reset-password')} />
          </>
        ) : (
          <>
            <T v="body" tone="muted">
              Enter the email you signed up with. We’ll send a link to choose a new password.
            </T>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" error={fields.email} onSubmitEditing={submit} />
            <Button title="Send reset link" onPress={submit} loading={busy} disabled={!email.includes('@')} />
          </>
        )}
      </FormColumn>
    </Screen>
  );
}
