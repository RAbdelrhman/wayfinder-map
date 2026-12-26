import { memo, useMemo } from 'react';
import { Text, View } from 'react-native';
import { openExternal, useTheme } from './components';
import { TicketImage } from './TicketImage';
import { TicketTable } from './TicketTable';
import { ticketText } from './ticketText';
import type { Cell } from './ticketText';

/**
 * Render issue Markdown as native text, tables and images. No HTML or remote scripts enter the app. `page` is the issue
 * or comment the text is in, as an API path under the repository, and `url` the same on github.com. Text GitHub does not
 * have yet leaves them out, and images attached to it cannot load.
 */
export const Markdown = memo(function Markdown({
  body,
  repo,
  page = '',
  url: pageUrl = `https://github.com/${repo}`,
  onIssue,
}: {
  body: string;
  repo: string;
  page?: string;
  url?: string;
  onIssue?: (number: number) => void;
}) {
  const t = useTheme();
  const { blocks, images } = useMemo(() => ticketText(body), [body]);
  const source = { page: `/repos/${repo}/${page}`, url: pageUrl };
  const inline = (text: string) =>
    text
      .split(
        /(\[[^[\]]+\]\((?:[^\s)\]]|\](?!\())+\)|https?:\/\/[^\s<>]+|\*\*[^*]+\*\*|`[^`]+`|#\d+)/g,
      )
      .map((part, index) => {
        const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
        const url = link?.[2] ?? (/^https?:\/\//.test(part) ? part : null);
        const number = /^#(\d+)$/.exec(part)?.[1];
        if (number && onIssue)
          return (
            <Text
              key={index}
              accessibilityRole="link"
              style={{ color: t.accentText }}
              onPress={() => onIssue(Number(number))}
            >
              {part}
            </Text>
          );
        if (url) {
          const absolute = url.startsWith('/')
            ? `https://github.com${url}`
            : url;
          const local = new RegExp(
            `^https://github\\.com/${repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/issues/(\\d+)$`,
          ).exec(absolute);
          return (
            <Text
              key={index}
              accessibilityRole="link"
              style={{ color: t.accentText }}
              onPress={() => {
                if (local?.[1] && onIssue) onIssue(Number(local[1]));
                else void openExternal(absolute);
              }}
            >
              {link?.[1] ?? part}
            </Text>
          );
        }
        if (part.startsWith('**'))
          return (
            <Text
              key={index}
              style={{ fontWeight: '600', color: t.textPrimary }}
            >
              {part.slice(2, -2)}
            </Text>
          );
        if (part.startsWith('`'))
          return (
            <Text
              key={index}
              style={{ fontFamily: 'monospace', backgroundColor: t.wash }}
            >
              {part.slice(1, -1)}
            </Text>
          );
        return part;
      });
  const cell = (head: Cell[] | null) =>
    function TableCell(content: Cell, column: number, header: boolean) {
      const name = head?.[column]?.filter((piece) => typeof piece === 'string').join(' ');
      return content.map((piece, index) =>
        typeof piece === 'string' ? (
          <Text
            key={index}
            selectable
            accessibilityRole={header ? 'header' : 'text'}
            // Says which column a value is in. Text with a link keeps its own label, so the link stays reachable.
            {...(!header && name && !/https?:|\]\(|#\d/.test(piece)
              ? { accessibilityLabel: `${name}: ${piece.replace(/\*\*|`/g, '')}` }
              : {})}
            style={{
              color: header || column === 0 ? t.textPrimary : t.textSecondary,
              fontSize: 13,
              lineHeight: 18,
              fontWeight: header ? '600' : column === 0 ? '500' : '400',
            }}
          >
            {inline(piece)}
          </Text>
        ) : (
          <TicketImage
            key={index}
            image={piece}
            total={images.length}
            source={source}
            small
          />
        ),
      );
    };
  return (
    <View>
      {blocks.map((block, index) => {
        if (block.kind === 'gap')
          return <View key={index} style={{ height: 8 }} />;
        if (block.kind === 'image')
          return (
            <TicketImage
              key={`${index} ${block.image.src}`}
              image={block.image}
              total={images.length}
              source={source}
            />
          );
        if (block.kind === 'table')
          return (
            <TicketTable
              key={index}
              head={block.head}
              rows={block.rows}
              cell={cell(block.head)}
            />
          );
        const heading = block.kind === 'heading';
        const code = block.kind === 'code';
        const list = code
          ? null
          : /^\s*[-*]\s+(?:\[([ xX])\]\s*)?(.*)/.exec(block.text);
        return (
          <Text
            key={index}
            selectable
            accessibilityRole={heading ? 'header' : 'text'}
            style={{
              color: heading ? t.textPrimary : t.textSecondary,
              fontSize: heading ? 17 : 14,
              fontWeight: heading ? '600' : '400',
              lineHeight: heading ? 25 : 22,
              marginTop: heading ? 14 : 2,
              fontFamily: code ? 'monospace' : undefined,
              backgroundColor: code ? t.wash : undefined,
            }}
          >
            {code
              ? block.text
              : inline(
                  !heading && list
                    ? `${list[1] !== undefined ? (list[1].toLowerCase() === 'x' ? '☑' : '☐') : '•'} ${list[2] ?? ''}`
                    : block.text,
                )}
          </Text>
        );
      })}
    </View>
  );
});
