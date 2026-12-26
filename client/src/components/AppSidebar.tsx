import {
  BookOpen,
  CalendarDays,
  FileText,
  ListTodo,
  LogOut,
  MessagesSquare,
  Moon,
  RefreshCw,
  Sprout,
  Sun,
  WifiOff,
} from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { ActiveChatsSection } from '@/components/ActiveChatsSection';
import { PinnedSection } from '@/components/PinnedSection';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';
import { logout } from '@/lib/auth';
import { toggleTheme, useTheme } from '@/lib/theme';
import { useStore } from '@/store';

const NAV_ITEMS = [
  { href: '/journal', label: 'Journal', icon: BookOpen },
  { href: '/pages', label: 'Pages', icon: FileText },
  { href: '/tasks', label: 'Tasks', icon: ListTodo },
  { href: '/calendar', label: 'Calendar', icon: CalendarDays },
  { href: '/chats', label: 'Chats', icon: MessagesSquare },
] as const;

/** offline / pending-sync indicator; renders nothing when all is well */
function SyncStatus() {
  const connectivity = useStore((s) => s.connectivity);
  const pendingCount = useStore((s) => s.pendingCount);
  if (connectivity === 'offline') {
    return (
      <div className="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
        <WifiOff className="size-4" />
        {pendingCount > 0 ? `Offline · ${pendingCount} pending` : 'Offline'}
      </div>
    );
  }
  if (pendingCount > 0) {
    return (
      <div className="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground">
        <RefreshCw className="size-4 animate-spin" />
        Syncing…
      </div>
    );
  }
  return null;
}

async function confirmLogout() {
  const { pendingCount } = useStore.getState();
  if (
    pendingCount > 0 &&
    !window.confirm(
      'Some edits haven’t synced yet. They stay on this device and are sent after the next login. Log out anyway?',
    )
  )
    return;
  try {
    await logout();
  } catch {
    window.alert('Logging out failed. You are still logged in.');
  }
}

export function AppSidebar() {
  const [location] = useLocation();
  const theme = useTheme();
  const signedIn = useStore((s) => s.auth === 'signedIn');
  const { setOpenMobile } = useSidebar();

  // the mobile drawer closes on any navigation
  useEffect(() => {
    setOpenMobile(false);
  }, [location, setOpenMobile]);

  return (
    <Sidebar variant="inset" collapsible="offcanvas">
      <SidebarHeader>
        <div className="flex items-center gap-2 p-2">
          <Sprout className="size-5" />
          <span className="text-lg font-semibold tracking-tight">Taproot</span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => (
              <SidebarMenuItem key={href}>
                <SidebarMenuButton
                  asChild
                  // a chat's own route (/chats/:blockId) is still Chats
                  isActive={
                    location === href || location.startsWith(`${href}/`)
                  }
                >
                  <Link href={href}>
                    <Icon />
                    <span>{label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
        <ActiveChatsSection location={location} />
        <PinnedSection location={location} />
      </SidebarContent>
      <SidebarFooter>
        <SyncStatus />
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={toggleTheme}>
              {theme === 'dark' ? <Sun /> : <Moon />}
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {signedIn && (
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => void confirmLogout()}>
                <LogOut />
                <span>Log out</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          )}
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
