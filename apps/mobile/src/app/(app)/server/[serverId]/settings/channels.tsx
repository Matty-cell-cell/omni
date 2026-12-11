import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Limits, type Category, type Channel } from '@omni/shared';
import { api, errorMessage } from '@/lib/api';
import { useServerChannelSections, type ChannelSection } from '@/lib/derived';
import { applyDispatch } from '@/lib/store';
import { useTheme } from '@/theme/ThemeProvider';
import { space } from '@/theme/tokens';
import { ActionList, Sheet, confirm, toast } from '@/ui/overlays';
import { Button, Field, Icon, IconButton, T, Touchable } from '@/ui/primitives';
import { Header, Screen } from '@/ui/Screen';
import { CHANNEL_ICON } from '@/features/channel/meta';

/** Sends the whole visible layout, so positions are always consistent. */
async function saveLayout(serverId: string, sections: ChannelSection[]) {
  const channels = sections.flatMap((s) => s.channels.map((ch, i) => ({ id: ch.id, position: i, categoryId: s.category?.id ?? null })));
  const categories = sections.filter((s) => s.category).map((s, i) => ({ id: s.category!.id, position: i }));
  applyDispatch('CHANNELS_REORDER', { serverId, channels, categories });
  await api('PUT', `/servers/${serverId}/layout`, { channels, categories });
}

function CategorySheet({ serverId, cat, onClose }: { serverId: string; cat: Category | 'new' | null; onClose: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastCat, setLastCat] = useState<typeof cat>(null);
  if (cat !== lastCat) {
    setLastCat(cat);
    setName(cat && cat !== 'new' ? cat.name : '');
  }
  return (
    <Sheet visible={cat !== null} onClose={onClose} title={cat === 'new' ? 'New category' : 'Rename category'}>
      <View style={{ paddingHorizontal: space.lg, gap: space.md }}>
        <Field label="Name" value={name} onChangeText={setName} maxLength={Limits.categoryNameMax} autoFocus testID="category-name" />
        <Button
          title={cat === 'new' ? 'Create' : 'Save'}
          disabled={!name.trim()}
          loading={busy}
          testID="category-save"
          onPress={async () => {
            setBusy(true);
            try {
              const res = cat === 'new' ? await api<Category>('POST', `/servers/${serverId}/categories`, { name: name.trim() }) : await api<Category>('PATCH', `/categories/${(cat as Category).id}`, { name: name.trim() });
              applyDispatch(cat === 'new' ? 'CATEGORY_CREATE' : 'CATEGORY_UPDATE', res);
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

export default function ChannelLayout() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const { c } = useTheme();
  const sections = useServerChannelSections(serverId);
  const [busy, setBusy] = useState(false);
  const [catSheet, setCatSheet] = useState<Category | 'new' | null>(null);
  const [moving, setMoving] = useState<Channel | null>(null);

  const commit = async (next: ChannelSection[]) => {
    setBusy(true);
    try {
      await saveLayout(serverId, next);
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const clone = () => sections.map((s) => ({ category: s.category, channels: [...s.channels] }));
  const moveChannel = (si: number, ci: number, dir: -1 | 1) => {
    const next = clone();
    const list = next[si]!.channels;
    const j = ci + dir;
    if (j < 0 || j >= list.length) return;
    [list[ci], list[j]] = [list[j]!, list[ci]!];
    void commit(next);
  };
  const moveCategory = (si: number, dir: -1 | 1) => {
    const next = clone();
    const j = si + dir;
    if (j < 1 || j >= next.length) return; // index 0 is the uncategorised group
    [next[si], next[j]] = [next[j]!, next[si]!];
    void commit(next);
  };
  const toCategory = (ch: Channel, categoryId: string | null) => {
    const next = clone().map((s) => ({ ...s, channels: s.channels.filter((x) => x.id !== ch.id) }));
    const target = next.find((s) => (s.category?.id ?? null) === categoryId);
    target?.channels.push({ ...ch, categoryId });
    void commit(next);
  };

  return (
    <Screen scroll>
      <Header title="Channels" right={<Button title="Category" size="sm" icon="Plus" variant="secondary" onPress={() => setCatSheet('new')} testID="category-new" />} />
      <T v="small" tone="muted" style={{ padding: space.lg }}>
        Use the arrows to change the order. Tap a channel to move it to another category.
      </T>
      {sections.map((s, si) => (
        <View key={s.category?.id ?? 'none'} style={{ marginTop: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: space.lg, paddingRight: space.sm, minHeight: 40 }}>
            <T v="label" style={{ flex: 1 }}>
              {(s.category?.name ?? 'No category').toUpperCase()}
            </T>
            {s.category ? (
              <>
                <IconButton name="ArrowUp" size={18} label={`Move ${s.category.name} up`} disabled={busy || si <= 1} onPress={() => moveCategory(si, -1)} />
                <IconButton name="ArrowDown" size={18} label={`Move ${s.category.name} down`} disabled={busy || si === sections.length - 1} onPress={() => moveCategory(si, 1)} />
                <IconButton name="PencilSimple" size={18} label={`Rename ${s.category.name}`} onPress={() => setCatSheet(s.category)} />
                <IconButton
                  name="Trash"
                  size={18}
                  color={c.danger}
                  label={`Delete ${s.category.name}`}
                  onPress={async () => {
                    if (!(await confirm({ title: `Delete ${s.category!.name}?`, body: 'Its channels move to “No category”. No channels are deleted.', confirmLabel: 'Delete category', destructive: true }))) return;
                    try {
                      await api('DELETE', `/categories/${s.category!.id}`);
                    } catch (e) {
                      toast(errorMessage(e), 'error');
                    }
                  }}
                />
              </>
            ) : null}
          </View>
          <View style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.border, backgroundColor: c.surface }}>
            {s.channels.length === 0 ? (
              <T v="small" tone="faint" style={{ padding: space.lg }}>
                No channels
              </T>
            ) : (
              s.channels.map((ch, ci) => (
                <View key={ch.id} style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: ci === s.channels.length - 1 ? 0 : 1, borderColor: c.border }}>
                  <Touchable onPress={() => setMoving(ch)} accessibilityRole="button" accessibilityLabel={`${ch.name}. Move to another category`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, minHeight: 50 }}>
                    <Icon name={CHANNEL_ICON[ch.type]} size={20} color={c.textMuted} />
                    <T v="body" numberOfLines={1} style={{ flex: 1 }}>
                      {ch.name}
                    </T>
                  </Touchable>
                  <IconButton name="ArrowUp" size={18} label={`Move ${ch.name} up`} disabled={busy || ci === 0} onPress={() => moveChannel(si, ci, -1)} />
                  <IconButton name="ArrowDown" size={18} label={`Move ${ch.name} down`} disabled={busy || ci === s.channels.length - 1} onPress={() => moveChannel(si, ci, 1)} />
                  <IconButton name="Gear" size={18} label={`Edit ${ch.name}`} onPress={() => router.push(`/channel/${ch.id}/settings`)} />
                </View>
              ))
            )}
          </View>
        </View>
      ))}
      <CategorySheet serverId={serverId} cat={catSheet} onClose={() => setCatSheet(null)} />
      <Sheet visible={!!moving} onClose={() => setMoving(null)} title={moving ? `Move ${moving.name} to` : undefined}>
        <ActionList
          onDone={() => setMoving(null)}
          actions={sections
            .filter((s) => (s.category?.id ?? null) !== (moving?.categoryId ?? null))
            .map((s) => ({ label: s.category?.name ?? 'No category', icon: 'ListBullets' as const, onPress: () => moving && toCategory(moving, s.category?.id ?? null) }))}
        />
      </Sheet>
    </Screen>
  );
}
