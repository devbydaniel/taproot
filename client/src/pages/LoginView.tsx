import { Sprout } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDocumentVisible } from '@/hooks/use-document-visible';
import { checkAuth, login } from '@/lib/auth';
import { useStore } from '@/store';

/** Stands in for the whole app while the server wants a login. */
export function LoginView() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pendingCount = useStore((s) => s.pendingCount);
  const visible = useDocumentVisible();

  // another tab may have logged in meanwhile
  useEffect(() => {
    if (visible) void checkAuth();
  }, [visible]);

  const submit = async () => {
    setBusy(true);
    setError(await login(password));
    setBusy(false);
  };

  return (
    <main className="flex min-h-svh items-center justify-center p-6">
      <form
        className="flex w-full max-w-xs flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Sprout className="size-5" />
          Taproot
        </h1>
        <Input
          type="password"
          name="password"
          autoComplete="current-password"
          aria-label="Password"
          placeholder="Password"
          autoFocus
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          aria-invalid={error !== null}
          aria-describedby={error ? 'login-error' : undefined}
        />
        {error && (
          <p id="login-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy}>
          Log in
        </Button>
        {pendingCount > 0 && (
          <p className="text-sm text-muted-foreground">
            Unsynced edits are kept on this device and sent after you log in.
          </p>
        )}
      </form>
    </main>
  );
}
