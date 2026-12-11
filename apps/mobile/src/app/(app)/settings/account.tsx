import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { Limits, normalizeUsername, type SelfUser } from '@omni/shared';
import { api } from '@/lib/api';
import { useSubmit } from '@/lib/forms';
import { signOut } from '@/lib/session';
import { applyDispatch, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Sheet, toast } from '@/ui/overlays';
import { Banner, Button, Field, Row, Section, T } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { MONO } from '@/features/chat/Markdown';

type SheetName = 'username' | 'email' | 'password' | 'totp-on' | 'totp-off' | 'delete' | null;

function FormSheet({ visible, onClose, title, intro, children, submitLabel, onSubmit, busy, error, destructive, disabled }: { visible: boolean; onClose: () => void; title: string; intro?: string; children: React.ReactNode; submitLabel: string; onSubmit: () => void; busy: boolean; error: string | null; destructive?: boolean; disabled?: boolean }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        {intro ? (
          <T v="small" tone="muted">
            {intro}
          </T>
        ) : null}
        {error ? (
          <T v="small" tone="danger" accessibilityLiveRegion="polite">
            {error}
          </T>
        ) : null}
        {children}
        <Button title={submitLabel} variant={destructive ? 'danger' : 'primary'} loading={busy} disabled={disabled} onPress={onSubmit} testID="sheet-submit" />
      </View>
    </Sheet>
  );
}

function UsernameSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const me = useStore((s) => s.me);
  const [username, setUsername] = useState(me?.username ?? '');
  const [password, setPassword] = useState('');
  const { busy, error, fields, run } = useSubmit();
  return (
    <FormSheet
      visible={visible}
      onClose={onClose}
      title="Change username"
      intro="Lowercase letters, numbers, periods and underscores. People can find you by this name."
      submitLabel="Change username"
      busy={busy}
      error={error}
      onSubmit={async () => {
        const self = await run(() => api<SelfUser>('PATCH', '/users/@me/username', { username: normalizeUsername(username), password }));
        if (self) {
          applyDispatch('USER_UPDATE', self);
          setPassword('');
          toast('Username changed');
          onClose();
        }
      }}
    >
      <Field label="Username" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={Limits.usernameMax} error={fields.username ?? null} testID="acct-username" />
      <Field label="Current password" value={password} onChangeText={setPassword} secureToggle autoComplete="current-password" error={fields.password ?? null} testID="acct-password" />
    </FormSheet>
  );
}

function EmailSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, fields, run } = useSubmit();
  return (
    <FormSheet
      visible={visible}
      onClose={onClose}
      title="Change email"
      intro="We’ll send a confirmation link to the new address. It’s used to sign in and recover your account, and is never shown to anyone."
      submitLabel="Change email"
      busy={busy}
      error={error}
      onSubmit={async () => {
        const self = await run(() => api<SelfUser>('PATCH', '/users/@me/email', { email: email.trim(), password }));
        if (self) {
          applyDispatch('USER_UPDATE', self);
          setPassword('');
          toast('Email changed — check your inbox to confirm it');
          onClose();
        }
      }}
    >
      <Field label="New email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" error={fields.email ?? null} />
      <Field label="Current password" value={password} onChangeText={setPassword} secureToggle autoComplete="current-password" error={fields.password ?? null} />
    </FormSheet>
  );
}

function PasswordSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const { busy, error, fields, run, setError } = useSubmit();
  return (
    <FormSheet
      visible={visible}
      onClose={onClose}
      title="Change password"
      intro={`At least ${Limits.passwordMin} characters. Your other devices will be signed out.`}
      submitLabel="Change password"
      busy={busy}
      error={error}
      onSubmit={async () => {
        if (next !== again) return setError('The new passwords don’t match.');
        const res = await run(() => api('PATCH', '/users/@me/password', { currentPassword: current, newPassword: next }));
        if (res !== undefined) {
          setCurrent('');
          setNext('');
          setAgain('');
          toast('Password changed. Other devices were signed out.');
          onClose();
        }
      }}
    >
      <Field label="Current password" value={current} onChangeText={setCurrent} secureToggle autoComplete="current-password" error={fields.currentPassword ?? fields.password ?? null} testID="pw-current" />
      <Field label="New password" value={next} onChangeText={setNext} secureToggle autoComplete="new-password" error={fields.newPassword ?? null} testID="pw-new" />
      <Field label="New password again" value={again} onChangeText={setAgain} secureToggle autoComplete="new-password" testID="pw-again" />
    </FormSheet>
  );
}

function TotpSetupSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { c } = useTheme();
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState<string[] | null>(null);
  const { busy, error, fields, run } = useSubmit();
  const close = () => {
    setSetup(null);
    setCode('');
    setBackup(null);
    onClose();
  };
  if (backup) {
    return (
      <Sheet visible={visible} onClose={close} title="Save your backup codes">
        <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
          <T v="small" tone="muted">
            Two-factor is on. If you lose your authenticator, each of these codes works once. Keep them somewhere safe — they won’t be shown again.
          </T>
          <View style={{ padding: space.md, backgroundColor: c.codeBg, borderRadius: 6, flexDirection: 'row', flexWrap: 'wrap', gap: space.md }} testID="backup-codes">
            {backup.map((b) => (
              <T key={b} v="body" style={{ fontFamily: MONO, width: '45%' }} selectable>
                {b}
              </T>
            ))}
          </View>
          <Button title="Copy codes" variant="secondary" icon="Copy" onPress={() => void Clipboard.setStringAsync(backup.join('\n')).then(() => toast('Copied'))} />
          <Button title="Done" onPress={close} />
        </View>
      </Sheet>
    );
  }
  return (
    <FormSheet
      visible={visible}
      onClose={close}
      title="Two-factor authentication"
      intro={setup ? 'Add OMNI to an authenticator app (any app that supports TOTP), then enter the 6-digit code it shows.' : 'Sign-ins will also need a code from an authenticator app on your phone.'}
      submitLabel={setup ? 'Turn on' : 'Begin setup'}
      busy={busy}
      error={error}
      disabled={!!setup && code.replace(/\s/g, '').length < 6}
      onSubmit={async () => {
        if (!setup) {
          const s = await run(() => api<{ secret: string; uri: string }>('POST', '/users/@me/totp/setup'));
          if (s) setSetup(s);
          return;
        }
        const res = await run(() => api<{ backupCodes: string[] }>('POST', '/users/@me/totp/enable', { code: code.replace(/\s/g, '') }));
        if (res) setBackup(res.backupCodes);
      }}
    >
      {setup ? (
        <>
          {Platform.OS !== 'web' ? <Button title="Open authenticator app" variant="secondary" icon="ArrowSquareOut" onPress={() => void Linking.openURL(setup.uri).catch(() => toast('No authenticator app found. Enter the key by hand.', 'error'))} /> : null}
          <View style={{ gap: space.xs }}>
            <T v="smallStrong" tone="muted">
              Setup key
            </T>
            <T v="body" selectable style={{ fontFamily: MONO, letterSpacing: 1 }} testID="totp-secret">
              {setup.secret.replace(/(.{4})/g, '$1 ').trim()}
            </T>
            <Button title="Copy key" size="sm" variant="ghost" icon="Copy" onPress={() => void Clipboard.setStringAsync(setup.secret).then(() => toast('Copied'))} style={{ alignSelf: 'flex-start' }} />
          </View>
          <Field label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" maxLength={7} error={fields.code ?? null} testID="totp-code" />
        </>
      ) : null}
    </FormSheet>
  );
}

function TotpDisableSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const { busy, error, fields, run } = useSubmit();
  return (
    <FormSheet
      visible={visible}
      onClose={onClose}
      title="Turn off two-factor?"
      intro="Your account will only be protected by your password."
      submitLabel="Turn off"
      destructive
      busy={busy}
      error={error}
      onSubmit={async () => {
        const res = await run(() => api('POST', '/users/@me/totp/disable', { password, code: code.trim() }));
        if (res !== undefined) {
          toast('Two-factor is off');
          onClose();
        }
      }}
    >
      <Field label="Password" value={password} onChangeText={setPassword} secureToggle error={fields.password ?? null} />
      <Field label="Code from your app, or a backup code" value={code} onChangeText={setCode} autoCapitalize="none" error={fields.code ?? null} />
    </FormSheet>
  );
}

function DeleteSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const { busy, error, fields, run } = useSubmit();
  return (
    <FormSheet
      visible={visible}
      onClose={onClose}
      title="Delete your account?"
      intro="This can’t be undone. Your profile, friends, notes and server memberships are removed and you’re signed out everywhere. Messages you sent stay in their conversations, shown as “Deleted account”. If you own servers, transfer or delete them first."
      submitLabel="Delete my account"
      destructive
      busy={busy}
      error={error}
      disabled={!password}
      onSubmit={async () => {
        const res = await run(() => api('POST', '/users/@me/delete', { password }));
        if (res !== undefined) await signOut();
      }}
    >
      <Field label="Password" value={password} onChangeText={setPassword} secureToggle error={fields.password ?? null} testID="delete-password" />
    </FormSheet>
  );
}

export default function AccountSettings() {
  const me = useStore((s) => s.me);
  const [sheet, setSheet] = useState<SheetName>(null);
  const [resending, setResending] = useState(false);
  if (!me) return null;
  const close = () => setSheet(null);
  return (
    <Screen scroll>
      <Header title="Account" />
      {!me.emailVerified ? (
        <Banner
          tone="warn"
          text="Your email isn’t confirmed yet. Check your inbox for the link."
          action={
            <Button
              title="Resend"
              size="sm"
              variant="ghost"
              loading={resending}
              onPress={async () => {
                setResending(true);
                try {
                  await api('POST', '/auth/email/resend');
                  toast('Sent. It can take a minute to arrive.');
                } catch (e) {
                  toast((e as Error).message, 'error');
                } finally {
                  setResending(false);
                }
              }}
            />
          }
        />
      ) : null}
      <Section label="Sign-in">
        <Row icon="At" title="Username" value={`@${me.username}`} onPress={() => setSheet('username')} chevron testID="acct-username-row" />
        <Row icon="Envelope" title="Email" subtitle={me.emailVerified ? 'Confirmed' : 'Not confirmed'} value={me.email} onPress={() => setSheet('email')} chevron />
        <Row icon="Key" title="Password" onPress={() => setSheet('password')} chevron last testID="acct-password-row" />
      </Section>
      <Section label="Security" footer="Two-factor asks for a code from an authenticator app when you sign in on a new device.">
        <Row icon="ShieldCheck" title="Two-factor authentication" value={me.totpEnabled ? 'On' : 'Off'} onPress={() => setSheet(me.totpEnabled ? 'totp-off' : 'totp-on')} chevron last testID="acct-totp" />
      </Section>
      <Section>
        <Row icon="SignOut" title="Sign out" onPress={() => void signOut()} />
        <Row icon="Trash" title="Delete account" destructive onPress={() => setSheet('delete')} last />
      </Section>
      <UsernameSheet visible={sheet === 'username'} onClose={close} />
      <EmailSheet visible={sheet === 'email'} onClose={close} />
      <PasswordSheet visible={sheet === 'password'} onClose={close} />
      <TotpSetupSheet visible={sheet === 'totp-on'} onClose={close} />
      <TotpDisableSheet visible={sheet === 'totp-off'} onClose={close} />
      <DeleteSheet visible={sheet === 'delete'} onClose={close} />
    </Screen>
  );
}
