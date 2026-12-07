import React, { useState } from 'react';
import { Bell, Check } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { useKova } from '../context/KovaContext';
import { cn, formatDate } from '../lib/utils';

export function NotificationsPage() {
  const { notifications, unreadCount, markNotificationRead, markAllNotificationsRead, navigate } =
    useKova();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');

  const items =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  return (
    <AppShell
      breadcrumb={['Account', 'Notifications']}
      primaryAction={
        unreadCount > 0 ? (
          <Button variant="outline" size="sm" onClick={markAllNotificationsRead}>
            <Check className="h-4 w-4" />
            <span>Mark All Read</span>
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-6 max-w-4xl">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">Notifications</h1>
            <p className="mt-1 text-sm text-[#6B6E76]">
              Updates on structured counteroffers, proof submissions, escrow releases, and disputes.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-1">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer',
                filter === 'all' ? 'bg-[#14161A] text-[#F3F2EE]' : 'text-[#6B6E76]'
              )}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={cn(
                'px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer',
                filter === 'unread' ? 'bg-[#14161A] text-[#F3F2EE]' : 'text-[#6B6E76]'
              )}
            >
              Unread ({unreadCount})
            </button>
          </div>
        </div>

        <Card>
          {items.length === 0 ? (
            <CardContent className="p-10 text-center space-y-2">
              <Bell className="h-6 w-6 text-[#6B6E76] mx-auto" />
              <p className="text-sm font-medium text-[#14161A]">No unread notifications</p>
            </CardContent>
          ) : (
            <div className="divide-y divide-[#EAE8E2]">
              {items.map((item) => (
                <div
                  key={item.id}
                  className={cn(
                    'p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4',
                    !item.read && 'bg-white'
                  )}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      {!item.read && (
                        <span
                          className="h-2 w-2 rounded-[2px] bg-[#3D5BFF] shrink-0"
                          aria-label="Unread"
                        />
                      )}
                      <p className="text-sm font-semibold text-[#14161A]">{item.title}</p>
                    </div>
                    <p className="text-sm text-[#3A3D44]">{item.description}</p>
                    <p className="font-mono text-xs text-[#6B6E76]">
                      {item.category.toUpperCase()} · {formatDate(item.timestamp)}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {!item.read && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => markNotificationRead(item.id)}
                      >
                        Mark read
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        markNotificationRead(item.id);
                        navigate(item.targetPath);
                      }}
                    >
                      Open
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
