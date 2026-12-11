import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Limits, type Id, type Member, type Role } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { Sheet, toast } from '@/ui/overlays';
import { Button, ChoiceRows, Field, Icon, Row, T } from '@/ui/primitives';

/**
 * A short form for a moderation action. The reason is recorded in the audit log and, for
 * warnings, timeouts, removals and bans, shown to the person it affects, so they know why.
 */
export function ReasonSheet({
  visible,
  onClose,
  title,
  body,
  confirmLabel,
  destructive,
  reasonRequired,
  children,
  onSubmit,
  testID,
}: {
  visible: boolean;
  onClose: () => void;
  title: string;
  body?: string;
  confirmLabel: string;
  destructive?: boolean;
  reasonRequired?: boolean;
  children?: ReactNode;
  onSubmit: (reason: string | undefined) => Promise<void>;
  testID?: string;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) setReason('');
  }, [visible]);
  const missing = reasonRequired && !reason.trim();
  return (
    <Sheet visible={visible} onClose={onClose} title={title} testID={testID}>
      {body ? (
        <T v="small" tone="muted" style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
          {body}
        </T>
      ) : null}
      {children}
      <View style={{ paddingHorizontal: space.lg, gap: space.md, paddingTop: space.md }}>
        <Field
          label={reasonRequired ? 'Reason' : 'Reason (optional)'}
          value={reason}
          onChangeText={setReason}
          maxLength={Limits.reasonMax}
          multiline
          hint="Recorded in the audit log and shown to them."
          testID="mod-reason"
        />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
          <Button
            title={confirmLabel}
            variant={destructive ? 'danger' : 'primary'}
            disabled={missing}
            loading={busy}
            style={{ flex: 1 }}
            testID="mod-confirm"
            onPress={async () => {
              setBusy(true);
              try {
                await onSubmit(reason.trim() || undefined);
                onClose();
              } catch (e) {
                toast(errorMessage(e), 'error');
              } finally {
                setBusy(false);
              }
            }}
          />
        </View>
      </View>
    </Sheet>
  );
}

const TIMEOUTS = [
  { value: '60', label: '1 minute' },
  { value: '300', label: '5 minutes' },
  { value: '600', label: '10 minutes' },
  { value: '3600', label: '1 hour' },
  { value: '86400', label: '1 day' },
  { value: '604800', label: '1 week' },
];

export function TimeoutSheet({ serverId, user, visible, onClose, onDone }: { serverId: Id; user: { id: Id; displayName: string }; visible: boolean; onClose: () => void; onDone?: (m: Member) => void }) {
  const [secs, setSecs] = useState('600');
  return (
    <ReasonSheet
      visible={visible}
      onClose={onClose}
      title={`Time out ${user.displayName}`}
      body="They can still read, but can’t send messages, react, or speak in voice until the timeout ends."
      confirmLabel="Time out"
      destructive
      testID="timeout-sheet"
      onSubmit={async (reason) => {
        const m = await api<Member>('POST', `/servers/${serverId}/members/${user.id}/timeout`, { seconds: Number(secs), reason });
        onDone?.(m);
        toast(`${user.displayName} is timed out`);
      }}
    >
      <ChoiceRows value={secs} options={TIMEOUTS} onChange={setSecs} />
    </ReasonSheet>
  );
}

const BAN_DELETE = [
  { value: '0', label: 'Keep their messages' },
  { value: '3600', label: 'Delete the last hour' },
  { value: '86400', label: 'Delete the last 24 hours' },
  { value: '604800', label: 'Delete the last 7 days' },
];

export function BanSheet({ serverId, user, visible, onClose, onDone }: { serverId: Id; user: { id: Id; displayName: string }; visible: boolean; onClose: () => void; onDone?: () => void }) {
  const [del, setDel] = useState('0');
  return (
    <ReasonSheet
      visible={visible}
      onClose={onClose}
      title={`Ban ${user.displayName}`}
      body="They’re removed and can’t rejoin, even with an invite, until someone unbans them."
      confirmLabel="Ban"
      destructive
      testID="ban-sheet"
      onSubmit={async (reason) => {
        await api('PUT', `/servers/${serverId}/bans/${user.id}`, { reason, deleteMessageSeconds: Number(del) });
        onDone?.();
        toast(`${user.displayName} is banned`);
      }}
    >
      <ChoiceRows value={del} options={BAN_DELETE} onChange={setDel} />
    </ReasonSheet>
  );
}

export function NicknameSheet({ serverId, userId, current, visible, onClose, onDone }: { serverId: Id; userId: Id; current: string | null; visible: boolean; onClose: () => void; onDone?: (m: Member) => void }) {
  const [nick, setNick] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const self = useStore((s) => s.me?.id === userId);
  useEffect(() => {
    if (visible) setNick(current ?? '');
  }, [visible, current]);
  const save = async (value: string | null) => {
    setBusy(true);
    try {
      const m = await api<Member>('PATCH', `/servers/${serverId}/members/${userId}`, { nickname: value });
      onDone?.(m);
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title={self ? 'Your nickname in this server' : 'Nickname'}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <Field label="Nickname" value={nick} onChangeText={setNick} maxLength={Limits.displayNameMax} placeholder="Leave empty to use their display name" autoFocus testID="nickname-field" />
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {current ? <Button title="Reset" variant="secondary" onPress={() => void save(null)} style={{ flex: 1 }} /> : null}
          <Button title="Save" loading={busy} onPress={() => void save(nick.trim() || null)} style={{ flex: 1 }} testID="nickname-save" />
        </View>
      </View>
    </Sheet>
  );
}

/** Assign roles. Roles at or above the moderator's own top role are shown but can’t be changed. */
export function RolesSheet({ serverId, member, myRank, visible, onClose, onDone }: { serverId: Id; member: Member; myRank: number; visible: boolean; onClose: () => void; onDone?: (m: Member) => void }) {
  const { c } = useTheme();
  const roles = useStore((s) => s.roles[serverId]);
  const [sel, setSel] = useState<Id[]>(member.roles);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (visible) setSel(member.roles);
  }, [visible, member.roles]);
  const list = [...(roles ?? [])].filter((r) => !r.isDefault).sort((a, b) => b.position - a.position);
  const changed = sel.length !== member.roles.length || sel.some((r) => !member.roles.includes(r));
  return (
    <Sheet visible={visible} onClose={onClose} title="Roles">
      {list.length === 0 ? (
        <T v="small" tone="muted" style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
          This server has no roles yet. Create them in Server settings → Roles.
        </T>
      ) : (
        list.map((r: Role, i) => {
          const locked = r.position >= myRank;
          const on = sel.includes(r.id);
          return (
            <Row
              key={r.id}
              title={r.name}
              subtitle={locked ? 'Above your highest role' : null}
              disabled={locked}
              last={i === list.length - 1}
              leading={<View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: r.color ?? c.textFaint }} />}
              trailing={on ? <Icon name="Check" size={20} color={c.accentInk} weight="bold" /> : <View style={{ width: 20 }} />}
              onPress={locked ? undefined : () => setSel((s) => (on ? s.filter((x) => x !== r.id) : [...s, r.id]))}
            />
          );
        })
      )}
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md }}>
        <Button
          title="Save roles"
          disabled={!changed}
          loading={busy}
          testID="roles-save"
          onPress={async () => {
            setBusy(true);
            try {
              const m = await api<Member>('PATCH', `/servers/${serverId}/members/${member.user.id}`, { roles: sel });
              onDone?.(m);
              onClose();
            } catch (e) {
              toast(errorMessage(e), 'error');
            } finally {
              setBusy(false);
            }
          }}
        />
      </View>
    </Sheet>
  );
}
