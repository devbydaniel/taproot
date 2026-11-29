import { isDailyTitle } from '@taproot/shared';
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import { Link, useSearchParams } from 'wouter';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { useStore } from '@/store';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const PAGE_SIZE = 50;

export function PagesView() {
  const pages = useStore((s) => s.pages);
  const nonDaily = pages.filter((page) => !isDailyTitle(page.title));
  const [searchParams] = useSearchParams();

  const pageCount = Math.max(1, Math.ceil(nonDaily.length / PAGE_SIZE));
  // the list shrinks under deletes and the URL is user-editable: clamp
  // instead of rendering an empty page
  const requested = Number.parseInt(searchParams.get('page') ?? '', 10);
  const current = Number.isNaN(requested)
    ? 1
    : Math.min(Math.max(requested, 1), pageCount);
  const start = (current - 1) * PAGE_SIZE;
  const visible = nonDaily.slice(start, start + PAGE_SIZE);

  return (
    // keyed by page so the scroll viewport remounts at the top on page change
    <PageShell key={current} crumbs={[{ label: 'Pages' }]}>
      <p className="mb-4 text-sm text-muted-foreground">
        {pageCount > 1 && `${start + 1}–${start + visible.length} of `}
        {nonDaily.length} {nonDaily.length === 1 ? 'page' : 'pages'}
      </p>
      {nonDaily.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No pages yet — create one from the sidebar or link it with
          [[brackets]].
        </p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {visible.map((page) => (
            <li key={page.id}>
              <Link
                href={`/p/${page.id}`}
                className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/50"
              >
                <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {page.title}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {dateFormat.format(page.createdAt)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {pageCount > 1 && (
        <nav
          aria-label="Pagination"
          className="mt-4 flex items-center justify-between"
        >
          <PageStep target={current - 1} pageCount={pageCount}>
            <ChevronLeft />
            Previous
          </PageStep>
          <span className="text-sm text-muted-foreground">
            Page {current} of {pageCount}
          </span>
          <PageStep target={current + 1} pageCount={pageCount}>
            Next
            <ChevronRight />
          </PageStep>
        </nav>
      )}
    </PageShell>
  );
}

/** a link to `target`, or a disabled button when it is out of range */
function PageStep({
  target,
  pageCount,
  children,
}: {
  target: number;
  pageCount: number;
  children: React.ReactNode;
}) {
  if (target < 1 || target > pageCount) {
    return (
      <Button variant="outline" size="sm" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" asChild>
      <Link href={target === 1 ? '/pages' : `/pages?page=${target}`}>
        {children}
      </Link>
    </Button>
  );
}
