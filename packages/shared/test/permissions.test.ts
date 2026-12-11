import { describe, expect, it } from 'vitest';
import { ALL_PERMISSIONS, DEFAULT_EVERYONE_PERMISSIONS, Permission, computeChannelPermissions, has } from '../src/permissions';

const server = 'S';
const everyone = { id: server, permissions: DEFAULT_EVERYONE_PERMISSIONS.toString(), position: 0 };
const mod = { id: 'R1', permissions: (Permission.MANAGE_MESSAGES | Permission.KICK_MEMBERS).toString(), position: 2 };
const admin = { id: 'R2', permissions: Permission.ADMINISTRATOR.toString(), position: 3 };

describe('computeChannelPermissions', () => {
  it('gives the owner everything regardless of overwrites', () => {
    const p = computeChannelPermissions({
      userId: 'owner', ownerId: 'owner', everyoneRole: everyone, memberRoles: [],
      overwrites: [{ id: server, type: 'role', allow: '0', deny: ALL_PERMISSIONS.toString() }],
    });
    expect(p).toBe(ALL_PERMISSIONS);
  });

  it('gives administrators everything', () => {
    const p = computeChannelPermissions({
      userId: 'u', ownerId: 'o', everyoneRole: everyone, memberRoles: [admin],
      overwrites: [{ id: server, type: 'role', allow: '0', deny: Permission.VIEW_CHANNEL.toString() }],
    });
    expect(p).toBe(ALL_PERMISSIONS);
  });

  it('applies everyone, role and member overwrites in order', () => {
    const base = { userId: 'u', ownerId: 'o', everyoneRole: everyone, memberRoles: [mod] };
    // Private channel: hidden from everyone, visible to mods.
    const overwrites = [
      { id: server, type: 'role' as const, allow: '0', deny: Permission.VIEW_CHANNEL.toString() },
      { id: 'R1', type: 'role' as const, allow: Permission.VIEW_CHANNEL.toString(), deny: '0' },
    ];
    expect(has(computeChannelPermissions({ ...base, overwrites }), Permission.VIEW_CHANNEL)).toBe(true);
    expect(computeChannelPermissions({ ...base, memberRoles: [], overwrites })).toBe(0n);
    // A member overwrite beats role allows.
    const denied = computeChannelPermissions({
      ...base,
      overwrites: [...overwrites, { id: 'u', type: 'member', allow: '0', deny: Permission.SEND_MESSAGES.toString() }],
    });
    expect(has(denied, Permission.VIEW_CHANNEL)).toBe(true);
    expect(has(denied, Permission.SEND_MESSAGES)).toBe(false);
  });

  it('reduces a timed-out member to read-only', () => {
    const p = computeChannelPermissions({
      userId: 'u', ownerId: 'o', everyoneRole: everyone, memberRoles: [mod], overwrites: [],
      timeoutUntil: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(has(p, Permission.VIEW_CHANNEL)).toBe(true);
    expect(has(p, Permission.READ_HISTORY)).toBe(true);
    expect(has(p, Permission.SEND_MESSAGES)).toBe(false);
    expect(has(p, Permission.ADD_REACTIONS)).toBe(false);
    expect(has(p, Permission.MANAGE_MESSAGES)).toBe(false);
  });

  it('ignores expired timeouts', () => {
    const p = computeChannelPermissions({
      userId: 'u', ownerId: 'o', everyoneRole: everyone, memberRoles: [], overwrites: [],
      timeoutUntil: new Date(Date.now() - 1000).toISOString(),
    });
    expect(has(p, Permission.SEND_MESSAGES)).toBe(true);
  });
});
