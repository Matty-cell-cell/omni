import { Image } from 'expo-image';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Platform, ScrollView, TextInput, View, type TextInputInstance, type TextInputKeyPressEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Limits, Permission, has, type Channel, type Id, type Member, type Message, type PublicUser } from '@omni/shared';
import { ApiError, api, errorMessage, get } from '@/lib/api';
import { useComposerAccess } from '@/lib/derived';
import { fileSize } from '@/lib/format';
import { useChannelPerms } from '@/lib/permissions';
import { rememberPublicUsers, useStore } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { fonts, radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/Avatar';
import { ActionList, Sheet, toast } from '@/ui/overlays';
import { Icon, IconButton, T, Touchable, haptic } from '@/ui/primitives';
import { pickFiles, pickMedia, takePhoto } from '../common/pickers';
import { EMOJI_ALIASES } from './emojiAliases';
import { EMOJI_GROUPS } from './emojiData';
import { sendMessage, useTypingNotifier, type OutgoingFile } from './data';

export interface ComposerHandle {
  reply(m: Message): void;
  edit(m: Message): void;
  focus(): void;
}

type Suggestion = { key: string; label: string; detail?: string; insert: string; user?: PublicUser; icon?: 'Hash' | 'At' };

/** Turns `<@id>` back into `@username` for editing. */
function toEditable(content: string, users: Record<Id, PublicUser>, channels: Record<Id, Channel>): string {
  return content
    .replace(/<@(\d{1,20})>/g, (all, id: string) => (users[id] ? `@${users[id]!.username}` : all))
    .replace(/<#(\d{1,20})>/g, (all, id: string) => (channels[id] ? `#${channels[id]!.name}` : all));
}

/** Turns `@username` and `#channel` the person typed into mentions the server understands. */
function toWire(text: string, serverId: Id | null, users: Record<Id, PublicUser>, channels: Record<Id, Channel>, known: Map<string, Id>): string {
  const byName = new Map<string, Id>(known);
  for (const u of Object.values(users)) if (!byName.has(u.username)) byName.set(u.username, u.id);
  const chByName = new Map<string, Id>();
  if (serverId) for (const ch of Object.values(channels)) if (ch.serverId === serverId && ch.type !== 'thread') chByName.set(ch.name, ch.id);
  // Leave code spans and blocks alone.
  return text
    .split(/(```[\s\S]*?```|`[^`\n]+`)/g)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part
            .replace(/(^|[\s(])@([a-z0-9_.]{2,32})\b/g, (all, pre: string, name: string) => (name === 'everyone' || name === 'here' ? all : byName.has(name) ? `${pre}<@${byName.get(name)}>` : all))
            .replace(/(^|[\s(])#([\p{L}\p{N}-]{1,64})/gu, (all, pre: string, name: string) => (chByName.has(name) ? `${pre}<#${chByName.get(name)}>` : all)),
    )
    .join('');
}

export const Composer = forwardRef<ComposerHandle, { channelId: Id; placeholder: string; onSent?: () => void }>(function Composer({ channelId, placeholder, onSent }, ref) {
  const { c, t } = useTheme();
  const insets = useSafeAreaInsets();
  const ch = useStore((s) => s.channels[channelId]);
  const users = useStore((s) => s.users);
  const channels = useStore((s) => s.channels);
  const me = useStore((s) => s.me);
  const access = useComposerAccess(channelId);
  const perms = useChannelPerms(channelId);
  const notifyTyping = useTypingNotifier(channelId);
  const input = useRef<TextInputInstance>(null);
  const [text, setText] = useState('');
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [replyPing, setReplyPing] = useState(true);
  const [editing, setEditing] = useState<Message | null>(null);
  const [files, setFiles] = useState<OutgoingFile[]>([]);
  const [attachOpen, setAttachOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const known = useRef(new Map<string, Id>());
  const draftKey = `draft:${channelId}`;

  useImperativeHandle(ref, () => ({
    reply(m) {
      setEditing(null);
      setReplyTo(m);
      setReplyPing(m.author.id !== me?.id);
      input.current?.focus();
    },
    edit(m) {
      setReplyTo(null);
      setFiles([]);
      setEditing(m);
      setText(toEditable(m.content, useStore.getState().users, useStore.getState().channels));
      input.current?.focus();
    },
    focus() {
      input.current?.focus();
    },
  }));

  // Drafts survive leaving the conversation (in memory for this session).
  useEffect(() => {
    const saved = drafts.get(draftKey);
    if (saved) setText(saved);
    return () => undefined;
  }, [draftKey]);
  useEffect(() => {
    if (!editing) drafts.set(draftKey, text);
  }, [text, editing, draftKey]);

  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [cooldownUntil]);
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  // ---- autocomplete ----
  const token = useMemo(() => {
    const before = text.slice(0, selection.start);
    const m = /(^|\s)([@#:])([\p{L}\p{N}_.\-]{0,32})$/u.exec(before);
    if (!m) return null;
    return { trigger: m[2] as '@' | '#' | ':', query: m[3]!.toLowerCase(), start: before.length - m[3]!.length - 1 };
  }, [text, selection.start]);

  useEffect(() => {
    let cancelled = false;
    if (!token || !ch) {
      setSuggestions([]);
      return;
    }
    const { trigger, query } = token;
    if (trigger === ':') {
      if (query.length < 2) return setSuggestions([]);
      const byAlias = Object.entries(EMOJI_ALIASES)
        .filter(([code]) => code.startsWith(query))
        .map(([code, e]) => ({ key: `alias-${code}`, label: `${e}  :${code}:`, insert: e }));
      const seen = new Set(byAlias.map((s) => s.insert));
      const byName = EMOJI_GROUPS.flatMap((g) => g.emoji)
        .filter(([e, n]) => !seen.has(e) && n.includes(query.replace(/_/g, ' ')))
        .map(([e, n]) => ({ key: e, label: `${e}  ${n}`, insert: e }));
      return setSuggestions([...byAlias, ...byName].slice(0, 8));
    }
    if (trigger === '#') {
      if (!ch.serverId) return setSuggestions([]);
      const list = Object.values(useStore.getState().channels)
        .filter((x) => x.serverId === ch.serverId && x.type !== 'thread' && x.name.toLowerCase().includes(query))
        .slice(0, 8)
        .map((x) => ({ key: x.id, label: x.name, insert: `#${x.name}`, icon: 'Hash' as const }));
      return setSuggestions(list);
    }
    const extras: Suggestion[] = [];
    if (ch.serverId && has(perms, Permission.MENTION_EVERYONE)) {
      for (const b of ['everyone', 'here']) if (b.startsWith(query)) extras.push({ key: b, label: `@${b}`, detail: b === 'everyone' ? 'Everyone in this channel' : 'Everyone online here', insert: `@${b}`, icon: 'At' });
    }
    const fromUsers = (list: PublicUser[]) =>
      list
        .filter((u) => u.id !== me?.id && (u.username.includes(query) || u.displayName.toLowerCase().includes(query)))
        .slice(0, 8)
        .map((u) => ({ key: u.id, label: u.displayName, detail: `@${u.username}`, insert: `@${u.username}`, user: u }));
    if (!ch.serverId) {
      setSuggestions([...fromUsers(ch.recipients ?? []), ...extras]);
      return;
    }
    const timer = setTimeout(() => {
      void get<Member[]>(`/servers/${ch.serverId}/members`, { q: query || undefined, limit: 8 })
        .then((members) => {
          if (cancelled) return;
          rememberPublicUsers(members.map((m) => m.user));
          setSuggestions([...fromUsers(members.map((m) => m.user)), ...extras]);
        })
        .catch(() => !cancelled && setSuggestions(extras));
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [token?.trigger, token?.query, ch?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const applySuggestion = (s: Suggestion) => {
    if (!token) return;
    if (s.user) known.current.set(s.user.username, s.user.id);
    const next = `${text.slice(0, token.start)}${s.insert} ${text.slice(selection.start)}`;
    setText(next);
    const pos = token.start + s.insert.length + 1;
    setSelection({ start: pos, end: pos });
    setSuggestions([]);
    // Tapping a suggestion takes focus on the web; give it back so typing carries on.
    input.current?.focus();
  };

  // ---- sending ----
  const reset = () => {
    setText('');
    setFiles([]);
    setReplyTo(null);
    setEditing(null);
    drafts.delete(draftKey);
  };

  const submit = async () => {
    const st = useStore.getState();
    const content = toWire(text.trim(), ch?.serverId ?? null, st.users, st.channels, known.current);
    if (editing) {
      if (!content) return;
      setBusy(true);
      try {
        await api('PATCH', `/channels/${channelId}/messages/${editing.id}`, { content });
        reset();
      } catch (e) {
        toast(errorMessage(e), 'error');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!content && !files.length) return;
    if (content.length > Limits.messageMax) {
      toast(`Messages can be up to ${Limits.messageMax} characters.`, 'error');
      return;
    }
    const outgoing = files;
    const reply = replyTo;
    reset();
    haptic('light');
    onSent?.();
    try {
      await sendMessage(channelId, content, reply?.id ?? null, outgoing, { replyMention: replyPing });
      if (ch?.slowmode && !has(perms, Permission.MANAGE_MESSAGES)) setCooldownUntil(Date.now() + ch.slowmode * 1000);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429 && e.retryAfter) setCooldownUntil(Date.now() + e.retryAfter * 1000);
    }
  };

  const onKeyPress = (e: TextInputKeyPressEvent) => {
    // On the web, Enter sends and Shift+Enter adds a line, as people expect from a keyboard.
    if (Platform.OS !== 'web') return;
    const ne = e.nativeEvent as { key: string; shiftKey?: boolean };
    if (ne.key === 'Enter' && !ne.shiftKey) {
      e.preventDefault();
      if (suggestions.length && token) applySuggestion(suggestions[0]!);
      else void submit();
    }
    if (ne.key === 'Escape' && (editing || replyTo)) reset();
  };

  const addFiles = (list: OutgoingFile[]) => {
    const tooBig = list.find((f) => (f.size ?? 0) > Limits.uploadMaxBytes);
    if (tooBig) toast(`${tooBig.name} is larger than ${fileSize(Limits.uploadMaxBytes)}.`, 'error');
    setFiles((prev) => [...prev, ...list.filter((f) => (f.size ?? 0) <= Limits.uploadMaxBytes)].slice(0, Limits.attachmentsPerMessage));
  };

  if (!ch) return null;
  if (!access.canSend && !editing) {
    return (
      <View style={{ paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: Math.max(insets.bottom, space.md), borderTopWidth: 1, borderColor: c.border, flexDirection: 'row', gap: space.sm, alignItems: 'center' }} testID="composer-locked">
        <Icon name="LockSimple" size={18} color={c.textMuted} />
        <T v="small" tone="muted" style={{ flex: 1 }}>
          {access.reason ?? 'You can’t send messages here.'}
        </T>
      </View>
    );
  }

  const canSend = (text.trim().length > 0 || files.length > 0) && !busy && cooldown === 0;
  const over = text.length > Limits.messageMax - 300;

  return (
    <View style={{ borderTopWidth: 1, borderColor: c.border, backgroundColor: c.bg, paddingBottom: Math.max(insets.bottom, space.sm) }}>
      {suggestions.length ? (
        <View style={{ maxHeight: 240, borderBottomWidth: 1, borderColor: c.border }}>
          <ScrollView keyboardShouldPersistTaps="always">
            {suggestions.map((s) => (
              <Touchable key={s.key} onPress={() => applySuggestion(s)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 44 }} testID={`suggest-${s.insert}`}>
                {s.user ? <Avatar user={s.user} size={26} /> : s.icon ? <Icon name={s.icon} size={20} color={c.textMuted} /> : null}
                <T v="body" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {s.label}
                </T>
                {s.detail ? (
                  <T v="small" tone="muted" numberOfLines={1}>
                    {s.detail}
                  </T>
                ) : null}
              </Touchable>
            ))}
          </ScrollView>
        </View>
      ) : null}
      {replyTo || editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingLeft: space.lg, paddingRight: space.xs, paddingTop: space.xs }}>
          <Icon name={editing ? 'PencilSimple' : 'ArrowBendUpLeft'} size={16} color={c.textMuted} />
          <T v="small" tone="muted" numberOfLines={1} style={{ flex: 1 }}>
            {editing ? 'Editing your message' : `Replying to ${replyTo!.author.displayName}`}
          </T>
          {replyTo && replyTo.author.id !== me?.id ? (
            <Touchable onPress={() => setReplyPing((v) => !v)} accessibilityRole="switch" accessibilityState={{ checked: replyPing }} accessibilityLabel="Mention them in the reply" style={{ paddingHorizontal: space.sm, paddingVertical: space.xs }}>
              <T v="caption" style={{ color: replyPing ? c.accentInk : c.textFaint }}>
                {replyPing ? '@ On' : '@ Off'}
              </T>
            </Touchable>
          ) : null}
          <IconButton name="X" size={18} label={editing ? 'Cancel editing' : 'Cancel reply'} onPress={reset} color={c.textMuted} />
        </View>
      ) : null}
      {files.length ? (
        <ScrollView horizontal contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm }} showsHorizontalScrollIndicator={false}>
          {files.map((f, i) => (
            <View key={`${f.uri}-${i}`} style={{ width: 84, gap: 2 }}>
              <Touchable
                onPress={() => setFiles((prev) => prev.map((x, j) => (j === i ? { ...x, spoiler: !x.spoiler } : x)))}
                accessibilityRole="button"
                accessibilityLabel={`${f.name}. ${f.spoiler ? 'Hidden as a spoiler' : 'Tap to hide as a spoiler'}`}
                style={{ width: 84, height: 84, borderRadius: radius.md, borderWidth: 1, borderColor: c.border, backgroundColor: c.surface2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}
              >
                {f.mimeType.startsWith('image/') ? <Image source={{ uri: f.uri }} style={{ width: 84, height: 84, opacity: f.spoiler ? 0.25 : 1 }} contentFit="cover" /> : <Icon name={f.mimeType.startsWith('video/') ? 'Play' : 'File'} size={26} color={c.textMuted} />}
                {f.spoiler ? (
                  <View style={{ position: 'absolute' }}>
                    <Icon name="EyeSlash" size={22} color={c.text} />
                  </View>
                ) : null}
              </Touchable>
              <T v="caption" tone="muted" numberOfLines={1}>
                {f.name}
              </T>
              <View style={{ position: 'absolute', top: -6, right: -6 }}>
                <Touchable onPress={() => setFiles((prev) => prev.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={`Remove ${f.name}`} style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: c.text, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="X" size={14} color={c.bg} weight="bold" />
                </Touchable>
              </View>
            </View>
          ))}
        </ScrollView>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.xs, paddingHorizontal: space.xs, paddingTop: space.sm }}>
        {!editing && access.canAttach ? <IconButton name="Plus" label="Attach a file" onPress={() => setAttachOpen(true)} color={c.textMuted} testID="composer-attach" /> : <View style={{ width: space.sm }} />}
        <View style={{ flex: 1, backgroundColor: c.surface2, borderRadius: radius.lg, borderWidth: 1, borderColor: c.border, paddingHorizontal: space.md, minHeight: 44, justifyContent: 'center' }}>
          <TextInput
            ref={input}
            value={text}
            onChangeText={(v) => {
              setText(v);
              if (v.length > 0 && !editing) notifyTyping();
            }}
            selection={Platform.OS === 'web' ? undefined : selection}
            onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
            placeholder={cooldown ? `Slow mode: wait ${cooldown}s` : placeholder}
            placeholderTextColor={c.textFaint}
            multiline
            maxLength={Limits.messageMax + 100}
            onKeyPress={onKeyPress}
            accessibilityLabel={placeholder}
            testID="composer-input"
            style={[t('body'), { color: c.text, paddingTop: Platform.OS === 'ios' ? 11 : 9, paddingBottom: Platform.OS === 'ios' ? 11 : 9, maxHeight: 160, fontFamily: fonts.regular, ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null) }]}
          />
        </View>
        <IconButton name={editing ? 'Check' : 'PaperPlaneRight'} label={editing ? 'Save edit' : 'Send'} onPress={() => void submit()} disabled={!canSend} color={canSend ? c.accentInk : c.textFaint} weight={canSend ? 'fill' : 'regular'} testID="composer-send" />
      </View>
      {over ? (
        <T v="caption" tone={text.length > Limits.messageMax ? 'danger' : 'muted'} style={{ textAlign: 'right', paddingHorizontal: space.lg }}>
          {Limits.messageMax - text.length}
        </T>
      ) : null}
      <Sheet visible={attachOpen} onClose={() => setAttachOpen(false)} title="Attach">
        <ActionList
          onDone={() => setAttachOpen(false)}
          actions={[
            { label: 'Photo or video', icon: 'Image', onPress: () => void pickMedia({ multiple: true }).then(addFiles), testID: 'attach-media' },
            ...(Platform.OS !== 'web' ? [{ label: 'Take a photo or video', icon: 'Camera' as const, onPress: () => void takePhoto().then(addFiles) }] : []),
            { label: 'File', icon: 'File', onPress: () => void pickFiles().then(addFiles), testID: 'attach-file' },
          ]}
        />
      </Sheet>
    </View>
  );
});

const drafts = new Map<string, string>();
