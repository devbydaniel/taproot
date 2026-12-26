import { useHotkey } from '@tanstack/react-hotkeys';
import { useEffect } from 'react';
import { Redirect, Route, Switch, useLocation } from 'wouter';
import { AppSidebar } from '@/components/AppSidebar';
import { CommandPalette } from '@/components/CommandPalette';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { api } from '@/lib/api';
import { installPages, installPinFolders } from '@/lib/offline/sync';
import { RightPaneProvider, useRightPane } from '@/lib/rightPane';
import { startWs } from '@/lib/ws';
import { CalendarView } from '@/pages/CalendarView';
import { ChatsView } from '@/pages/ChatsView';
import { ChatView } from '@/pages/ChatView';
import { JournalView } from '@/pages/JournalView';
import { LoginView } from '@/pages/LoginView';
import { PagesView } from '@/pages/PagesView';
import { PageView } from '@/pages/PageView';
import { TasksView } from '@/pages/TasksView';
import { ZoomView } from '@/pages/ZoomView';
import { useStore } from '@/store';

export function App() {
  const signedOut = useStore((s) => s.auth === 'signedOut');
  if (signedOut) return <LoginView />;
  return (
    <RightPaneProvider>
      <AppWorkspace />
    </RightPaneProvider>
  );
}

function AppWorkspace() {
  const remoteEpoch = useStore((s) => s.remoteEpoch);
  const { target, close } = useRightPane();
  const [location, navigate] = useLocation();

  useEffect(() => {
    startWs();
  }, []);

  useHotkey('Mod+J', () => navigate('/journal'));
  // the sidebar's sections, in its order
  useHotkey('Mod+1', () => navigate('/journal'));
  useHotkey('Mod+2', () => navigate('/pages'));
  useHotkey('Mod+3', () => navigate('/tasks'));
  useHotkey('Mod+4', () => navigate('/calendar'));
  useHotkey('Mod+5', () => navigate('/chats'));

  // keeps the store's page list fresh for the [[ autocomplete and the pages
  // view; location is a dep so auto-created pages show up after navigation
  useEffect(() => {
    void api.listPages().then((list) => installPages(list));
    void api.listPinFolders().then((list) => installPinFolders(list));
  }, [remoteEpoch, location]);

  return (
    <SidebarProvider
      className="h-svh"
      defaultOpen={!document.cookie.includes('sidebar_state=false')}
    >
      <CommandPalette />
      <AppSidebar />
      <SidebarInset className="md:peer-data-[variant=inset]:[box-shadow:var(--shadow-sidebar-inset)]">
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1">
            <Switch>
              <Route path="/journal" component={JournalView} />
              <Route path="/pages" component={PagesView} />
              <Route path="/tasks" component={TasksView} />
              <Route path="/calendar" component={CalendarView} />
              <Route path="/chats" component={ChatsView} />
              <Route path="/chats/:blockId">
                {(params) => (
                  <ChatView key={params.blockId} id={params.blockId} />
                )}
              </Route>
              <Route path="/p/:id">
                {(params) => <PageView key={params.id} id={params.id} />}
              </Route>
              <Route path="/b/:id">
                {(params) => <ZoomView key={params.id} id={params.id} />}
              </Route>
              <Route path="/">
                <Redirect to="/journal" replace />
              </Route>
              <Route>
                <p className="p-10 text-muted-foreground">Not found.</p>
              </Route>
            </Switch>
          </div>
          {target && (
            <aside
              aria-label="Side pane"
              className="hidden min-h-0 min-w-0 w-1/2 shrink-0 border-l md:block"
            >
              {target.kind === 'page' ? (
                <PageView
                  key={`right:page:${target.id}`}
                  id={target.id}
                  surface="right"
                  onClose={close}
                />
              ) : target.kind === 'chat' ? (
                <ChatView
                  key={`right:chat:${target.id}`}
                  id={target.id}
                  surface="right"
                  onClose={close}
                />
              ) : (
                <ZoomView
                  key={`right:block:${target.id}:${target.revealBlockId ?? ''}`}
                  id={target.id}
                  revealBlockId={target.revealBlockId}
                  surface="right"
                  onClose={close}
                />
              )}
            </aside>
          )}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
