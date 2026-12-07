import React, { useMemo, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  MapPin,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input, Label, Select } from '../components/ui/input';
import { AvailabilityStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { filterAndSortProviders } from '../lib/kova-rules';
import { formatCurrency } from '../lib/utils';
import type { AvailabilityStatus, ProviderSortOption } from '../types/kova';

function getInitials(name: string): string {
  return (
    name
      .split(' ')
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'KV'
  );
}

export function FindProfessionalsPage() {
  const {
    discoverableProviders,
    discoveryLoading,
    discoveryError,
    refreshDiscoverableProviders,
    navigate,
    profile,
  } = useKova();

  const [query, setQuery] = useState('');
  const [skill, setSkill] = useState('');
  const [country, setCountry] = useState('');
  const [availability, setAvailability] = useState<AvailabilityStatus | 'all'>('all');
  const [budgetMode, setBudgetMode] = useState<'all' | 'hourly' | 'project'>('all');
  const [maxBudgetInput, setMaxBudgetInput] = useState('');
  const [sortBy, setSortBy] = useState<ProviderSortOption>('relevance');

  const skillOptions = useMemo(() => {
    const set = new Set<string>();
    discoverableProviders.forEach((p) => {
      p.specialties.forEach((s) => {
        if (s.trim()) set.add(s.trim());
      });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [discoverableProviders]);

  const countryOptions = useMemo(() => {
    const set = new Set<string>();
    discoverableProviders.forEach((p) => {
      const value = p.country.trim() || p.location.split(',').pop()?.trim() || '';
      if (value) set.add(value);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [discoverableProviders]);

  const maxBudgetNumber = useMemo(() => {
    const parsed = Number(maxBudgetInput);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [maxBudgetInput]);

  const filteredProviders = useMemo(
    () =>
      filterAndSortProviders(discoverableProviders, {
        query,
        skill,
        country,
        availability,
        budgetMode,
        maxBudget: maxBudgetNumber,
        sortBy,
      }),
    [discoverableProviders, query, skill, country, availability, budgetMode, maxBudgetNumber, sortBy]
  );

  const hasActiveFilters = Boolean(
    query.trim() ||
      skill ||
      country ||
      availability !== 'all' ||
      budgetMode !== 'all' ||
      maxBudgetInput.trim()
  );

  const resetFilters = () => {
    setQuery('');
    setSkill('');
    setCountry('');
    setAvailability('all');
    setBudgetMode('all');
    setMaxBudgetInput('');
    setSortBy('relevance');
  };

  return (
    <AppShell
      breadcrumb={['Workspace', 'Find Professionals']}
      primaryAction={
        <Button variant="outline" size="sm" onClick={() => navigate('/profile')}>
          <Briefcase className="h-4 w-4" />
          <span>{profile.isDiscoverable ? 'Manage Public Profile' : 'List Your Profile'}</span>
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
              Find Professionals
            </h1>
            <p className="mt-1 text-sm text-[#6B6E76]">
              Browse verified specialists and initiate milestone-backed proposals directly on KOVA.
            </p>
          </div>
          <p className="font-mono text-xs tabular-nums text-[#6B6E76]">
            {filteredProviders.length} of {discoverableProviders.length} professionals
          </p>
        </div>

        {/* Search & Filter Controls */}
        <Card>
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              <div className="lg:col-span-5">
                <Label htmlFor="dir-search" className="sr-only">
                  Search professionals
                </Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6B6E76]" />
                  <Input
                    id="dir-search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search by name, title, skill, or organization..."
                    className="pl-9"
                  />
                </div>
              </div>

              <div className="lg:col-span-3">
                <Label htmlFor="dir-skill" className="sr-only">
                  Filter by specialization
                </Label>
                <Select
                  id="dir-skill"
                  value={skill}
                  onChange={(e) => setSkill(e.target.value)}
                  aria-label="Filter by specialization"
                >
                  <option value="">All Skills &amp; Specializations</option>
                  {skillOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="lg:col-span-2">
                <Label htmlFor="dir-country" className="sr-only">
                  Filter by country or location
                </Label>
                <Select
                  id="dir-country"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  aria-label="Filter by country"
                >
                  <option value="">All Countries</option>
                  {countryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="lg:col-span-2">
                <Label htmlFor="dir-sort" className="sr-only">
                  Sort professionals
                </Label>
                <Select
                  id="dir-sort"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as ProviderSortOption)}
                  aria-label="Sort professionals"
                >
                  <option value="relevance">Sort: Relevance</option>
                  <option value="newest">Sort: Newest Profiles</option>
                  <option value="completed_projects">Sort: Completed Projects</option>
                </Select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 border-t border-[#EAE8E2] pt-3.5">
              <div className="grid grid-cols-1 sm:flex sm:flex-wrap sm:items-center gap-2.5 sm:gap-3 w-full sm:w-auto">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6B6E76]">
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>Filters:</span>
                </span>

                <div className="w-full sm:w-44">
                  <Select
                    id="dir-availability"
                    value={availability}
                    onChange={(e) => setAvailability(e.target.value as AvailabilityStatus | 'all')}
                    aria-label="Filter by availability"
                    className="h-8 text-xs"
                  >
                    <option value="all">All Availability</option>
                    <option value="available">Available</option>
                    <option value="limited">Limited Availability</option>
                    <option value="booked">Currently Booked</option>
                  </Select>
                </div>

                <div className="w-full sm:w-40">
                  <Select
                    id="dir-budget-mode"
                    value={budgetMode}
                    onChange={(e) => setBudgetMode(e.target.value as 'all' | 'hourly' | 'project')}
                    aria-label="Budget type"
                    className="h-8 text-xs"
                  >
                    <option value="all">Any Rate Type</option>
                    <option value="hourly">Hourly Rate</option>
                    <option value="project">Project Starting</option>
                  </Select>
                </div>

                <div className="w-full sm:w-40">
                  <Input
                    id="dir-max-budget"
                    type="number"
                    min={1}
                    value={maxBudgetInput}
                    onChange={(e) => setMaxBudgetInput(e.target.value)}
                    placeholder={budgetMode === 'hourly' ? 'Max $/hr' : 'Max budget (USD)'}
                    aria-label="Maximum rate or budget"
                    className="h-8 text-xs font-mono tabular-nums"
                  />
                </div>
              </div>

              {hasActiveFilters && (
                <Button type="button" variant="ghost" size="sm" onClick={resetFilters} className="self-start sm:self-auto">
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset Filters</span>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {discoveryError && (
          <Card className="border-[#991B1B]/30 bg-[#FEE2E2]/40">
            <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs font-medium text-[#991B1B]">{discoveryError}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void refreshDiscoverableProviders()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Retry</span>
              </Button>
            </CardContent>
          </Card>
        )}

        {/* Directory Results */}
        {discoveryLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Card key={idx}>
                <CardContent className="p-5 space-y-4 animate-pulse">
                  <div className="flex items-center gap-3">
                    <div className="h-11 w-11 rounded-md bg-[#E2E0DA]" />
                    <div className="space-y-2 flex-1">
                      <div className="h-4 w-36 rounded bg-[#E2E0DA]" />
                      <div className="h-3 w-48 rounded bg-[#EAE8E2]" />
                    </div>
                  </div>
                  <div className="h-12 rounded bg-[#EAE8E2]" />
                  <div className="h-8 rounded bg-[#EAE8E2]" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : filteredProviders.length === 0 ? (
          <Card>
            <CardContent className="p-10 text-center space-y-3">
              <p className="text-sm font-semibold text-[#14161A]">
                {discoverableProviders.length === 0
                  ? 'No service providers are currently listed in the directory'
                  : 'No professionals match your current search and filter criteria'}
              </p>
              <p className="text-xs text-[#6B6E76] max-w-md mx-auto">
                {discoverableProviders.length === 0
                  ? 'Service providers can opt into discovery from their KOVA Profile page.'
                  : 'Try broadening your search terms, clearing location or budget filters, or inspecting all availability statuses.'}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                {hasActiveFilters && (
                  <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
                    Reset Filters
                  </Button>
                )}
                <Button type="button" variant="cobalt" size="sm" onClick={() => navigate('/profile')}>
                  Manage My Profile Visibility
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {filteredProviders.map((provider) => {
              const isSelf = provider.id === profile.id;
              const visibleSkills = provider.specialties.slice(0, 4);
              const extraSkillsCount = Math.max(0, provider.specialties.length - 4);
              const displayLocation = provider.location || provider.country || 'Remote';

              return (
                <Card
                  key={provider.id}
                  className="flex flex-col justify-between transition-colors hover:border-[#C7C4BC]"
                >
                  <CardContent className="p-5 flex-1 flex flex-col justify-between gap-4">
                    <div className="space-y-3.5">
                      {/* Identity Row */}
                      <div className="flex items-start gap-3">
                        {provider.avatarUrl ? (
                          <img
                            src={provider.avatarUrl}
                            alt={provider.fullName}
                            className="h-11 w-11 shrink-0 rounded-md object-cover border border-[#E2E0DA]"
                          />
                        ) : (
                          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-[#14161A] text-xs font-semibold text-[#F3F2EE]">
                            {getInitials(provider.fullName)}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                            <h2 className="text-sm font-semibold text-[#14161A] truncate">
                              {provider.fullName}
                            </h2>
                            <AvailabilityStatusDisplay status={provider.availabilityStatus} />
                          </div>
                          <p className="mt-0.5 text-xs text-[#6B6E76] leading-snug line-clamp-2">
                            {provider.title || 'Independent Specialist'}
                          </p>
                          {provider.organization && (
                            <p className="mt-0.5 text-[11px] text-[#6B6E76] truncate">
                              {provider.organization}
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Location, Verified Count & Rate */}
                      <div className="flex items-center justify-between gap-3 border-y border-[#EAE8E2] py-2.5 text-xs text-[#3A3D44]">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5 truncate">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#6B6E76]" />
                            <span className="truncate">{displayLocation}</span>
                          </div>
                          <div className="flex items-center gap-1.5 font-mono tabular-nums">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                            <span>
                              {provider.completedProjectsCount} completed{' '}
                              {provider.completedProjectsCount === 1 ? 'project' : 'projects'}
                            </span>
                          </div>
                        </div>
                        {(provider.hourlyRate || provider.projectRateMin) && (
                          <div className="shrink-0 text-right font-mono font-semibold tabular-nums text-[#14161A]">
                            {provider.hourlyRate
                              ? `${formatCurrency(provider.hourlyRate)}/hr`
                              : `From ${formatCurrency(provider.projectRateMin ?? 0)}`}
                          </div>
                        )}
                      </div>

                      {/* Short Description */}
                      <p className="text-xs text-[#3A3D44] leading-relaxed line-clamp-3">
                        {provider.bio || 'No biography provided yet.'}
                      </p>

                      {/* Key Skills */}
                      {visibleSkills.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {visibleSkills.map((item) => (
                            <span
                              key={item}
                              className="rounded-sm border border-[#E2E0DA] bg-[#F3F2EE] px-2 py-0.5 text-[11px] font-medium text-[#3A3D44]"
                            >
                              {item}
                            </span>
                          ))}
                          {extraSkillsCount > 0 && (
                            <span className="text-[11px] font-mono text-[#6B6E76]">
                              +{extraSkillsCount} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#EAE8E2]">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => navigate(`/professionals/${provider.id}`)}
                      >
                        View Profile
                      </Button>
                      <Button
                        type="button"
                        variant="cobalt"
                        size="sm"
                        className="flex-1"
                        disabled={isSelf}
                        onClick={() => navigate(`/proposals/new?provider=${provider.id}`)}
                      >
                        {isSelf ? 'Your Profile' : 'Hire'}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
