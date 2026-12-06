import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntryContent } from './components/EntryContent';

const render = (content: string, collapsed = false) => renderToStaticMarkup(<EntryContent content={content} collapsed={collapsed} />);

describe('journal Markdown', () => {
  it.each(['测试：修改后的内容', '测试：完成今天的第一条记录', '等待完成的旧草稿', '第一行\r\n\n第二行', '#标签 **未闭合'])('preserves plain text exactly: %s', content => {
    expect(render(content)).toBe('<p class="entry-content">' + content + '</p>');
  });

  it('groups adjacent blocks, formats inline text and keeps paragraph and quote line breaks', () => {
    const html = render('# 一级\n## 二级\n### 三级\n- **第一项**\n* 第二项\n1. 一\n2. 二\n> 引用\n> 两行\n\n正文\n下一行 `**原样**`');
    expect(html).toContain('<h1>一级</h1><h2>二级</h2><h3>三级</h3>');
    expect(html).toContain('<ul><li><strong>第一项</strong></li><li>第二项</li></ul><ol><li>一</li><li>二</li></ol>');
    expect(html).toContain('<blockquote>引用\n两行</blockquote><p>正文\n下一行 <code>**原样**</code></p>');
    expect(render('3. 接续')).toContain('<ol start="3">');
  });

  it('escapes raw HTML in Markdown and retains full content when collapsed', () => {
    const tail = '长'.repeat(520);
    const html = render('**<img src=x>**\n' + tail, true);
    expect(html).toContain('class="entry-content collapsed markdown"');
    expect(html).toContain('<strong>&lt;img src=x&gt;</strong>');
    expect(html).toContain(tail);
    expect(render(tail, true)).toBe('<p class="entry-content collapsed">' + tail + '</p>');
  });
});
