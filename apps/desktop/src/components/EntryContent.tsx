import type { ReactNode } from 'react';

const blockMarker = /^(#{1,3}|[-*>]|\d{1,9}\.)[ \t]+/;
const inlineMarker = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
type BlockTag = 'h1' | 'h2' | 'h3' | 'ul' | 'ol' | 'blockquote' | 'p';
const tags: Partial<Record<string, BlockTag>> = {
  '#': 'h1', '##': 'h2', '###': 'h3', '-': 'ul', '*': 'ul', '>': 'blockquote'
};

function inline(text: string) {
  const nodes: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(inlineMarker)) {
    const at = match.index!;
    nodes.push(text.slice(end, at), match[1] !== undefined
      ? <code key={at}>{match[1]}</code>
      : <strong key={at}>{match[2]}</strong>);
    end = at + match[0].length;
  }
  return end ? [...nodes, text.slice(end)] : text;
}

function lineParts(line: string): { tag: BlockTag; text: string; start?: number } {
  const match = blockMarker.exec(line);
  if (!match) return { tag: 'p' as const, text: line };
  const mark = match[1];
  const tag = tags[mark] ?? 'ol';
  return { tag, text: line.slice(match[0].length), start: tag === 'ol' ? parseInt(mark, 10) : undefined };
}

export function EntryContent({ content, collapsed }: { content: string; collapsed: boolean }) {
  const className = collapsed ? 'entry-content collapsed' : 'entry-content';
  const lines = content.split(/\r?\n/);
  if (!lines.some(line => blockMarker.test(line)) && content.search(inlineMarker) === -1) {
    return <p className={className}>{content}</p>;
  }

  const blocks: ReactNode[] = [];
  for (let index = 0; index < lines.length;) {
    const key = index;
    if (!lines[index].trim()) { index++; continue; }
    const { tag: Tag, text, start } = lineParts(lines[index++]);
    if (Tag === 'h1' || Tag === 'h2' || Tag === 'h3') {
      blocks.push(<Tag key={key}>{inline(text)}</Tag>);
      continue;
    }
    const group = [text];
    while (index < lines.length && lines[index].trim()) {
      const next = lineParts(lines[index]);
      if (next.tag !== Tag) break;
      group.push(next.text);
      index++;
    }
    if (Tag === 'ol' || Tag === 'ul') {
      blocks.push(<Tag key={key} start={Tag === 'ol' && start !== 1 ? start : undefined}>{group.map((item, i) => <li key={i}>{inline(item)}</li>)}</Tag>);
    } else {
      blocks.push(<Tag key={key}>{inline(group.join('\n'))}</Tag>);
    }
  }
  return <div className={className + ' markdown'}>{blocks}</div>;
}
