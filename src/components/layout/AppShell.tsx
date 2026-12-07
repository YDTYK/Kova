import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Briefcase,
  ChevronRight,
  FileCheck2,
  FileText,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Scale,
  Settings,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useKova } from '../../context/KovaContext';
import { cn, formatShortDate } from '../../lib/utils';
import { KovaLockup } from '../brand/KovaLogo';
import { WalletStatusControl } from '../web3/WalletStatusControl';

interface NavItem {
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  matchPrefix?: string;
}

const MAIN_NAV: NavItem[] = [
  { label: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
  { label: 'Find Professionals', path: '/professionals', icon: Users, matchPrefix: '/professionals' },
  { label: 'Projects', path: '/projects', icon: FolderKanban, matchPrefix: '/projects' },
  { label: 'Proposals', path: '/proposals', icon: FileText, matchPrefix: '/proposals' },
  { label: 'Agreements', path: '/agreements', icon: FileCheck2 },
  { label: 'Transactions', path: '/transactions', icon: Wallet },
  { label: 'Disputes', path: '/disputes', icon: Scale },
];

const ACCOUNT_NAV: NavItem[] = [
  { label: 'Profile', path: '/profile', icon: User },
  { label: 'Notifications', path: '/notifications', icon: Bell },
  { label: 'Settings', path: '/settings', icon: Settings },
];

export function AppShell({
  breadcrumb,
  primaryAction,
  children,
}: {
  breadcrumb: string[];
  primaryAction?: React.ReactNode;
  children: React.ReactNode;
}) {
  const {
    currentPath,
    navigate,
    dataSource,
    actionError,
    clearActionError,
    refreshWorkspace,
    activeRole,
    setActiveRole,
    profile,
    notifications,
    unreadCount,
    markNotificationRead,
    signOutDemo,
  } = useKova();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [profilePopoverOpen, setProfilePopoverOpen] = useState(false);

  const notifPopoverRef = useRef<HTMLDivElement>(null);
  const profilePopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notifPopoverOpen && !profilePopoverOpen && !mobileMenuOpen) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (notifPopoverOpen && notifPopoverRef.current && !notifPopoverRef.current.contains(target)) {
        setNotifPopoverOpen(false);
      }
      if (
        profilePopoverOpen &&
        profilePopoverRef.current &&
        !profilePopoverRef.current.contains(target)
      ) {
        setProfilePopoverOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotifPopoverOpen(false);
        setProfilePopoverOpen(false);
        setMobileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [notifPopoverOpen, profilePopoverOpen, mobileMenuOpen]);

  const isNavActive = (item: NavItem) => {
    if (item.path === '/dashboard') return currentPath === '/dashboard';
    if (item.matchPrefix) return currentPath.startsWith(item.matchPrefix);
    return currentPath === item.path;
  };

  const handleNavClick = (path: string) => {
    setMobileMenuOpen(false);
    setNotifPopoverOpen(false);
    setProfilePopoverOpen(false);
    navigate(path);
  };

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between bg-[#14161A] text-[#F3F2EE]">
      <div>
        <div className="flex h-15 items-center justify-between border-b border-white/10 px-5">
          <button
            type="button"
            onClick={() => handleNavClick('/')}
            className="flex items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5C7BFF] rounded cursor-pointer"
            aria-label="KOVA Home"
          >
            <KovaLockup variant="reversed" height={22} />
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded text-[#F3F2EE]/70 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav aria-label="Workspace navigation" className="px-3 py-5 space-y-6">
          <div>
            <p className="px-3 mb-2 text-[11px] font-medium tracking-wider uppercase text-[#8A8D95]">
              Workspace
            </p>
            <ul className="space-y-0.5">
              {MAIN_NAV.map((item) => {
                const Icon = item.icon;
                const active = isNavActive(item);
                return (
                  <li key={item.path}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.path)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap',
                        active
                          ? 'bg-[#3D5BFF] text-white'
                          : 'text-[#C8CBD3] hover:bg-white/8 hover:text-white'
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <p className="px-3 mb-2 text-[11px] font-medium tracking-wider uppercase text-[#8A8D95]">
              Account
            </p>
            <ul className="space-y-0.5">
              {ACCOUNT_NAV.map((item) => {
                const Icon = item.icon;
                const active = isNavActive(item);
                return (
                  <li key={item.path}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.path)}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'flex w-full items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap',
                        active
                          ? 'bg-[#3D5BFF] text-white'
                          : 'text-[#C8CBD3] hover:bg-white/8 hover:text-white'
                      )}
                    >
                      <span className="flex items-center gap-3">
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.path === '/notifications' && unreadCount > 0 && (
                        <span className="font-mono text-xs tabular-nums text-[#9DB1FF]">
                          {unreadCount}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>
      </div>

      <div className="border-t border-white/10 px-4 py-3.5 space-y-2">
        <p className="px-2 text-[11px] font-medium text-[#8A8D95]">
          {dataSource === 'supabase' ? 'Live Workspace' : 'Preview Workspace'} ·{' '}
          {activeRole === 'client' ? 'Client' : 'Provider'}
        </p>
        <button
          type="button"
          onClick={signOutDemo}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium text-[#C8CBD3] hover:bg-white/8 hover:text-white transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F3F2EE] text-[#14161A] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#14161A]/50"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-60 max-w-[85vw] h-full">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 h-15 bg-[#FBFAF7] border-b border-[#E2E0DA] px-4 sm:px-6 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[#E2E0DA] bg-white text-[#14161A] cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm min-w-0">
              {breadcrumb.map((crumb, idx) => {
                const isLast = idx === breadcrumb.length - 1;
                return (
                  <React.Fragment key={`${crumb}-${idx}`}>
                    {idx > 0 && (
                      <ChevronRight className="hidden sm:inline h-3.5 w-3.5 shrink-0 text-[#8A8D95]" />
                    )}
                    <span
                      className={cn(
                        'truncate',
                        isLast
                          ? 'font-semibold text-[#14161A]'
                          : 'hidden sm:inline text-[#6B6E76]'
                      )}
                    >
                      {crumb}
                    </span>
                  </React.Fragment>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Active Role Switcher */}
            <div
              className="hidden sm:inline-flex items-center rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-0.5"
              role="group"
              aria-label="Active workspace role"
            >
              <button
                type="button"
                onClick={() => setActiveRole('client')}
                aria-pressed={activeRole === 'client'}
                className={cn(
                  'px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap',
                  activeRole === 'client'
                    ? 'bg-[#14161A] text-[#F3F2EE]'
                    : 'text-[#6B6E76] hover:text-[#14161A]'
                )}
              >
                Client
              </button>
              <button
                type="button"
                onClick={() => setActiveRole('provider')}
                aria-pressed={activeRole === 'provider'}
                className={cn(
                  'px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap',
                  activeRole === 'provider'
                    ? 'bg-[#14161A] text-[#F3F2EE]'
                    : 'text-[#6B6E76] hover:text-[#14161A]'
                )}
              >
                Provider
              </button>
            </div>

            <WalletStatusControl />

            {primaryAction && <div className="hidden sm:flex items-center">{primaryAction}</div>}

            {/* Notification Popover */}
            <div ref={notifPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifPopoverOpen((o) => !o);
                  setProfilePopoverOpen(false);
                }}
                aria-label={`Notifications (${unreadCount} unread)`}
                aria-expanded={notifPopoverOpen}
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#E2E0DA] bg-white text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-sm bg-[#3D5BFF] px-1 font-mono text-[10px] font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifPopoverOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] shadow-lg z-40">
                  <div className="flex items-center justify-between border-b border-[#E2E0DA] px-4 py-3">
                    <span className="text-xs font-semibold text-[#14161A]">Notifications</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifPopoverOpen(false);
                        navigate('/notifications');
                      }}
                      className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                    >
                      View all
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#EAE8E2]">
                    {notifications.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-[#6B6E76]">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.slice(0, 4).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            markNotificationRead(item.id);
                            setNotifPopoverOpen(false);
                            navigate(item.targetPath);
                          }}
                          className="w-full text-left px-4 py-3 hover:bg-[#F3F2EE] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={cn(
                                'text-xs font-medium truncate',
                                item.read ? 'text-[#6B6E76]' : 'text-[#14161A]'
                              )}
                            >
                              {item.title}
                            </span>
                            <span className="text-[11px] font-mono text-[#6B6E76] shrink-0">
                              {formatShortDate(item.timestamp)}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#6B6E76] line-clamp-2">
                            {item.description}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Profile Popover */}
            <div ref={profilePopoverRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfilePopoverOpen((o) => !o);
                  setNotifPopoverOpen(false);
                }}
                aria-label="User profile menu"
                aria-expanded={profilePopoverOpen}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-[#E2E0DA] bg-white px-2.5 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer"
              >
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.fullName}
                    className="h-6 w-6 rounded-sm object-cover"
                  />
                ) : (
                  <span className="flex h-6 w-6 items-center justify-center rounded-sm bg-[#14161A] text-[11px] font-semibold text-[#F3F2EE]">
                    {profile.fullName
                      .split(' ')
                      .map((n) => n[0])
                      .join('')
                      .slice(0, 2) || 'K'}
                  </span>
                )}
                <span className="hidden md:inline whitespace-nowrap">{profile.fullName}</span>
              </button>

              {profilePopoverOpen && (
                <div className="absolute right-0 mt-2 w-60 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] shadow-lg z-40 p-2">
                  <div className="px-3 py-2 border-b border-[#E2E0DA]">
                    <p className="text-sm font-semibold text-[#14161A]">{profile.fullName}</p>
                    <p className="text-xs text-[#6B6E76] truncate">{profile.organization}</p>
                  </div>
                  <div className="py-1 sm:hidden border-b border-[#E2E0DA]">
                    <button
                      type="button"
                      onClick={() => setActiveRole(activeRole === 'client' ? 'provider' : 'client')}
                      className="flex w-full items-center gap-2 rounded px-3 py-2 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer"
                    >
                      <Briefcase className="h-3.5 w-3.5" />
                      <span>
                        Switch to {activeRole === 'client' ? 'Provider View' : 'Client View'}
                      </span>
                    </button>
                  </div>
                  <div className="py-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => handleNavClick('/profile')}
                      className="flex w-full items-center gap-2 rounded px-3 py-2 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer"
                    >
                      <User className="h-3.5 w-3.5" />
                      <span>My Profile</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavClick('/settings')}
                      className="flex w-full items-center gap-2 rounded px-3 py-2 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      <span>Settings</span>
                    </button>
                    <button
                      type="button"
                      onClick={signOutDemo}
                      className="flex w-full items-center gap-2 rounded px-3 py-2 text-xs font-medium text-[#991B1B] hover:bg-[#F3F2EE] cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1280px] w-full mx-auto">
          {actionError && (
            <div
              role="alert"
              className="mb-5 flex items-center justify-between gap-3 rounded-md border border-[#991B1B]/30 bg-[#FEE2E2]/70 px-4 py-3 text-xs font-medium text-[#991B1B]"
            >
              <span>{actionError}</span>
              <div className="flex items-center gap-3 shrink-0">
                {dataSource === 'supabase' && (
                  <button
                    type="button"
                    onClick={() => {
                      clearActionError();
                      void refreshWorkspace();
                    }}
                    className="underline hover:no-underline cursor-pointer"
                  >
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  onClick={clearActionError}
                  className="underline hover:no-underline cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          {primaryAction && (
            <div className="sm:hidden mb-4 flex justify-end">{primaryAction}</div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
