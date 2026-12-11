import { describe, expect, it } from 'vitest';
import { extractMentions, parseInline, parseMarkdown, toPlainText } from '../src/markdown';

describe('inline markdown', () => {
  it('parses emphasis variants', () => {
    expect(parseInline('**b** *i* _i_ __u__ ~~s~~ ||sp||')).toEqual([
      { type: 'strong', children: [{ type: 'text', text: 'b' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'i' }] },
      { type: 'text', text: ' ' },
      { type: 'em', children: [{ type: 'text', text: 'i' }] },
      { type: 'text', text: ' ' },
      { type: 'underline', children: [{ type: 'text', text: 'u' }] },
      { type: 'text', text: ' ' },
      { type: 'strike', children: [{ type: 'text', text: 's' }] },
      { type: 'text', text: ' ' },
      { type: 'spoiler', children: [{ type: 'text', text: 'sp' }] },
    ]);
  });

  it('does not treat snake_case words as italics', () => {
    expect(parseInline('some_var_name here')).toEqual([{ type: 'text', text: 'some_var_name here' }]);
  });

  it('keeps code literal', () => {
    expect(parseInline('`**not bold** <@1>`')).toEqual([{ type: 'code', text: '**not bold** <@1>' }]);
  });

  it('parses mentions and broadcasts', () => {
    expect(parseInline('hi <@123> in <#456> for <@&789> @everyone')).toEqual([
      { type: 'text', text: 'hi ' },
      { type: 'mention', kind: 'user', id: '123' },
      { type: 'text', text: ' in ' },
      { type: 'mention', kind: 'channel', id: '456' },
      { type: 'text', text: ' for ' },
      { type: 'mention', kind: 'role', id: '789' },
      { type: 'text', text: ' ' },
      { type: 'broadcast', kind: 'everyone' },
    ]);
  });

  it('ignores @everyone inside an email-like word', () => {
    expect(parseInline('me@everyone.com')).toEqual([{ type: 'text', text: 'me@everyone.com' }]);
  });

  it('autolinks and trims trailing punctuation', () => {
    const nodes = parseInline('see https://example.com/a_b. ok');
    expect(nodes[1]).toMatchObject({ type: 'link', url: 'https://example.com/a_b', embed: true });
    expect(nodes[2]).toEqual({ type: 'text', text: '. ok' });
  });

  it('keeps balanced parentheses in links', () => {
    const nodes = parseInline('(https://en.wikipedia.org/wiki/Foo_(bar))');
    expect(nodes[1]).toMatchObject({ type: 'link', url: 'https://en.wikipedia.org/wiki/Foo_(bar)' });
    expect(nodes[2]).toEqual({ type: 'text', text: ')' });
  });

  it('parses masked links without embeds and rejects unsafe schemes', () => {
    expect(parseInline('[docs](https://omni.chat/docs)')[0]).toMatchObject({ type: 'link', masked: true, embed: false, url: 'https://omni.chat/docs' });
    expect(parseInline('[x](javascript:alert(1))')[0]).toMatchObject({ type: 'text' });
  });

  it('suppresses embeds for <angle> links', () => {
    expect(parseInline('<https://example.com>')[0]).toMatchObject({ type: 'link', embed: false });
  });

  it('handles escapes', () => {
    expect(parseInline('\\*not italic\\*')).toEqual([{ type: 'text', text: '*not italic*' }]);
  });

  it('survives pathological nesting', () => {
    const deep = '**'.repeat(200) + 'x' + '**'.repeat(200);
    expect(() => parseInline(deep)).not.toThrow();
    const stars = '*'.repeat(5000);
    expect(() => parseInline(stars)).not.toThrow();
  });
});

describe('block markdown', () => {
  it('parses code blocks with language', () => {
    expect(parseMarkdown('before\n```ts\nconst a = 1;\n```\nafter')).toEqual([
      { type: 'paragraph', children: [{ type: 'text', text: 'before' }] },
      { type: 'codeBlock', lang: 'ts', text: 'const a = 1;' },
      { type: 'paragraph', children: [{ type: 'text', text: 'after' }] },
    ]);
  });

  it('parses quotes, headings and lists', () => {
    const blocks = parseMarkdown('# Title\n> quoted\n> more\n- one\n- two\n1. first');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'blockquote', 'list', 'list']);
  });

  it('keeps line breaks inside paragraphs', () => {
    expect(parseMarkdown('a\nb')).toEqual([
      { type: 'paragraph', children: [{ type: 'text', text: 'a' }, { type: 'br' }, { type: 'text', text: 'b' }] },
    ]);
  });

  it('treats an unclosed fence as text', () => {
    expect(parseMarkdown('```\nnope')[0]!.type).toBe('paragraph');
  });
});

describe('extraction', () => {
  it('extracts mentions outside of code only', () => {
    const m = extractMentions('<@1> `<@2>` <@&3> @here\n```\n<@4>\n```\nhttps://a.example/x <https://b.example>');
    expect(m.users).toEqual(['1']);
    expect(m.roles).toEqual(['3']);
    expect(m.here).toBe(true);
    expect(m.everyone).toBe(false);
    expect(m.embedUrls).toEqual(['https://a.example/x']);
  });

  it('renders plain text with resolved names and hidden spoilers', () => {
    expect(toPlainText('**hey** <@1> ||secret||', { user: () => 'mara' })).toBe('hey @mara ▒▒▒▒');
  });
});
