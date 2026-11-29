import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Spinner shown wherever a chat appears while the assistant runs for it. */
export function ChatWorkingIndicator({ className }: { className?: string }) {
  return (
    <LoaderCircle
      role="status"
      aria-label="Assistant is working"
      className={cn('size-3.5 shrink-0 animate-spin text-primary', className)}
    />
  );
}
