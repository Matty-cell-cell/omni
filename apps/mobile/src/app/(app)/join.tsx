import { router } from 'expo-router';
import { useState } from 'react';
import { space } from '@/theme/tokens';
import { Button, Field, T } from '@/ui/primitives';
import { FormColumn, Header, Screen } from '@/ui/Screen';

/** Accepts a full invite link or just the code. */
function parseInvite(input: string): string | null {
  const s = input.trim();
  const m = /(?:invite\/)?([A-Za-z0-9_-]{4,32})\/?$/.exec(s);
  return m ? m[1]! : null;
}

export default function JoinScreen() {
  const [value, setValue] = useState('');
  const code = parseInvite(value);
  return (
    <Screen scroll>
      <Header title="Join with an invite" />
      <FormColumn style={{ paddingTop: space.lg }}>
        <T v="small" tone="muted">
          Paste an invite link someone sent you, or type the code at the end of it.
        </T>
        <Field label="Invite link or code" value={value} onChangeText={setValue} autoCapitalize="none" autoCorrect={false} placeholder="e.g. hT7kq2Pz" autoFocus testID="join-code" onSubmitEditing={() => code && router.push(`/invite/${code}`)} />
        <Button title="Continue" disabled={!code} onPress={() => code && router.push(`/invite/${code}`)} testID="join-continue" />
        <T v="small" tone="muted">
          Looking for somewhere new? Public communities are listed in Discover.
        </T>
        <Button title="Browse Discover" variant="ghost" onPress={() => router.navigate('/discover')} />
      </FormColumn>
    </Screen>
  );
}
