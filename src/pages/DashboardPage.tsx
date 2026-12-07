import React, { useMemo } from 'react';
import { ArrowRight, Calendar, Plus } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { ProjectStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { calculateDashboardSummary, calculateProjectProgress } from '../lib/kova-rules';
import { formatCurrency, formatDate, formatShortDate } from '../lib/utils';

export function DashboardPage() {
  const {
    activeRole,
    dataLoading,
    navigate,
    projects,
    proposals,
    activities,
    pendingActions,
    profile,
  } = useKova();

  const summary = useMemo(
    () => calculateDashboardSummary(projects, proposals, activeRole),
    [projects, proposals, activeRole]
  );

  const roleActions = useMemo(
    () => pendingActions.filter((a) => a.roleTarget === activeRole),
    [pendingActions, activeRole]
  );

  const upcomingDeadlines = useMemo(() => {
    return projects
      .flatMap((proj) =>
        proj.milestones
          .filter((m) => m.status !== 'released' && m.status !== 'approved')
          .map((m) => ({
            id: m.id,
            projectId: proj.id,
            projectTitle: proj.title,
            milestoneTitle: m.title,
            dueDate: m.dueDate,
            amount: m.amount,
          }))
      )
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 4);
  }, [projects]);

  const activeProjectsList = useMemo(
    () =>
      projects
        .filter((p) => p.status !== 'completed')
        .concat(projects.filter((p) => p.status === 'completed'))
        .slice(0, 4),
    [projects]
  );

  const nextDeadline = upcomingDeadlines[0];

  return (
    <AppShell
      breadcrumb={['Workspace', 'Dashboard']}
      primaryAction={
        <Button variant="cobalt" size="sm" onClick={() => navigate('/proposals/new')}>
          <Plus className="h-4 w-4" />
          <span>New Proposal</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Clean Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[#E2E0DA] pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
              Welcome back, {profile.fullName}
            </h1>
            <p className="mt-1 text-sm text-[#6B6E76]">
              {activeRole === 'client'
                ? 'Review submitted milestones, approvals, and escrow balances.'
                : 'Track active deliverables, counteroffers, and scheduled payouts.'}
              {dataLoading ? ' Syncing workspace...' : ''}
            </p>
          </div>
          <span className="text-xs font-medium text-[#3D5BFF] whitespace-nowrap">
            {activeRole === 'client' ? 'Client Workspace' : 'Provider Workspace'}
          </span>
        </div>

        {/* 4 Essential KPIs */}
        <section aria-label="Workspace summary" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Card>
            <CardContent className="p-4 sm:p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Active Projects</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#14161A]">
                {summary.activeProjects}
              </p>
              <p className="mt-1 text-xs text-[#6B6E76]">
                {summary.completedProjects} completed
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Pending Proposals</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#3D5BFF]">
                {summary.pendingProposals}
              </p>
              <p className="mt-1 text-xs text-[#6B6E76]">In review or negotiation</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Escrow Balance</p>
              <p className="mt-2 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#14161A]">
                {formatCurrency(summary.totalFundsInEscrow)}
              </p>
              <p className="mt-1 text-xs text-[#6B6E76]">
                {formatCurrency(summary.totalReleasedValue)} released
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-4 sm:p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Upcoming Deadlines</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#14161A]">
                {upcomingDeadlines.length}
              </p>
              <p className="mt-1 font-mono text-xs tabular-nums text-[#6B6E76]">
                {nextDeadline ? `Next: ${formatShortDate(nextDeadline.dueDate)}` : 'All clear'}
              </p>
            </CardContent>
          </Card>
        </section>

        {/* Main 2-Column Content */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Pending Actions + Active Projects */}
          <div className="lg:col-span-7 space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[#E2E0DA]">
                <CardTitle>Pending Actions ({roleActions.length})</CardTitle>
                <button
                  type="button"
                  onClick={() => navigate('/proposals')}
                  className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                >
                  Proposals
                </button>
              </CardHeader>
              <CardContent className="p-0">
                {roleActions.length === 0 ? (
                  <div className="p-5 text-sm text-[#6B6E76]">
                    Nothing waiting on your {activeRole === 'client' ? 'client' : 'provider'} queue.
                  </div>
                ) : (
                  <ul className="divide-y divide-[#EAE8E2]">
                    {roleActions.map((act) => (
                      <li
                        key={act.id}
                        className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#14161A] truncate">{act.title}</p>
                          <p className="mt-0.5 text-xs text-[#6B6E76] truncate">
                            {act.context} · {act.dueLabel}
                          </p>
                        </div>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => navigate(act.targetPath)}
                        >
                          {act.actionLabel}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[#E2E0DA]">
                <CardTitle>Projects</CardTitle>
                <button
                  type="button"
                  onClick={() => navigate('/projects')}
                  className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                >
                  View all
                </button>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                {activeProjectsList.length === 0 ? (
                  <div className="p-5 text-sm text-[#6B6E76]">
                    No active projects yet. Create a proposal to begin.
                  </div>
                ) : (
                  activeProjectsList.map((proj) => {
                    const prog = calculateProjectProgress(proj);
                    const nextMilestone = proj.milestones.find(
                      (m) => m.status !== 'released' && m.status !== 'approved'
                    );
                    const counterparty =
                      activeRole === 'client' ? proj.provider.organization : proj.client.organization;

                    return (
                      <div
                        key={proj.id}
                        className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F3F2EE]/50 transition-colors"
                      >
                        <div className="min-w-0 space-y-1.5 flex-1">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <button
                              type="button"
                              onClick={() => navigate(`/projects/${proj.id}`)}
                              className="text-sm font-semibold text-[#14161A] hover:text-[#3D5BFF] text-left cursor-pointer"
                            >
                              {proj.title}
                            </button>
                            <ProjectStatusDisplay status={proj.status} />
                          </div>
                          <p className="text-xs text-[#6B6E76] truncate">
                            {counterparty} ·{' '}
                            {nextMilestone
                              ? `Next: ${nextMilestone.title}`
                              : `${prog.completedCount}/${prog.totalCount} milestones released`}
                          </p>
                          <div className="flex items-center gap-2.5 max-w-xs pt-0.5">
                            <div className="h-1.5 flex-1 rounded-sm bg-[#EAE8E2] overflow-hidden">
                              <div
                                className="h-full bg-[#3D5BFF]"
                                style={{ width: `${prog.percentage}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] tabular-nums text-[#6B6E76]">
                              {prog.completedCount}/{prog.totalCount}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                          <div className="text-left sm:text-right">
                            <p className="font-mono text-sm font-semibold tabular-nums text-[#14161A]">
                              {formatCurrency(proj.totalBudget)}
                            </p>
                            <p className="font-mono text-xs tabular-nums text-[#6B6E76]">
                              {formatCurrency(prog.lockedAmount)} remaining
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/projects/${proj.id}`)}
                            aria-label={`Open ${proj.title}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E2E0DA] bg-white text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Column: Upcoming Deadlines + Concise Recent Activity */}
          <div className="lg:col-span-5 space-y-6">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[#E2E0DA]">
                <CardTitle>Upcoming Deadlines</CardTitle>
                <Calendar className="h-4 w-4 text-[#6B6E76]" />
              </CardHeader>
              <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                {upcomingDeadlines.length === 0 ? (
                  <p className="p-5 text-sm text-[#6B6E76]">No pending milestone deadlines.</p>
                ) : (
                  upcomingDeadlines.map((d) => (
                    <div key={d.id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => navigate(`/projects/${d.projectId}`)}
                          className="w-full text-sm font-medium text-[#14161A] hover:text-[#3D5BFF] truncate block text-left cursor-pointer"
                        >
                          {d.milestoneTitle}
                        </button>
                        <p className="text-xs text-[#6B6E76] truncate">{d.projectTitle}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-xs font-medium tabular-nums text-[#14161A]">
                          {formatDate(d.dueDate)}
                        </p>
                        <p className="font-mono text-xs tabular-nums text-[#6B6E76]">
                          {formatCurrency(d.amount)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 border-b border-[#E2E0DA]">
                <CardTitle>Recent Activity</CardTitle>
                <button
                  type="button"
                  onClick={() => navigate('/transactions')}
                  className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
                >
                  Transactions
                </button>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                {activities.length === 0 ? (
                  <p className="p-5 text-sm text-[#6B6E76]">No recent activity recorded.</p>
                ) : (
                  activities.slice(0, 5).map((ev) => (
                    <div key={ev.id} className="px-5 py-3 text-xs leading-relaxed">
                      <button
                        type="button"
                        onClick={() => navigate(ev.targetPath)}
                        className="text-left hover:underline cursor-pointer text-[#3A3D44]"
                      >
                        <span className="font-medium text-[#14161A]">{ev.actor}</span> {ev.action}{' '}
                        <span className="font-medium text-[#14161A]">{ev.subject}</span>
                      </button>
                      <p className="mt-0.5 font-mono text-[11px] text-[#6B6E76]">
                        {formatShortDate(ev.timestamp)}
                      </p>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
