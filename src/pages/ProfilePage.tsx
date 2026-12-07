import React, { useEffect, useRef, useState } from 'react';
import { Eye, Plus, Trash2, UploadCloud } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Input, Label, Select, Textarea } from '../components/ui/input';
import { Switch } from '../components/ui/primitives';
import { useKova } from '../context/KovaContext';
import {
  sanitizeSafeHttpUrl,
  validatePortfolioItem,
  validateProfileSaveInput,
} from '../lib/kova-rules';
import type { AvailabilityStatus, PortfolioItem, UserRole } from '../types/kova';

export function ProfilePage() {
  const { profile, updateProfile, uploadAvatar, setActiveRole, dataSource, navigate } = useKova();

  const [fullName, setFullName] = useState(profile.fullName);
  const [organization, setOrganization] = useState(profile.organization);
  const [title, setTitle] = useState(profile.title);
  const [email, setEmail] = useState(profile.email);
  const [location, setLocation] = useState(profile.location);
  const [country, setCountry] = useState(profile.country ?? '');
  const [timezone, setTimezone] = useState(profile.timezone);
  const [defaultRole, setDefaultRole] = useState<UserRole>(profile.defaultRole);
  const [bio, setBio] = useState(profile.bio);

  const [isDiscoverable, setIsDiscoverable] = useState<boolean>(Boolean(profile.isDiscoverable));
  const [availabilityStatus, setAvailabilityStatus] = useState<AvailabilityStatus>(
    profile.availabilityStatus ?? 'available'
  );
  const [hourlyRate, setHourlyRate] = useState<string>(
    profile.hourlyRate ? String(profile.hourlyRate) : ''
  );
  const [projectRateMin, setProjectRateMin] = useState<string>(
    profile.projectRateMin ? String(profile.projectRateMin) : ''
  );
  const [rateCurrency, setRateCurrency] = useState<'USD' | 'USDC'>(profile.rateCurrency ?? 'USD');
  const [specialties, setSpecialties] = useState<string[]>(profile.specialties ?? []);
  const [newSkill, setNewSkill] = useState('');
  const [portfolioItems, setPortfolioItems] = useState<PortfolioItem[]>(
    profile.portfolioItems ?? []
  );

  const [pfTitle, setPfTitle] = useState('');
  const [pfType, setPfType] = useState('Product & Frontend Engineering');
  const [pfYear, setPfYear] = useState('2026');
  const [pfSummary, setPfSummary] = useState('');
  const [pfUrl, setPfUrl] = useState('');
  const [pfError, setPfError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isDirtyRef = useRef(false);
  const loadedProfileIdRef = useRef(profile.id);

  const markDirty = () => {
    isDirtyRef.current = true;
    setErrorMessage(null);
  };

  useEffect(() => {
    const profileSwitched = loadedProfileIdRef.current !== profile.id;
    if (!profileSwitched && isDirtyRef.current) {
      return;
    }
    loadedProfileIdRef.current = profile.id;
    isDirtyRef.current = false;
    setFullName(profile.fullName);
    setOrganization(profile.organization);
    setTitle(profile.title);
    setEmail(profile.email);
    setLocation(profile.location);
    setCountry(profile.country ?? '');
    setTimezone(profile.timezone);
    setDefaultRole(profile.defaultRole);
    setBio(profile.bio);
    setIsDiscoverable(Boolean(profile.isDiscoverable));
    setAvailabilityStatus(profile.availabilityStatus ?? 'available');
    setHourlyRate(profile.hourlyRate ? String(profile.hourlyRate) : '');
    setProjectRateMin(profile.projectRateMin ? String(profile.projectRateMin) : '');
    setRateCurrency(profile.rateCurrency ?? 'USD');
    setSpecialties(profile.specialties ?? []);
    setPortfolioItems(profile.portfolioItems ?? []);
  }, [profile]);

  const handleAddSkill = () => {
    const trimmed = newSkill.trim();
    if (!trimmed) return;
    markDirty();
    if (specialties.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
      setNewSkill('');
      return;
    }
    setSpecialties((prev) => [...prev.slice(0, 11), trimmed]);
    setNewSkill('');
  };

  const handleRemoveSkill = (skillToRemove: string) => {
    markDirty();
    setSpecialties((prev) => prev.filter((s) => s !== skillToRemove));
  };

  const handleAddPortfolioItem = () => {
    const check = validatePortfolioItem({
      title: pfTitle,
      summary: pfSummary,
      deliverableType: pfType,
      year: pfYear,
      externalUrl: pfUrl,
    });
    if (!check.valid) {
      setPfError(check.error ?? 'Invalid portfolio sample.');
      return;
    }
    markDirty();
    setPfError(null);
    const safeUrl = pfUrl.trim() ? sanitizeSafeHttpUrl(pfUrl) ?? undefined : undefined;
    setPortfolioItems((prev) => [
      ...prev,
      {
        id: `pf-${Date.now()}`,
        title: pfTitle.trim(),
        summary: pfSummary.trim(),
        deliverableType: pfType.trim() || 'Project Sample',
        year: pfYear.trim() || '2026',
        externalUrl: safeUrl,
      },
    ]);
    setPfTitle('');
    setPfSummary('');
    setPfUrl('');
  };

  const handleRemovePortfolioItem = (id: string) => {
    markDirty();
    setPortfolioItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setSavedMessage(null);
    setPfError(null);

    const validation = validateProfileSaveInput({
      fullName,
      email,
      requireEmail: dataSource !== 'supabase',
      hourlyRateInput: hourlyRate,
      projectRateMinInput: projectRateMin,
      specialties,
      pendingSkill: newSkill,
      portfolioDraft: {
        title: pfTitle,
        summary: pfSummary,
        deliverableType: pfType,
        year: pfYear,
        externalUrl: pfUrl,
      },
    });

    if (!validation.valid) {
      if (validation.pendingPortfolioValid === false && validation.error) {
        setPfError(validation.error);
      }
      setErrorMessage(validation.error ?? 'Please resolve the highlighted fields before saving.');
      return;
    }

    const nextSpecialties = validation.mergedSkills;
    let nextPortfolio = portfolioItems;
    if (validation.pendingPortfolioValid) {
      const safeUrl = pfUrl.trim() ? sanitizeSafeHttpUrl(pfUrl) ?? undefined : undefined;
      nextPortfolio = [
        ...portfolioItems,
        {
          id: `pf-${Date.now()}`,
          title: pfTitle.trim(),
          summary: pfSummary.trim(),
          deliverableType: pfType.trim() || 'Project Sample',
          year: pfYear.trim() || '2026',
          externalUrl: safeUrl,
        },
      ];
    }

    setSaving(true);
    try {
      await updateProfile({
        fullName: fullName.trim(),
        organization: organization.trim(),
        title: title.trim(),
        email: email.trim(),
        location: location.trim(),
        country: country.trim(),
        timezone: timezone.trim(),
        defaultRole,
        bio: bio.trim(),
        isDiscoverable,
        availabilityStatus,
        hourlyRate: validation.hourlyRate,
        projectRateMin: validation.projectRateMin,
        rateCurrency,
        specialties: nextSpecialties,
        portfolioItems: nextPortfolio,
      });
      setSpecialties(nextSpecialties);
      setNewSkill('');
      if (validation.pendingPortfolioValid) {
        setPortfolioItems(nextPortfolio);
        setPfTitle('');
        setPfSummary('');
        setPfUrl('');
      }
      isDirtyRef.current = false;
      setActiveRole(defaultRole);
      setSavedMessage(
        dataSource === 'supabase'
          ? 'Profile & discovery settings saved.'
          : 'Profile & discovery settings updated in preview session.'
      );
      window.setTimeout(() => setSavedMessage(null), 4000);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    setSavedMessage(null);
    setUploadingAvatar(true);
    try {
      await uploadAvatar(file);
      setSavedMessage(
        dataSource === 'supabase'
          ? 'Profile picture uploaded.'
          : 'Profile picture updated in preview session.'
      );
      window.setTimeout(() => setSavedMessage(null), 4000);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to upload avatar.');
    } finally {
      e.target.value = '';
      setUploadingAvatar(false);
    }
  };

  return (
    <AppShell
      breadcrumb={['Account', 'My Profile']}
      primaryAction={
        isDiscoverable ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => navigate(`/professionals/${profile.id}`)}
          >
            <Eye className="h-4 w-4" />
            <span>Preview Public Profile</span>
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-6 max-w-4xl">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">My Profile</h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Identity details used on structured proposals, agreements, and optional provider
            discovery.
          </p>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-md border border-[#991B1B]/30 bg-[#FEE2E2]/70 px-4 py-3 text-xs font-medium text-[#991B1B]"
          >
            {errorMessage}
          </div>
        )}
        {savedMessage && (
          <div
            role="status"
            className="rounded-md border border-[#15803D]/30 bg-[#DCFCE7]/60 px-4 py-3 text-xs font-medium text-[#15803D]"
          >
            {savedMessage}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-6" noValidate>
          <Card>
            <CardHeader className="border-b border-[#E2E0DA] pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                {profile.avatarUrl ? (
                  <img
                    src={profile.avatarUrl}
                    alt={profile.fullName}
                    className="h-14 w-14 shrink-0 rounded-md object-cover border border-[#E2E0DA]"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-md bg-[#14161A] text-lg font-semibold text-[#F3F2EE]">
                    {profile.fullName
                      .split(' ')
                      .map((n) => n[0])
                      .join('')
                      .slice(0, 2) || 'K'}
                  </div>
                )}
                <div>
                  <CardTitle>{profile.fullName || 'New Participant'}</CardTitle>
                  <CardDescription>
                    {profile.title || 'KOVA Participant'} ·{' '}
                    {profile.organization || 'Independent'} · {profile.verificationStatus}
                  </CardDescription>
                </div>
              </div>

              <div>
                <label className="inline-flex items-center gap-2 rounded-md border border-[#E2E0DA] bg-white px-3 py-2 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer">
                  <UploadCloud className="h-3.5 w-3.5" />
                  <span>{uploadingAvatar ? 'Uploading...' : 'Upload Avatar'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    disabled={uploadingAvatar}
                    onChange={handleAvatarChange}
                  />
                </label>
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="prof-name">Full Name</Label>
                  <Input
                    id="prof-name"
                    value={fullName}
                    onChange={(e) => {
                      markDirty();
                      setFullName(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="prof-org">Organization / Practice</Label>
                  <Input
                    id="prof-org"
                    value={organization}
                    onChange={(e) => {
                      markDirty();
                      setOrganization(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="prof-title">Professional Title</Label>
                  <Input
                    id="prof-title"
                    value={title}
                    onChange={(e) => {
                      markDirty();
                      setTitle(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="prof-email">Work Email (Private)</Label>
                  <Input
                    id="prof-email"
                    type="email"
                    value={email}
                    disabled={dataSource === 'supabase'}
                    onChange={(e) => {
                      markDirty();
                      setEmail(e.target.value);
                    }}
                  />
                </div>
                <div>
                  <Label htmlFor="prof-country">Country</Label>
                  <Input
                    id="prof-country"
                    value={country}
                    onChange={(e) => {
                      markDirty();
                      setCountry(e.target.value);
                    }}
                    placeholder="e.g. United Kingdom"
                  />
                </div>
                <div>
                  <Label htmlFor="prof-location">City / Location</Label>
                  <Input
                    id="prof-location"
                    value={location}
                    onChange={(e) => {
                      markDirty();
                      setLocation(e.target.value);
                    }}
                    placeholder="e.g. London, United Kingdom"
                  />
                </div>
                <div>
                  <Label htmlFor="prof-role">Default Workspace Role</Label>
                  <Select
                    id="prof-role"
                    value={defaultRole}
                    onChange={(e) => {
                      markDirty();
                      setDefaultRole(e.target.value as UserRole);
                    }}
                  >
                    <option value="client">Client (Commission &amp; Approve Work)</option>
                    <option value="provider">Service Provider (Deliver &amp; Receive Payouts)</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="prof-tz">Timezone</Label>
                  <Input
                    id="prof-tz"
                    value={timezone}
                    onChange={(e) => {
                      markDirty();
                      setTimezone(e.target.value);
                    }}
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="prof-bio">Professional Summary &amp; Bio</Label>
                <Textarea
                  id="prof-bio"
                  value={bio}
                  onChange={(e) => {
                    markDirty();
                    setBio(e.target.value);
                  }}
                />
              </div>
            </CardContent>
          </Card>

          {/* Service Provider Discovery & Showcase */}
          <Card>
            <CardHeader className="border-b border-[#E2E0DA]">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <CardTitle>Service Provider Discovery</CardTitle>
                  <CardDescription>
                    Control whether clients can discover your profile in Find Professionals. Your
                    email address is never displayed publicly.
                  </CardDescription>
                </div>
                <Switch
                  id="prof-discoverable"
                  checked={isDiscoverable}
                  onCheckedChange={(checked) => {
                    markDirty();
                    setIsDiscoverable(checked);
                  }}
                  ariaLabel="Show my profile in Find Professionals"
                />
              </div>
            </CardHeader>

            <CardContent className="pt-6 space-y-6">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <Label htmlFor="prof-availability">Availability Status</Label>
                  <Select
                    id="prof-availability"
                    value={availabilityStatus}
                    onChange={(e) => {
                      markDirty();
                      setAvailabilityStatus(e.target.value as AvailabilityStatus);
                    }}
                  >
                    <option value="available">Available</option>
                    <option value="limited">Limited Availability</option>
                    <option value="booked">Currently Booked</option>
                    <option value="unavailable">Unavailable</option>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="prof-hourly">Hourly Rate (Optional)</Label>
                  <Input
                    id="prof-hourly"
                    type="number"
                    min={1}
                    value={hourlyRate}
                    onChange={(e) => {
                      markDirty();
                      setHourlyRate(e.target.value);
                    }}
                    placeholder="e.g. 175"
                  />
                </div>
                <div>
                  <Label htmlFor="prof-project-min">Project Min (Optional)</Label>
                  <Input
                    id="prof-project-min"
                    type="number"
                    min={1}
                    value={projectRateMin}
                    onChange={(e) => {
                      markDirty();
                      setProjectRateMin(e.target.value);
                    }}
                    placeholder="e.g. 5000"
                  />
                </div>
                <div>
                  <Label htmlFor="prof-currency">Rate Currency</Label>
                  <Select
                    id="prof-currency"
                    value={rateCurrency}
                    onChange={(e) => {
                      markDirty();
                      setRateCurrency(e.target.value as 'USD' | 'USDC');
                    }}
                  >
                    <option value="USD">USD</option>
                    <option value="USDC">USDC</option>
                  </Select>
                </div>
              </div>

              {/* Skills & Specializations */}
              <div className="space-y-2.5 border-t border-[#EAE8E2] pt-5">
                <Label htmlFor="prof-skill-input">Skills &amp; Areas of Specialization</Label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <Input
                    id="prof-skill-input"
                    value={newSkill}
                    onChange={(e) => setNewSkill(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddSkill();
                      }
                    }}
                    placeholder="Add a skill (e.g. PostgreSQL, Design Systems, SOC2)"
                    className="sm:max-w-sm"
                  />
                  <Button type="button" variant="outline" size="sm" onClick={handleAddSkill}>
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Skill</span>
                  </Button>
                </div>
                {specialties.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {specialties.map((item) => (
                      <span
                        key={item}
                        className="inline-flex items-center gap-1.5 rounded-sm border border-[#E2E0DA] bg-[#F3F2EE] px-2.5 py-1 text-xs font-medium text-[#14161A]"
                      >
                        <span>{item}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoveSkill(item)}
                          aria-label={`Remove ${item}`}
                          className="text-[#6B6E76] hover:text-[#991B1B] cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Portfolio Samples */}
              <div className="space-y-3 border-t border-[#EAE8E2] pt-5">
                <div>
                  <Label>Portfolio &amp; Previous Work Samples</Label>
                  <p className="text-xs text-[#6B6E76]">
                    Highlight real deliverables and outcomes to help clients evaluate fit.
                  </p>
                </div>

                {portfolioItems.length > 0 && (
                  <div className="divide-y divide-[#EAE8E2] rounded-md border border-[#E2E0DA] bg-[#F3F2EE]/50">
                    {portfolioItems.map((item) => (
                      <div
                        key={item.id}
                        className="p-3.5 flex items-start justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <p className="text-xs font-semibold text-[#14161A]">
                            {item.title}{' '}
                            <span className="font-mono font-normal text-[#6B6E76]">
                              · {item.deliverableType} ({item.year})
                            </span>
                          </p>
                          <p className="text-xs text-[#3A3D44]">{item.summary}</p>
                          {item.externalUrl && (
                            <p className="font-mono text-[11px] text-[#3D5BFF] truncate">
                              {item.externalUrl}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemovePortfolioItem(item.id)}
                          className="inline-flex items-center gap-1 text-xs text-[#991B1B] hover:underline cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Remove</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-md border border-[#E2E0DA] bg-[#F3F2EE]/40 p-4 space-y-3">
                  <p className="text-xs font-semibold text-[#14161A]">Add Work Sample</p>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <Label htmlFor="pf-title">Project / Deliverable Title</Label>
                      <Input
                        id="pf-title"
                        value={pfTitle}
                        onChange={(e) => setPfTitle(e.target.value)}
                        placeholder="e.g. Treasury Reconciliation UI"
                      />
                    </div>
                    <div>
                      <Label htmlFor="pf-type">Category</Label>
                      <Input
                        id="pf-type"
                        value={pfType}
                        onChange={(e) => setPfType(e.target.value)}
                        placeholder="e.g. Frontend Architecture"
                      />
                    </div>
                    <div>
                      <Label htmlFor="pf-year">Year</Label>
                      <Input
                        id="pf-year"
                        value={pfYear}
                        onChange={(e) => setPfYear(e.target.value)}
                        placeholder="2026"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="pf-summary">Outcome Summary</Label>
                      <Input
                        id="pf-summary"
                        value={pfSummary}
                        onChange={(e) => setPfSummary(e.target.value)}
                        placeholder="Concise description of scope and verified result"
                      />
                    </div>
                    <div>
                      <Label htmlFor="pf-url">Reference URL (Optional https://)</Label>
                      <Input
                        id="pf-url"
                        value={pfUrl}
                        onChange={(e) => setPfUrl(e.target.value)}
                        placeholder="https://example.com/case-study"
                      />
                    </div>
                  </div>
                  {pfError && <p className="text-xs text-[#991B1B]">{pfError}</p>}
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleAddPortfolioItem}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Portfolio Sample</span>
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#EAE8E2]">
                <div>
                  {errorMessage && (
                    <p className="text-xs font-medium text-[#991B1B]">
                      {errorMessage}
                    </p>
                  )}
                  {savedMessage && (
                    <p className="text-xs font-medium text-[#15803D]">
                      {savedMessage}
                    </p>
                  )}
                </div>
                <Button type="submit" variant="cobalt" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Profile & Discovery Settings'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </form>
      </div>
    </AppShell>
  );
}
