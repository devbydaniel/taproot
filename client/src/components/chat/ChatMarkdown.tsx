import { dailyDisplayLabel } from '@taproot/shared';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useLocation } from 'wouter';
import { api } from '@/lib/api';
import {
  chatUrlTransform,
  pageLinkTitle,
  remarkWikilinks,
} from '@/lib/chatMarkdown';
import { useRightPane } from '@/lib/rightPane';
import { shouldOpenInRightPane } from '@/lib/rightPaneGesture';

/** [[Page]] from an assistant message: opens the page like a block's link */
function PageLink({ title }: { title: string }) {
  const [, navigate] = useLocation();
  const { open } = useRightPane();
  const daily = dailyDisplayLabel(title);
  return (
    <a
      href={`/p/${encodeURIComponent(title)}`}
      title={daily ? title : undefined}
      onClick={(event) => {
        const openOnRight = shouldOpenInRightPane(event);
        event.preventDefault();
        void api.pageByTitle(title).then((page) => {
          if (openOnRight) open({ kind: 'page', id: page.id });
          else navigate(`/p/${page.id}`);
        });
      }}
      className="cursor-pointer text-link hover:underline"
    >
      {daily ?? title}
    </a>
  );
}

// element styles for rendered markdown, from the design tokens
const components: Components = {
  a: ({ href, children }) => {
    const title = pageLinkTitle(href);
    if (title !== null) return <PageLink title={title} />;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="break-words text-link hover:underline"
      >
        {children}
      </a>
    );
  },
  // images in chats are out of scope: show where it points, load nothing
  img: ({ src, alt }) => (
    <a
      href={typeof src === 'string' ? src : undefined}
      target="_blank"
      rel="noopener noreferrer"
      className="text-link hover:underline"
    >
      {alt || 'image'}
    </a>
  ),
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-5 first:mt-0 last:mb-0">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-5 first:mt-0 last:mb-0">
      {children}
    </ol>
  ),
  h1: ({ children }) => (
    <h3 className="mt-4 mb-2 text-base font-semibold first:mt-0">{children}</h3>
  ),
  h2: ({ children }) => (
    <h4 className="mt-4 mb-2 font-semibold first:mt-0">{children}</h4>
  ),
  h3: ({ children }) => (
    <h5 className="mt-3 mb-1 font-semibold first:mt-0">{children}</h5>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-border pl-3 text-muted-foreground">
      {children}
    </blockquote>
  ),
  code: ({ children, className }) => (
    <code
      className={
        className ??
        'rounded-sm bg-muted px-1 py-0.5 font-mono text-[0.85em] [pre_&]:bg-transparent [pre_&]:p-0'
      }
    >
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 font-mono text-xs leading-5 first:mt-0 last:mb-0">
      {children}
    </pre>
  ),
  hr: () => <hr className="my-3 border-border" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        {children}
      </table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-border px-2 py-1 font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-border px-2 py-1 align-top">{children}</td>
  ),
};

/**
 * An assistant message rendered as GitHub-flavored markdown. Raw HTML in
 * the text is never rendered (react-markdown builds React elements and has
 * no HTML pass-through without rehype-raw). Lazy-loaded with the parser.
 */
export default function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 text-sm leading-6 break-words">
      <Markdown
        remarkPlugins={[remarkGfm, remarkWikilinks]}
        urlTransform={chatUrlTransform}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
