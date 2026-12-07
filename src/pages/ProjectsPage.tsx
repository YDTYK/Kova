import React, { useMemo, useState } from 'react';
import { ArrowRight, Plus, Search } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { ProjectStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { calculateProjectProgress } from '../lib/kova-rules';
import { cn, formatCurrency, formatDate } from '../lib/utils';
import type { ProjectStatus } from '../types/kova';

type FilterTab = 'all' | ProjectStatus;

export function ProjectsPage() {
  const { projects, activeRole, navigate } = useKova();
  const [filter, setFilter] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    return projects.filter((p) => {
      if (filter !== 'all' && p.status !== filter) return false;
      if (!query.trim()) return true;
      const q = query.toLowerCase();
      return (
        p.title.toLowerCase().includes(q) ||
        p.referenceCode.toLowerCase().includes(q) ||
        p.client.organization.toLowerCase().includes(q) ||
        p.provider.organization.toLowerCase().includes(q)
      );
    });
  }, [projects, filter, query]);

  const tabs: Array<{ id: FilterTab; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active' },
    { id: 'completed', label: 'Completed' },
    { id: 'disputed', label: 'Disputed' },
  ];

  return (
    <AppShell
      breadcrumb={['Workspace', 'Projects']}
      primaryAction={
        <Button variant="cobalt" size="sm" onClick={() => navigate('/proposals/new')}>
          <Plus className="h-4 w-4" />
          <span>New Proposal</span>
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">Projects</h1>
            <p className="mt-1 text-sm text-[#6B6E76]">
              Budget, milestone progress, upcoming deliverables, and deadlines.
            </p>
          </div>
        </div>

        {/* Filter Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-1">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={cn(
                  'px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap',
                  filter === tab.id
                    ? 'bg-[#14161A] text-[#F3F2EE]'
                    : 'text-[#6B6E76] hover:text-[#14161A]'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-[#6B6E76] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              aria-label="Search projects"
              placeholder="Search project or partner..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        <Card>
          {filtered.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm font-medium text-[#14161A]">No projects found</p>
              <p className="text-xs text-[#6B6E76]">
                Adjust your filters or create a new proposal to start a project.
              </p>
              <Button variant="outline" size="sm" onClick={() => navigate('/proposals/new')}>
                Create Proposal
              </Button>
            </div>
          ) : (
            <div className="divide-y divide-[#EAE8E2]">
              {filtered.map((proj) => {
                const prog = calculateProjectProgress(proj);
                const counterparty = activeRole === 'client' ? proj.provider : proj.client;
                const nextMilestone = proj.milestones.find(
                  (m) => m.status !== 'released' && m.status !== 'approved'
                );

                return (
                  <div
                    key={proj.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#F3F2EE]/45 transition-colors"
                  >
                    {/* Left: Title, Partner, Status */}
                    <div className="min-w-0 lg:w-2/5 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/projects/${proj.id}`)}
                          className="text-base font-semibold text-[#14161A] hover:text-[#3D5BFF] text-left cursor-pointer"
                        >
                          {proj.title}
                        </button>
                        <ProjectStatusDisplay status={proj.status} />
                      </div>
                      <p className="text-xs text-[#6B6E76]">
                        {activeRole === 'client' ? 'Provider' : 'Client'}:{' '}
                        <span className="font-medium text-[#14161A]">
                          {counterparty.organization}
                        </span>{' '}
                        · <span className="font-mono">{proj.referenceCode}</span>
                      </p>
                    </div>

                    {/* Middle: Progress + Next Milestone */}
                    <div className="min-w-0 lg:w-1/4 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#6B6E76]">Progress</span>
                        <span className="font-mono font-medium tabular-nums text-[#14161A]">
                          {prog.completedCount} / {prog.totalCount} milestones ({prog.percentage}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-sm bg-[#EAE8E2] overflow-hidden">
                        <div
                          className={cn(
                            'h-full transition-all',
                            proj.status === 'completed' ? 'bg-[#15803D]' : 'bg-[#3D5BFF]'
                          )}
                          style={{ width: `${prog.percentage}%` }}
                        />
                      </div>
                      <p className="text-xs text-[#3A3D44] truncate">
                        {nextMilestone
                          ? `Next: ${nextMilestone.title}`
                          : 'All milestones completed'}
                      </p>
                    </div>

                    {/* Right: Budget, Deadline, Action */}
                    <div className="flex flex-wrap sm:flex-nowrap items-center justify-between lg:justify-end gap-6 shrink-0">
                      <div>
                        <p className="text-xs text-[#6B6E76]">Budget</p>
                        <p className="font-mono text-sm font-semibold tabular-nums text-[#14161A]">
                          {formatCurrency(proj.totalBudget)}
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-[#6B6E76]">
                          {formatCurrency(prog.lockedAmount)} in escrow
                        </p>
                      </div>

                      <div>
                        <p className="text-xs text-[#6B6E76]">Deadline</p>
                        <p className="font-mono text-sm font-medium tabular-nums text-[#14161A]">
                          {formatDate(nextMilestone ? nextMilestone.dueDate : proj.targetEndDate)}
                        </p>
                        <p className="text-[11px] text-[#6B6E76]">
                          {nextMilestone ? 'Next milestone' : 'Completed'}
                        </p>
                      </div>

                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => navigate(`/projects/${proj.id}`)}
                      >
                        <span>Open</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
