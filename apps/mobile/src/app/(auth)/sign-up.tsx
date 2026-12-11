import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { Limits, isValidUsername, normalizeUsername, type AuthResponse } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { deviceName, signIn } from '@/lib/session';
import { space } from '@/theme/tokens';
import { Banner, Button, Field, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

export default function SignUp() {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const { busy, error, fields, run } = useSubmit();

  const handle = normalizeUsername(username);
  const usernameHint = username && !isValidUsername(handle) ? `Use ${Limits.usernameMin}–${Limits.usernameMax} letters, numbers, dots or underscores.` : null;
  const dob = year.length === 4 && month && day ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` : '';

  const submit = () =>
    run(async () => {
      const res = await api<AuthResponse>(
        'POST',
        '/auth/register',
        { email: email.trim(), username: handle, displayName: displayName.trim() || undefined, password, dateOfBirth: dob, deviceName: deviceName(), platform: Platform.OS },
        { anonymous: true },
      );
      await signIn(res);
    });

  return (
    <Screen scroll>
      <Header title="Create your account" />
      {error ? <Banner tone="danger" text={error} /> : null}
      <FormColumn style={{ paddingTop: space.xl }}>
        <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" error={fields.email} hint="Used to sign in and recover your account. Never shown to anyone." testID="sign-up-email" />
        <Field
          label="Username"
          value={username}
          onChangeText={setUsername}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username-new"
          error={fields.username ?? usernameHint}
          hint={handle ? `People can find you as @${handle}` : 'Your unique handle. You can change it later.'}
          testID="sign-up-username"
        />
        <Field label="Display name (optional)" value={displayName} onChangeText={setDisplayName} maxLength={Limits.displayNameMax} error={fields.displayName} hint="What people see next to your messages." testID="sign-up-display-name" />
        <Field
          label="Password"
          value={password}
          onChangeText={setPassword}
          secureToggle
          autoComplete="new-password"
          textContentType="newPassword"
          error={fields.password}
          hint={`At least ${Limits.passwordMin} characters. A short sentence works well.`}
          testID="sign-up-password"
        />
        <View style={{ gap: space.xs }}>
          <T v="smallStrong" tone="muted">
            Date of birth
          </T>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Field containerStyle={{ flex: 1 }} placeholder="Day" accessibilityLabel="Day of birth" value={day} onChangeText={(v) => setDay(v.replace(/\D/g, '').slice(0, 2))} keyboardType="number-pad" testID="sign-up-day" />
            <Field containerStyle={{ flex: 1 }} placeholder="Month" accessibilityLabel="Month of birth" value={month} onChangeText={(v) => setMonth(v.replace(/\D/g, '').slice(0, 2))} keyboardType="number-pad" testID="sign-up-month" />
            <Field containerStyle={{ flex: 1.4 }} placeholder="Year" accessibilityLabel="Year of birth" value={year} onChangeText={(v) => setYear(v.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" testID="sign-up-year" />
          </View>
          <T v="small" tone={fields.dateOfBirth ? 'danger' : 'faint'}>
            {fields.dateOfBirth ?? 'OMNI is for people 13 and older. Your birthday is never shown to anyone; it only sets safer defaults for teens.'}
          </T>
        </View>
        <Button title="Create account" onPress={submit} loading={busy} disabled={!email || !handle || !password || !dob} testID="sign-up-submit" />
        <T v="small" tone="faint" style={{ textAlign: 'center' }}>
          OMNI is free. There are no paid plans, ads or upgrades, and there never will be.
        </T>
        <T v="small" tone="muted" style={{ textAlign: 'center' }}>
          Already have an account?{' '}
          <T v="smallStrong" tone="accent" accessibilityRole="link" onPress={() => router.replace('/sign-in')}>
            Sign in
          </T>
        </T>
      </FormColumn>
    </Screen>
  );
}
