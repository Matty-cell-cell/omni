import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Platform, type TextInputInstance, View } from 'react-native';
import type { AuthResponse } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { deviceName, signIn } from '@/lib/session';
import { space } from '@/theme/tokens';
import { Banner, Button, Field, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

type LoginResult = AuthResponse | { mfaRequired: true; ticket: string };

export default function SignIn() {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const pw = useRef<TextInputInstance>(null);
  const { busy, error, fields, run } = useSubmit();

  const submit = () =>
    run(async () => {
      const res = await api<LoginResult>('POST', '/auth/login', { login: login.trim(), password, deviceName: deviceName(), platform: Platform.OS }, { anonymous: true });
      if ('mfaRequired' in res) router.push({ pathname: '/mfa', params: { ticket: res.ticket } });
      else await signIn(res);
    });

  return (
    <Screen scroll>
      <Header title="Sign in" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        <Field
          label="Username or email"
          value={login}
          onChangeText={setLogin}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          textContentType="username"
          returnKeyType="next"
          onSubmitEditing={() => pw.current?.focus()}
          error={fields.login}
          testID="sign-in-login"
        />
        <Field
          ref={pw}
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureToggle
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={submit}
          error={fields.password}
          testID="sign-in-password"
        />
        <Button title="Sign in" onPress={submit} loading={busy} disabled={!login || !password} testID="sign-in-submit" />
        <View style={{ alignItems: 'center', gap: space.sm }}>
          <Button title="Forgot your password?" variant="ghost" size="sm" onPress={() => router.push('/forgot')} />
          <T v="small" tone="muted">
            New here?{' '}
            <T v="smallStrong" tone="accent" onPress={() => router.replace('/sign-up')} accessibilityRole="link">
              Create an account
            </T>
          </T>
        </View>
      </FormColumn>
    </Screen>
  );
}
