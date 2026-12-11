/**
 * OMNI message markdown.
 *
 * A deliberately small dialect: what people actually type in chat.
 *   **bold**  *italic* / _italic_  __underline__  ~~strike~~  ||spoiler||
 *   `code`  ```block```  > quote  # heading  - list  [label](https://link)
 *   <@userId> <#channelId> <@&roleId> @everyone @here
 *
 * The parser produces a tree with no HTML, so rendering it can never inject
 * markup. Block structure is parsed first, then inline formatting per line.
 */

export type MdInline =
  | { type: 'text'; text: string }
  | { type: 'strong' | 'em' | 'underline' | 'strike' | 'spoiler'; children: MdInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; url: string; children: MdInline[]; masked: boolean; embed: boolean }
  | { type: 'mention'; kind: 'user' | 'channel' | 'role'; id: string }
  | { type: 'broadcast'; kind: 'everyone' | 'here' }
  | { type: 'br' };

export type MdBlock =
  | { type: 'paragraph'; children: MdInline[] }
  | { type: 'codeBlock'; lang: string | null; text: string }
  | { type: 'blockquote'; children: MdBlock[] }
  | { type: 'heading'; level: 1 | 2 | 3; children: MdInline[] }
  | { type: 'list'; ordered: boolean; start: number; items: MdInline[][] };

const MAX_DEPTH = 8;

type Rule = {
  re: RegExp;
  /** Return null to reject the match and let later rules try. */
  build: (m: RegExpExecArray, depth: number, prev: string) => MdInline | null;
};

function trimUrl(raw: string): string {
  // Drop trailing sentence punctuation, but keep a closing parenthesis that
  // balances one inside the URL (e.g. Wikipedia links).
  let url = raw;
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (last === ')') {
      const opens = url.split('(').length - 1;
      const closes = url.split(')').length - 1;
      if (closes > opens) {
        url = url.slice(0, -1);
        continue;
      }
      break;
    }
    if ('.,:;!?"\'>]'.includes(last)) {
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return url;
}

// No URL parser here: React Native's URL implementation is incomplete.
const SAFE_URL_RE = /^https?:\/\/[a-z0-9\-._~%]+(?::\d{1,5})?(?:[/?#][^\s]*)?$/i;

function isSafeUrl(url: string): boolean {
  return SAFE_URL_RE.test(url) && !/[\u0000-\u001f]/.test(url);
}

const inlineRules: Rule[] = [
  {
    re: /^\\([^\sA-Za-z0-9])/,
    build: (m) => ({ type: 'text', text: m[1]! }),
  },
  {
    re: /^(`+)([\s\S]*?[^`])\1(?!`)/,
    build: (m) => ({ type: 'code', text: m[2]!.replace(/^ (.*) $/s, '$1') }),
  },
  {
    re: /^<@!?(\d{1,20})>/,
    build: (m) => ({ type: 'mention', kind: 'user', id: m[1]! }),
  },
  {
    re: /^<@&(\d{1,20})>/,
    build: (m) => ({ type: 'mention', kind: 'role', id: m[1]! }),
  },
  {
    re: /^<#(\d{1,20})>/,
    build: (m) => ({ type: 'mention', kind: 'channel', id: m[1]! }),
  },
  {
    re: /^@(everyone|here)(?![\w-])/,
    build: (m, _d, prev) => (/[\w]$/.test(prev) ? null : { type: 'broadcast', kind: m[1] as 'everyone' | 'here' }),
  },
  {
    re: /^\[([^\[\]\n]{1,200})\]\(<?(https?:\/\/[^\s<>]+?)>?\)/,
    build: (m, depth) => {
      const url = m[2]!;
      if (!isSafeUrl(url)) return null;
      return { type: 'link', url, masked: true, embed: false, children: parseInline(m[1]!, depth + 1) };
    },
  },
  {
    re: /^<(https?:\/\/[^\s<>]+)>/,
    build: (m) => (isSafeUrl(m[1]!) ? { type: 'link', url: m[1]!, masked: false, embed: false, children: [{ type: 'text', text: m[1]! }] } : null),
  },
  {
    re: /^https?:\/\/[^\s<]+/,
    build: (m) => {
      const url = trimUrl(m[0]);
      if (!isSafeUrl(url) || url.length < 10) return null;
      // Signal to the parser how much we actually consumed.
      (m as unknown as { consumed: number }).consumed = url.length;
      return { type: 'link', url, masked: false, embed: true, children: [{ type: 'text', text: url }] };
    },
  },
  {
    re: /^\|\|([\s\S]+?)\|\|/,
    build: (m, depth) => ({ type: 'spoiler', children: parseInline(m[1]!, depth + 1) }),
  },
  {
    re: /^\*\*([\s\S]+?)\*\*(?!\*)/,
    build: (m, depth) => ({ type: 'strong', children: parseInline(m[1]!, depth + 1) }),
  },
  {
    re: /^__([\s\S]+?)__(?!_)/,
    build: (m, depth) => ({ type: 'underline', children: parseInline(m[1]!, depth + 1) }),
  },
  {
    re: /^\*(?=\S)([\s\S]*?\S)\*(?!\*)/,
    build: (m, depth) => ({ type: 'em', children: parseInline(m[1]!, depth + 1) }),
  },
  {
    re: /^_(?=\S)([\s\S]*?\S)_(?![_\w])/,
    build: (m, depth, prev) => (/\w$/.test(prev) ? null : { type: 'em', children: parseInline(m[1]!, depth + 1) }),
  },
  {
    re: /^~~([\s\S]+?)~~/,
    build: (m, depth) => ({ type: 'strike', children: parseInline(m[1]!, depth + 1) }),
  },
];

const TEXT_RE = /^[\s\S]+?(?=[\\`<*_~|\[@]|https?:\/\/|$)/;

function pushText(out: MdInline[], text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.type === 'text') last.text += text;
  else out.push({ type: 'text', text });
}

export function parseInline(source: string, depth = 0): MdInline[] {
  const out: MdInline[] = [];
  if (depth > MAX_DEPTH) {
    pushText(out, source);
    return out;
  }
  let rest = source;
  let consumedSoFar = '';
  outer: while (rest.length > 0) {
    for (const rule of inlineRules) {
      const m = rule.re.exec(rest);
      if (!m) continue;
      const node = rule.build(m, depth, consumedSoFar);
      if (!node) continue;
      const consumed = (m as unknown as { consumed?: number }).consumed ?? m[0].length;
      if (node.type === 'text') pushText(out, node.text);
      else out.push(node);
      consumedSoFar += rest.slice(0, consumed);
      rest = rest.slice(consumed);
      continue outer;
    }
    const t = TEXT_RE.exec(rest);
    const take = t && t[0].length > 0 ? t[0].length : 1;
    pushText(out, rest.slice(0, take));
    consumedSoFar += rest.slice(0, take);
    rest = rest.slice(take);
  }
  return out;
}

const FENCE_RE = /^```([\w+#.-]{1,20})?\s*$/;
const HEADING_RE = /^(#{1,3}) (.+)$/;
const BULLET_RE = /^\s{0,3}[-*] (.*)$/;
const ORDERED_RE = /^\s{0,3}(\d{1,3})[.)] (.*)$/;
const QUOTE_RE = /^> ?(.*)$/;

export function parseMarkdown(source: string): MdBlock[] {
  return parseBlocks(source.replace(/\r\n?/g, '\n').split('\n'), 0);
}

function parseBlocks(lines: string[], depth: number): MdBlock[] {
  const blocks: MdBlock[] = [];
  let paragraph: MdInline[] | null = null;

  const flush = () => {
    if (paragraph && paragraph.length) {
      while (paragraph.length && paragraph[paragraph.length - 1]!.type === 'br') paragraph.pop();
      if (paragraph.length) blocks.push({ type: 'paragraph', children: paragraph });
    }
    paragraph = null;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    // Fenced code block: ``` or ```lang on its own line.
    if (line.startsWith('```')) {
      const sameLine = /^```([\s\S]*?)```\s*$/.exec(line);
      if (sameLine && line.length > 6) {
        flush();
        blocks.push({ type: 'codeBlock', lang: null, text: sameLine[1]! });
        i++;
        continue;
      }
      const fence = FENCE_RE.exec(line);
      const firstContent = fence ? null : line.slice(3);
      let j = i + 1;
      const body: string[] = firstContent ? [firstContent] : [];
      let closed = false;
      while (j < lines.length) {
        const l = lines[j]!;
        if (l.trimEnd().endsWith('```')) {
          const before = l.trimEnd().slice(0, -3);
          if (before.length) body.push(before);
          closed = true;
          break;
        }
        body.push(l);
        j++;
      }
      if (closed) {
        flush();
        blocks.push({ type: 'codeBlock', lang: fence?.[1] ?? null, text: body.join('\n') });
        i = j + 1;
        continue;
      }
      // Unclosed fence: treat as text.
    }

    if (depth < 2) {
      const q = QUOTE_RE.exec(line);
      if (q && line.startsWith('>')) {
        flush();
        const quoted: string[] = [];
        while (i < lines.length) {
          const qm = QUOTE_RE.exec(lines[i]!);
          if (!qm || !lines[i]!.startsWith('>')) break;
          quoted.push(qm[1]!);
          i++;
        }
        blocks.push({ type: 'blockquote', children: parseBlocks(quoted, depth + 1) });
        continue;
      }
    }

    const h = HEADING_RE.exec(line);
    if (h) {
      flush();
      blocks.push({ type: 'heading', level: h[1]!.length as 1 | 2 | 3, children: parseInline(h[2]!) });
      i++;
      continue;
    }

    const bullet = BULLET_RE.exec(line);
    const ordered = bullet ? null : ORDERED_RE.exec(line);
    if (bullet || ordered) {
      flush();
      const isOrdered = !!ordered;
      const items: MdInline[][] = [];
      const start = ordered ? Number(ordered[1]) : 1;
      while (i < lines.length) {
        const b = isOrdered ? ORDERED_RE.exec(lines[i]!) : BULLET_RE.exec(lines[i]!);
        if (!b) break;
        items.push(parseInline(isOrdered ? b[2]! : b[1]!));
        i++;
      }
      blocks.push({ type: 'list', ordered: isOrdered, start, items });
      continue;
    }

    if (!paragraph) paragraph = [];
    else paragraph.push({ type: 'br' });
    paragraph.push(...parseInline(line));
    i++;
  }
  flush();
  return blocks;
}

function walkInline(nodes: MdInline[], visit: (n: MdInline) => void) {
  for (const n of nodes) {
    visit(n);
    if ('children' in n) walkInline(n.children, visit);
  }
}

export function walkMarkdown(blocks: MdBlock[], visit: (n: MdInline) => void) {
  for (const b of blocks) {
    switch (b.type) {
      case 'paragraph':
      case 'heading':
        walkInline(b.children, visit);
        break;
      case 'blockquote':
        walkMarkdown(b.children, visit);
        break;
      case 'list':
        for (const item of b.items) walkInline(item, visit);
        break;
      case 'codeBlock':
        break;
    }
  }
}

export interface ExtractedMentions {
  users: string[];
  roles: string[];
  channels: string[];
  everyone: boolean;
  here: boolean;
  /** Links that should get a preview card (not masked, not in <angle brackets>). */
  embedUrls: string[];
}

/** Mentions inside code are ignored, exactly as they render. */
export function extractMentions(content: string): ExtractedMentions {
  const users = new Set<string>();
  const roles = new Set<string>();
  const channels = new Set<string>();
  const embedUrls: string[] = [];
  let everyone = false;
  let here = false;
  walkMarkdown(parseMarkdown(content), (n) => {
    if (n.type === 'mention') {
      if (n.kind === 'user') users.add(n.id);
      else if (n.kind === 'role') roles.add(n.id);
      else channels.add(n.id);
    } else if (n.type === 'broadcast') {
      if (n.kind === 'everyone') everyone = true;
      else here = true;
    } else if (n.type === 'link' && n.embed && !embedUrls.includes(n.url)) {
      embedUrls.push(n.url);
    }
  });
  return { users: [...users], roles: [...roles], channels: [...channels], everyone, here, embedUrls };
}

export interface MentionResolver {
  user?: (id: string) => string | undefined;
  channel?: (id: string) => string | undefined;
  role?: (id: string) => string | undefined;
}

function inlineToPlain(nodes: MdInline[], r: MentionResolver, hideSpoilers: boolean): string {
  let s = '';
  for (const n of nodes) {
    switch (n.type) {
      case 'text':
        s += n.text;
        break;
      case 'code':
        s += n.text;
        break;
      case 'br':
        s += '\n';
        break;
      case 'mention':
        if (n.kind === 'user') s += '@' + (r.user?.(n.id) ?? 'unknown');
        else if (n.kind === 'role') s += '@' + (r.role?.(n.id) ?? 'deleted role');
        else s += '#' + (r.channel?.(n.id) ?? 'deleted channel');
        break;
      case 'broadcast':
        s += '@' + n.kind;
        break;
      case 'spoiler':
        s += hideSpoilers ? '▒▒▒▒' : inlineToPlain(n.children, r, hideSpoilers);
        break;
      case 'link':
        s += n.masked ? inlineToPlain(n.children, r, hideSpoilers) : n.url;
        break;
      default:
        s += inlineToPlain(n.children, r, hideSpoilers);
    }
  }
  return s;
}

/** Markdown-free text for notification previews, search snippets and accessibility labels. */
export function toPlainText(content: string, resolver: MentionResolver = {}, opts: { hideSpoilers?: boolean } = {}): string {
  const hide = opts.hideSpoilers ?? true;
  const parts: string[] = [];
  const visitBlocks = (blocks: MdBlock[]) => {
    for (const b of blocks) {
      switch (b.type) {
        case 'paragraph':
        case 'heading':
          parts.push(inlineToPlain(b.children, resolver, hide));
          break;
        case 'codeBlock':
          parts.push(b.text);
          break;
        case 'blockquote':
          visitBlocks(b.children);
          break;
        case 'list':
          for (const it of b.items) parts.push(inlineToPlain(it, resolver, hide));
          break;
      }
    }
  };
  visitBlocks(parseMarkdown(content));
  return parts.join('\n');
}

export function truncate(text: string, max: number): string {
  const single = text.replace(/\s+/g, ' ').trim();
  if (single.length <= max) return single;
  return single.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}
