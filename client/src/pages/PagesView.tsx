import { isDailyTitle } from '@taproot/shared';
import { ChevronLeft, ChevronRight, FileText, Search } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'wouter';
import { PageShell } from '@/components/layout/PageShell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useStore } from '@/store';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

const PAGE_SIZE = 50;

/**
 * Every non-daily page, paginated; the search field filters by title. The
 * query lives in the URL (`q`) next to the page number, so back and reload
 * keep it.
 */
export function PagesView() {
  const pages = useStore((s) => s.pages);
  const nonDaily = pages.filter((page) => !isDailyTitle(page.title));
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const needle = query.trim().toLowerCase();
  const matching =
    needle === ''
      ? nonDaily
      : nonDaily.filter((page) => page.title.toLowerCase().includes(needle));

  const pageCount = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  // the list shrinks under deletes and the URL is user-editable: clamp
  // instead of rendering an empty page
  const requested = Number.parseInt(searchParams.get('page') ?? '', 10);
  const current = Number.isNaN(requested)
    ? 1
    : Math.min(Math.max(requested, 1), pageCount);
  const start = (current - 1) * PAGE_SIZE;
  const visible = matching.slice(start, start + PAGE_SIZE);

  // a new query starts again on the first page; leaving a later page
  // remounts the shell (see its key), so the new field takes the focus over
  const refocus = useRef(false);
  useEffect(() => {
    refocus.current = false;
  });
  const search = (next: string) => {
    refocus.current = current > 1;
    setSearchParams(next === '' ? {} : { q: next }, { replace: true });
  };

  return (
    // keyed by page so the scroll viewport remounts at the top on page change
    <PageShell key={current} crumbs={[{ label: 'Pages' }]}>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          aria-label="Search pages"
          placeholder="Search pages…"
          value={query}
          autoFocus={refocus.current}
          onChange={(event) => search(event.target.value)}
          className="pl-9"
        />
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {pageCount > 1 && `${start + 1}–${start + visible.length} of `}
        {matching.length} {matching.length === 1 ? 'page' : 'pages'}
        {needle !== '' && ` matching “${query.trim()}”`}
      </p>
      {nonDaily.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No pages yet — create one from the sidebar or link it with
          [[brackets]].
        </p>
      ) : matching.length === 0 ? null : (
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
          <PageStep target={current - 1} pageCount={pageCount} query={query}>
            <ChevronLeft />
            Previous
          </PageStep>
          <span className="text-sm text-muted-foreground">
            Page {current} of {pageCount}
          </span>
          <PageStep target={current + 1} pageCount={pageCount} query={query}>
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
  query,
  children,
}: {
  target: number;
  pageCount: number;
  query: string;
  children: React.ReactNode;
}) {
  const params = new URLSearchParams();
  if (query !== '') params.set('q', query);
  if (target > 1) params.set('page', String(target));
  const href = params.size === 0 ? '/pages' : `/pages?${params}`;
  if (target < 1 || target > pageCount) {
    return (
      <Button variant="outline" size="sm" disabled>
        {children}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="sm" asChild>
      <Link href={href}>{children}</Link>
    </Button>
  );
}
