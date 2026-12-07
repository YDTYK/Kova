import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FolderKanban,
  Globe,
  MapPin,
  Send,
} from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { AvailabilityStatusDisplay } from '../components/ui/status-helpers';
import { useKova } from '../context/KovaContext';
import { sanitizeSafeHttpUrl } from '../lib/kova-rules';
import { formatCurrency, formatDate } from '../lib/utils';
import type { DiscoverableProvider } from '../types/kova';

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

export function ProviderProfilePage({ providerId }: { providerId: string }) {
  const {
    getDiscoverableProviderById,
    fetchProviderProfileById,
    navigate,
    profile,
  } = useKova();

  const cached = getDiscoverableProviderById(providerId);
  const [provider, setProvider] = useState<DiscoverableProvider | null>(cached ?? null);
  const [loading, setLoading] = useState<boolean>(!cached);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const fromCache = getDiscoverableProviderById(providerId);
    if (fromCache) {
      setProvider(fromCache);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    fetchProviderProfileById(providerId)
      .then((resolved) => {
        if (!active) return;
        setProvider(resolved);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load provider profile.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [providerId, getDiscoverableProviderById, fetchProviderProfileById]);

  if (loading) {
    return (
      <AppShell breadcrumb={['Workspace', 'Find Professionals', 'Loading...']}>
        <Card className="max-w-5xl">
          <CardContent className="p-8 space-y-4 animate-pulse">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 rounded-md bg-[#E2E0DA]" />
              <div className="space-y-2">
                <div className="h-5 w-48 rounded bg-[#E2E0DA]" />
                <div className="h-4 w-64 rounded bg-[#EAE8E2]" />
              </div>
            </div>
            <div className="h-24 rounded bg-[#EAE8E2]" />
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  if (error || !provider) {
    return (
      <AppShell
        breadcrumb={['Workspace', 'Find Professionals', 'Unavailable']}
        primaryAction={
          <Button variant="outline" size="sm" onClick={() => navigate('/professionals')}>
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Directory</span>
          </Button>
        }
      >
        <Card className="max-w-3xl">
          <CardContent className="p-8 space-y-4">
            <h1 className="text-lg font-semibold text-[#14161A]">
              {error ? 'Unable to load profile' : 'Provider profile not available'}
            </h1>
            <p className="text-sm text-[#6B6E76]">
              {error ??
                'This service provider profile is hidden from discovery or does not exist.'}
            </p>
            <Button variant="outline" onClick={() => navigate('/professionals')}>
              Return to Find Professionals
            </Button>
          </CardContent>
        </Card>
      </AppShell>
    );
  }

  const isSelf = provider.id === profile.id;
  const displayLocation = provider.location || provider.country || 'Remote';

  return (
    <AppShell
      breadcrumb={['Workspace', 'Find Professionals', provider.fullName]}
      primaryAction={
        <Button variant="outline" size="sm" onClick={() => navigate('/professionals')}>
          <ArrowLeft className="h-4 w-4" />
          <span>Find Professionals</span>
        </Button>
      }
    >
      <div className="space-y-6 max-w-5xl">
        {/* Header Profile Card */}
        <Card>
          <CardContent className="p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-5">
              <div className="flex items-start gap-4 min-w-0">
                {provider.avatarUrl ? (
                  <img
                    src={provider.avatarUrl}
                    alt={provider.fullName}
                    className="h-16 w-16 shrink-0 rounded-md object-cover border border-[#E2E0DA]"
                  />
                ) : (
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-[#14161A] text-lg font-semibold text-[#F3F2EE]">
                    {getInitials(provider.fullName)}
                  </div>
                )}

                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-3">
                    <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
                      {provider.fullName}
                    </h1>
                    <AvailabilityStatusDisplay status={provider.availabilityStatus} />
                  </div>
                  <p className="text-sm font-medium text-[#3A3D44]">
                    {provider.title || 'Independent Service Provider'}
                    {provider.organization ? ` · ${provider.organization}` : ''}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#6B6E76]">
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5" />
                      <span>{displayLocation}</span>
                    </span>
                    {provider.timezone && (
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5" />
                        <span>{provider.timezone}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex items-center gap-2">
                {isSelf ? (
                  <Button variant="outline" onClick={() => navigate('/profile')}>
                    Edit My Profile
                  </Button>
                ) : (
                  <Button
                    variant="cobalt"
                    size="lg"
                    onClick={() => navigate(`/proposals/new?provider=${provider.id}`)}
                  >
                    <Send className="h-4 w-4" />
                    <span>Send Proposal</span>
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-[#E2E0DA] pt-4">
              <div>
                <p className="text-xs text-[#6B6E76]">Hourly Rate</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#14161A]">
                  {provider.hourlyRate
                    ? `${formatCurrency(provider.hourlyRate)}/hr`
                    : 'On request'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Project Minimum</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#14161A]">
                  {provider.projectRateMin
                    ? `${formatCurrency(provider.projectRateMin)}+`
                    : 'Custom scope'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Verified Completed</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#14161A]">
                  {provider.completedProjectsCount}{' '}
                  {provider.completedProjectsCount === 1 ? 'project' : 'projects'}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#6B6E76]">Portfolio Samples</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#14161A]">
                  {provider.portfolioItems.length}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Two-Column Body */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            {/* Bio */}
            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Professional Overview</CardTitle>
              </CardHeader>
              <CardContent className="pt-5">
                <p className="text-sm text-[#3A3D44] leading-relaxed whitespace-pre-line">
                  {provider.bio || 'No biography has been added yet.'}
                </p>
              </CardContent>
            </Card>

            {/* Portfolio & Previous Work Samples */}
            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>
                  Portfolio &amp; Work Samples ({provider.portfolioItems.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                {provider.portfolioItems.length === 0 ? (
                  <div className="p-6 text-xs text-[#6B6E76]">
                    No portfolio samples published yet.
                  </div>
                ) : (
                  provider.portfolioItems.map((item) => {
                    const safeUrl = item.externalUrl ? sanitizeSafeHttpUrl(item.externalUrl) : null;
                    return (
                      <div key={item.id} className="p-5 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#14161A]">{item.title}</h3>
                          <span className="font-mono text-xs text-[#6B6E76] shrink-0">
                            {item.deliverableType} · {item.year}
                          </span>
                        </div>
                        <p className="text-xs text-[#3A3D44] leading-relaxed">{item.summary}</p>
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#3D5BFF] hover:underline"
                          >
                            <span>View Reference</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    );
                  })
                )}
              </CardContent>
            </Card>

            {/* Verified Completed Projects & Work History */}
            <Card>
              <CardHeader className="border-b border-[#E2E0DA] flex flex-row items-center justify-between space-y-0">
                <CardTitle>
                  Verified Completed Projects ({provider.completedProjectsCount})
                </CardTitle>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#15803D]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>From KOVA Agreements</span>
                </span>
              </CardHeader>
              <CardContent className="p-0 divide-y divide-[#EAE8E2]">
                {provider.verifiedWorkHistory.length === 0 ? (
                  <div className="p-6 text-xs text-[#6B6E76]">
                    No completed milestone agreements recorded on KOVA yet.
                  </div>
                ) : (
                  provider.verifiedWorkHistory.map((item) => (
                    <div
                      key={item.id}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B6E76]">
                          <span className="font-mono">{item.agreementCode}</span>
                          <span>·</span>
                          <span>{item.category}</span>
                        </div>
                        <p className="text-sm font-semibold text-[#14161A]">{item.title}</p>
                      </div>
                      <div className="text-left sm:text-right shrink-0">
                        <p className="font-mono text-xs font-medium text-[#14161A] tabular-nums">
                          {item.milestoneCount} milestones fulfilled
                        </p>
                        <p className="font-mono text-[11px] text-[#6B6E76] tabular-nums">
                          {formatDate(item.effectiveDate)} — {formatDate(item.targetEndDate)}
                        </p>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          {/* Right Rail */}
          <div className="space-y-6">
            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Skills &amp; Expertise</CardTitle>
              </CardHeader>
              <CardContent className="pt-5">
                {provider.specialties.length === 0 ? (
                  <p className="text-xs text-[#6B6E76]">No skills listed yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {provider.specialties.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-sm border border-[#E2E0DA] bg-[#F3F2EE] px-2.5 py-1 text-xs font-medium text-[#14161A]"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="border-b border-[#E2E0DA]">
                <CardTitle>Engagement Details</CardTitle>
              </CardHeader>
              <CardContent className="pt-5 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#6B6E76] inline-flex items-center gap-1.5">
                    <Globe className="h-3.5 w-3.5" />
                    <span>Country</span>
                  </span>
                  <span className="font-medium text-[#14161A]">
                    {provider.country || displayLocation}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#6B6E76] inline-flex items-center gap-1.5">
                    <FolderKanban className="h-3.5 w-3.5" />
                    <span>Preferred Currency</span>
                  </span>
                  <span className="font-mono font-medium text-[#14161A]">
                    {provider.rateCurrency}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#6B6E76] inline-flex items-center gap-1.5">
                    <FileText className="h-3.5 w-3.5" />
                    <span>Agreement Flow</span>
                  </span>
                  <span className="font-medium text-[#14161A]">Milestones + Escrow</span>
                </div>

                {!isSelf && (
                  <div className="pt-3 border-t border-[#EAE8E2]">
                    <Button
                      variant="cobalt"
                      className="w-full"
                      onClick={() => navigate(`/proposals/new?provider=${provider.id}`)}
                    >
                      <Send className="h-4 w-4" />
                      <span>Send Proposal</span>
                    </Button>
                    <p className="mt-2 text-[11px] text-[#6B6E76] leading-relaxed">
                      Initiates a structured proposal directly with {provider.fullName} inside
                      KOVA&apos;s negotiation and escrow workflow.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
