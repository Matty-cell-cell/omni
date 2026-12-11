/**
 * Limits are the same for every account. They exist to keep the service
 * healthy, never to sell a higher tier: there is no higher tier.
 */
export const Limits = {
  usernameMin: 2,
  usernameMax: 32,
  displayNameMax: 40,
  passwordMin: 10,
  passwordMax: 200,
  bioMax: 300,
  pronounsMax: 40,
  customStatusMax: 120,
  noteMax: 500,
  messageMax: 4000,
  attachmentsPerMessage: 10,
  /** Per file. Operators can lower it to fit their storage; it applies to everyone equally. */
  uploadMaxBytes: 100 * 1024 * 1024,
  serverNameMin: 2,
  serverNameMax: 60,
  serverDescriptionMax: 500,
  serverTags: 5,
  serverTagMax: 24,
  channelNameMax: 64,
  channelTopicMax: 1024,
  categoryNameMax: 64,
  roleNameMax: 48,
  rolesPerServer: 250,
  channelsPerServer: 500,
  serversPerUser: 200,
  groupMembersMax: 25,
  reactionsPerMessage: 40,
  mentionsPerMessage: 30,
  threadTitleMax: 120,
  reportDetailsMax: 2000,
  reasonMax: 512,
  minimumAge: 13,
  adultAge: 18,
} as const;

/** Lowercase letters, digits, underscores and periods. No leading/trailing or doubled periods. */
export const USERNAME_RE = /^(?!.*\.\.)(?!\.)(?!.*\.$)[a-z0-9_.]{2,32}$/;

export function normalizeUsername(input: string): string {
  return input.trim().replace(/^@/, '').toLowerCase();
}

export function isValidUsername(input: string): boolean {
  return USERNAME_RE.test(input);
}

/** Channel names: lowercase words joined by hyphens, as typed people expect. */
export function normalizeChannelName(input: string, type: string): string {
  const trimmed = input.trim().replace(/\s+/g, ' ');
  if (type === 'voice') return trimmed.slice(0, Limits.channelNameMax);
  return trimmed
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}\-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, Limits.channelNameMax);
}
