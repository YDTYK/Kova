import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDashboardSummary,
  calculateProjectProgress,
  canActorAccessProposal,
  canActorRespondToProposal,
  canTransitionMilestone,
  checkDuplicateInvitation,
  computeProposalDiff,
  evaluateMilestoneReleasePreview,
  filterAndSortProviders,
  generateSecureInviteToken,
  isValidEmail,
  mergePendingSkill,
  resolveBootstrappingLiveRole,
  resolveEffectiveInvitationStatus,
  resolveInitialAuthRole,
  resolveProjectParticipantRole,
  resolveWorkspaceActiveRole,
  sanitizeSafeHttpUrl,
  sha256Hex,
  validatePortfolioItem,
  validateProfileSaveInput,
  validateProposalInput,
} from './kova-rules';
import type {
  Agreement,
  DiscoverableProvider,
  Milestone,
  Project,
  Proposal,
} from '../types/kova';

const sampleMilestones: Milestone[] = [
  {
    id: 'm1',
    index: 1,
    title: 'Architecture Blueprint',
    deliverableSummary: 'System diagram and API specification',
    acceptanceCriteria: 'Signed review checklist',
    amount: 4000,
    dueDate: '2026-12-10',
    status: 'released',
    releasedAt: '2026-12-01',
    submission: {
      id: 'sub1',
      submittedAt: '2026-11-30',
      submittedBy: 'Elena Vance',
      artifactReference: 'https://deliverables.example/arch-v1.pdf',
      summaryNotes: 'Complete blueprint uploaded.',
      verificationHash: 'demo-sha256-arch01',
    },
  },
  {
    id: 'm2',
    index: 2,
    title: 'Core Ledger Engine',
    deliverableSummary: 'Production implementation and test suite',
    acceptanceCriteria: '95% coverage',
    amount: 6000,
    dueDate: '2026-12-20',
    status: 'submitted',
    submission: {
      id: 'sub2',
      submittedAt: '2026-12-02',
      submittedBy: 'Elena Vance',
      artifactReference: 'https://deliverables.example/ledger-release.zip',
      summaryNotes: 'Test suite passing.',
      verificationHash: 'demo-sha256-ledger02',
    },
  },
];

const sampleProject: Project = {
  id: 'proj-1',
  referenceCode: 'KOVA-PRJ-101',
  agreementId: 'agr-1',
  proposalId: 'prop-1',
  title: 'Treasury Reconciliation Pipeline',
  category: 'Financial Engineering',
  scopeSummary: 'Automated multi-currency reconciliation service.',
  client: {
    id: 'u-client',
    name: 'Marcus Sterling',
    organization: 'Northbridge Capital',
    handle: '@msterling',
    roleTitle: 'VP Operations',
  },
  provider: {
    id: 'u-provider',
    name: 'Elena Vance',
    organization: 'Vance Systems Studio',
    handle: '@evance',
    roleTitle: 'Principal Architect',
  },
  status: 'active',
  currency: 'USD',
  totalBudget: 10000,
  escrowFunded: 10000,
  escrowReleased: 4000,
  startDate: '2026-11-15',
  targetEndDate: '2026-12-20',
  milestones: sampleMilestones,
};

test('calculateDashboardSummary computes escrow and project counts accurately', () => {
  const proposals: Proposal[] = [
    {
      id: 'prop-2',
      referenceCode: 'KOVA-PRP-202',
      title: 'Compliance Audit Portal',
      category: 'Security',
      scopeSummary: 'Audit export workflows and access logs.',
      client: sampleProject.client,
      provider: sampleProject.provider,
      initiatedBy: 'client',
      awaitingResponseFrom: 'provider',
      status: 'pending_review',
      currency: 'USD',
      totalBudget: 8500,
      targetEndDate: '2027-01-15',
      revisionPeriodDays: 5,
      disputeWindowDays: 7,
      createdAt: '2026-12-01',
      updatedAt: '2026-12-01',
      milestones: [],
      revisions: [],
    },
  ];

  const summary = calculateDashboardSummary([sampleProject], proposals, 'client');
  assert.equal(summary.activeProjects, 1);
  assert.equal(summary.completedProjects, 0);
  assert.equal(summary.pendingProposals, 1);
  assert.equal(summary.totalFundsInEscrow, 6000);
  assert.equal(summary.totalReleasedValue, 4000);
});

test('calculateProjectProgress calculates completion percentage and locked escrow', () => {
  const progress = calculateProjectProgress(sampleProject);
  assert.equal(progress.completedCount, 1);
  assert.equal(progress.totalCount, 2);
  assert.equal(progress.percentage, 50);
  assert.equal(progress.lockedAmount, 6000);
  assert.equal(progress.submittedCount, 1);
});

test('computeProposalDiff detects budget, date, and milestone modifications', () => {
  const diffs = computeProposalDiff({
    prevMilestones: [
      {
        id: 'a',
        index: 1,
        title: 'Phase 1',
        deliverableSummary: 'Initial draft',
        acceptanceCriteria: 'Review',
        amount: 2000,
        dueDate: '2026-12-10',
      },
    ],
    nextMilestones: [
      {
        id: 'a',
        index: 1,
        title: 'Phase 1',
        deliverableSummary: 'Initial draft + QA report',
        acceptanceCriteria: 'Review',
        amount: 2500,
        dueDate: '2026-12-14',
      },
    ],
    prevBudget: 2000,
    nextBudget: 2500,
    prevEndDate: '2026-12-10',
    nextEndDate: '2026-12-14',
  });

  assert.equal(diffs.length, 5);
  assert.equal(diffs[0].field, 'Total Agreement Value');
  assert.equal(diffs[0].previousValue, '$2,000');
  assert.equal(diffs[0].nextValue, '$2,500');
});

test('validateProposalInput rejects empty required fields and invalid or self-invite emails', () => {
  const result = validateProposalInput({
    title: '',
    counterpartyName: '',
    counterpartyEmail: 'not-an-email',
    requireCounterpartyEmail: true,
    category: 'Design',
    scopeSummary: 'Too short',
    targetEndDate: '',
    milestones: [{ title: '', deliverableSummary: '', amount: 0, dueDate: '' }],
  });

  assert.equal(result.valid, false);
  assert.ok(result.errors.title);
  assert.ok(result.errors.counterpartyName);
  assert.ok(result.errors.counterpartyEmail);
  assert.ok(result.errors.scopeSummary);
  assert.ok(result.errors.milestone_0_amount);

  const selfInvite = validateProposalInput({
    title: 'API Integration',
    counterpartyName: 'Claire',
    counterpartyEmail: 'CLAIRE@northstar.co',
    requireCounterpartyEmail: true,
    actorEmail: 'claire@northstar.co',
    category: 'Backend',
    scopeSummary: 'Full API integration and tests.',
    targetEndDate: '2027-02-01',
    milestones: [
      { title: 'Phase 1', deliverableSummary: 'API', amount: 1500, dueDate: '2027-01-15' },
    ],
  });
  assert.equal(selfInvite.valid, false);
  assert.match(selfInvite.errors.counterpartyEmail ?? '', /own email/i);
});

test('canTransitionMilestone enforces role and milestone status boundaries', () => {
  assert.equal(canTransitionMilestone('in_progress', 'provider', 'submit_delivery'), true);
  assert.equal(canTransitionMilestone('in_progress', 'client', 'submit_delivery'), false);
  assert.equal(canTransitionMilestone('submitted', 'client', 'approve_release'), true);
  assert.equal(canTransitionMilestone('submitted', 'provider', 'approve_release'), false);
  assert.equal(canTransitionMilestone('released', 'client', 'open_dispute'), false);
});

test('evaluateMilestoneReleasePreview checks escrow coverage and proof attachment', () => {
  const agreement: Agreement = {
    id: 'agr-1',
    agreementCode: 'KOVA-AGR-101',
    projectId: 'proj-1',
    projectTitle: sampleProject.title,
    clientName: sampleProject.client.name,
    providerName: sampleProject.provider.name,
    status: 'active',
    totalValue: 10000,
    currency: 'USD',
    effectiveDate: '2026-11-15',
    revisionWindowDays: 5,
    disputeWindowDays: 7,
    milestoneCount: 2,
    policyConditions: ['Signed deliverable hash required'],
    xlayerRegistryState: 'demo_placeholder',
    tapeoutPolicyState: 'demo_placeholder',
  };

  const preview = evaluateMilestoneReleasePreview(sampleMilestones[1], sampleProject, agreement);
  assert.equal(preview.eligibleForRelease, true);
  assert.equal(preview.checks.length, 4);
});

test('invitation status resolution, duplicate checks, token hashing, and authorization guards work cleanly', async () => {
  assert.equal(isValidEmail('provider@studio.io'), true);
  assert.equal(isValidEmail('bad-email'), false);

  const pastIso = '2026-01-01T00:00:00.000Z';
  const futureIso = '2029-01-01T00:00:00.000Z';
  const fixedNow = Date.parse('2026-12-05T00:00:00.000Z');

  assert.equal(
    resolveEffectiveInvitationStatus({ status: 'pending', expiresAt: pastIso }, fixedNow),
    'expired'
  );
  assert.equal(
    resolveEffectiveInvitationStatus({ status: 'pending', expiresAt: futureIso }, fixedNow),
    'pending'
  );
  assert.equal(
    resolveEffectiveInvitationStatus({ status: 'accepted', expiresAt: pastIso }, fixedNow),
    'accepted'
  );

  const proposalWithPendingInvite: Proposal = {
    id: 'prop-inv-1',
    referenceCode: 'KOVA-PRP-901',
    title: 'Security Audit',
    category: 'Security',
    scopeSummary: 'Audit authentication and database rules.',
    client: sampleProject.client,
    provider: { id: '', name: 'Elena', organization: 'Vance Studio', handle: '', roleTitle: 'Service Provider' },
    counterpartyEmail: 'elena@vance.io',
    initiatedBy: 'client',
    awaitingResponseFrom: 'provider',
    status: 'pending_review',
    currency: 'USD',
    totalBudget: 5000,
    targetEndDate: '2027-02-01',
    revisionPeriodDays: 5,
    disputeWindowDays: 7,
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
    milestones: [],
    revisions: [],
    invitation: {
      id: 'inv-1',
      proposalId: 'prop-inv-1',
      inviterId: 'u-client',
      inviteeEmail: 'elena@vance.io',
      inviteeRole: 'provider',
      status: 'pending',
      recipientExistsAtInvite: false,
      expiresAt: futureIso,
      createdAt: '2026-12-01T00:00:00.000Z',
    },
  };

  const dupSameProposal = checkDuplicateInvitation({
    proposals: [proposalWithPendingInvite],
    proposalId: 'prop-inv-1',
    inviteeEmail: 'ELENA@vance.io',
    nowMs: fixedNow,
  });
  assert.equal(dupSameProposal.duplicate, true);

  const dupSameTitle = checkDuplicateInvitation({
    proposals: [proposalWithPendingInvite],
    inviteeEmail: 'elena@vance.io',
    title: 'security audit',
    nowMs: fixedNow,
  });
  assert.equal(dupSameTitle.duplicate, true);

  // Access & response authorization
  assert.equal(
    canActorAccessProposal({ proposal: proposalWithPendingInvite, actorId: 'u-outsider', actorEmail: 'other@evil.test' }),
    false
  );
  assert.equal(
    canActorAccessProposal({ proposal: proposalWithPendingInvite, actorId: 'u-new', actorEmail: 'elena@vance.io' }),
    true
  );

  const unauthorizedResp = canActorRespondToProposal({
    proposal: proposalWithPendingInvite,
    actorId: 'u-outsider',
    actorEmail: 'outsider@test.io',
    nowMs: fixedNow,
  });
  assert.equal(unauthorizedResp.allowed, false);

  const expiredProposal: Proposal = {
    ...proposalWithPendingInvite,
    invitation: { ...proposalWithPendingInvite.invitation!, expiresAt: pastIso },
  };
  const expiredResp = canActorRespondToProposal({
    proposal: expiredProposal,
    actorId: 'u-client',
    nowMs: fixedNow,
  });
  assert.equal(expiredResp.allowed, false);
  assert.match(expiredResp.reason ?? '', /expired/i);

  const tok = generateSecureInviteToken();
  assert.match(tok, /^[0-9a-f]{48}$/);
  const hashed = await sha256Hex(tok);
  assert.match(hashed, /^[0-9a-f]{64}$/);
  assert.notEqual(hashed, tok);
});

test('filterAndSortProviders, sanitizeSafeHttpUrl, and validatePortfolioItem enforce discovery rules and URL safety', () => {
  assert.equal(sanitizeSafeHttpUrl('https://kestrel.example/work'), 'https://kestrel.example/work');
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeHttpUrl('data:text/html,<script>'), null);

  assert.equal(
    validatePortfolioItem({
      title: 'Treasury Matrix',
      summary: 'Delivered multi-entity reconciliation UI.',
      deliverableType: 'Frontend',
      year: '2026',
      externalUrl: 'javascript:alert(1)',
    }).valid,
    false
  );
  assert.equal(
    validatePortfolioItem({
      title: 'Treasury Matrix',
      summary: 'Delivered multi-entity reconciliation UI.',
      deliverableType: 'Frontend',
      year: '2026',
      externalUrl: 'https://kestrel.example/case-study',
    }).valid,
    true
  );

  const providers: DiscoverableProvider[] = [
    {
      id: 'p1',
      fullName: 'Henrik Lindqvist',
      organization: 'Kestrel Digital',
      title: 'Principal Product Engineer',
      country: 'Sweden',
      location: 'Stockholm, Sweden',
      timezone: 'UTC+1',
      bio: 'Treasury UI and React engineering.',
      specialties: ['React & TypeScript', 'Treasury UI'],
      availabilityStatus: 'available',
      hourlyRate: 175,
      projectRateMin: 6500,
      rateCurrency: 'USD',
      portfolioItems: [],
      completedProjectsCount: 3,
      completedValueTotal: 25000,
      verifiedWorkHistory: [],
      createdAt: '2026-09-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    },
    {
      id: 'p2',
      fullName: 'Amara Osei',
      organization: 'Osei Assurance',
      title: 'Security & Compliance Architect',
      country: 'United Kingdom',
      location: 'London, United Kingdom',
      timezone: 'UTC+0',
      bio: 'SOC2 and PostgreSQL RLS hardening.',
      specialties: ['SOC2 Readiness', 'PostgreSQL RLS'],
      availabilityStatus: 'available',
      hourlyRate: 220,
      projectRateMin: 5000,
      rateCurrency: 'USD',
      portfolioItems: [],
      completedProjectsCount: 1,
      completedValueTotal: 9000,
      verifiedWorkHistory: [],
      createdAt: '2026-11-28T00:00:00Z',
      updatedAt: '2026-12-04T00:00:00Z',
    },
    {
      id: 'p3',
      fullName: 'Lukas Novak',
      organization: 'Novak Advisory',
      title: 'Quantitative Engineer',
      country: 'Germany',
      location: 'Berlin, Germany',
      timezone: 'UTC+1',
      bio: 'Payroll tax calculation engines.',
      specialties: ['Fintech Compliance'],
      availabilityStatus: 'booked',
      hourlyRate: 195,
      projectRateMin: 8500,
      rateCurrency: 'USD',
      portfolioItems: [],
      completedProjectsCount: 5,
      completedValueTotal: 42000,
      verifiedWorkHistory: [],
      createdAt: '2026-08-15T00:00:00Z',
      updatedAt: '2026-11-10T00:00:00Z',
    },
  ];

  // Search by skill/name
  const searchReact = filterAndSortProviders(providers, { query: 'Treasury' });
  assert.deepEqual(searchReact.map((p) => p.id), ['p1']);

  // Country + availability + hourly budget filter
  const ukHourly = filterAndSortProviders(providers, {
    country: 'United Kingdom',
    availability: 'available',
    budgetMode: 'hourly',
    maxBudget: 230,
  });
  assert.deepEqual(ukHourly.map((p) => p.id), ['p2']);

  // Budget mode project min filtering excludes p3 (> 7000)
  const projectMax = filterAndSortProviders(providers, {
    budgetMode: 'project',
    maxBudget: 7000,
  });
  assert.deepEqual(projectMax.map((p) => p.id), ['p1', 'p2']);

  // Sorting: newest vs completed_projects
  const newest = filterAndSortProviders(providers, { sortBy: 'newest' });
  assert.deepEqual(newest.map((p) => p.id), ['p2', 'p1', 'p3']);

  const mostCompleted = filterAndSortProviders(providers, { sortBy: 'completed_projects' });
  assert.deepEqual(mostCompleted.map((p) => p.id), ['p3', 'p1', 'p2']);

  // Direct provider selection allows omitting counterpartyEmail
  const directValid = validateProposalInput({
    title: 'Treasury Matrix V2',
    counterpartyName: 'Henrik Lindqvist',
    hasTargetProvider: true,
    requireCounterpartyEmail: false,
    category: 'Product & Frontend Engineering',
    scopeSummary: 'Deliver phase 2 treasury cashflow dashboard with tabular exports.',
    targetEndDate: '2027-03-01',
    milestones: [
      { title: 'Phase 1', deliverableSummary: 'Cashflow table', amount: 4500, dueDate: '2027-02-01' },
    ],
  });
  assert.equal(directValid.valid, true);
});

test('registration and workspace role resolution never leak provider role into new client accounts', () => {
  // Without an ?invite= query param, AuthPage defaults to client even if an invite token existed earlier
  assert.equal(resolveInitialAuthRole({ urlInviteToken: null }), 'client');
  assert.equal(resolveInitialAuthRole({ urlInviteToken: '' }), 'client');
  assert.equal(resolveInitialAuthRole({ urlInviteToken: 'abc123token' }), 'provider');

  // Bootstrapping live state uses pending signup role or auth metadata, never demo localStorage state
  assert.equal(
    resolveBootstrappingLiveRole({ pendingSignupRole: 'client', metadataDefaultRole: 'provider' }),
    'client'
  );
  assert.equal(
    resolveBootstrappingLiveRole({ pendingSignupRole: null, metadataDefaultRole: 'client' }),
    'client'
  );
  assert.equal(
    resolveBootstrappingLiveRole({ pendingSignupRole: null, metadataDefaultRole: 'provider' }),
    'provider'
  );

  // Switching from an earlier provider session to a newly created client profile resets activeRole to client
  assert.equal(
    resolveWorkspaceActiveRole({
      previousProfileId: 'user-old-provider',
      previousActiveRole: 'provider',
      nextProfileId: 'user-new-client',
      profileDefaultRole: 'client',
      pendingSignupRole: null,
    }),
    'client'
  );

  // Explicit pending signup role overrides stale DB default on initial signup load
  assert.equal(
    resolveWorkspaceActiveRole({
      previousProfileId: null,
      previousActiveRole: null,
      nextProfileId: 'user-new-client',
      profileDefaultRole: 'provider',
      pendingSignupRole: 'client',
    }),
    'client'
  );

  // Same-user workspace refresh preserves user's manual role toggle in the current session
  assert.equal(
    resolveWorkspaceActiveRole({
      previousProfileId: 'user-1',
      previousActiveRole: 'provider',
      nextProfileId: 'user-1',
      profileDefaultRole: 'client',
      pendingSignupRole: null,
    }),
    'provider'
  );
});

test('validateProposalInput checks 2-char title, ISO dates, and 1..60 review/dispute day bounds', () => {
  const invalid = validateProposalInput({
    title: 'X',
    counterpartyName: 'Elena Vance',
    counterpartyEmail: 'elena@studio.io',
    requireCounterpartyEmail: true,
    category: 'Design Systems',
    scopeSummary: 'Deliver responsive token library and component documentation.',
    targetEndDate: '2027-02-30',
    revisionPeriodDays: 0,
    disputeWindowDays: 61,
    milestones: [
      {
        title: 'Phase 1',
        deliverableSummary: 'Token definitions',
        amount: 2000,
        dueDate: 'not-a-date',
      },
    ],
  });

  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.title);
  assert.ok(invalid.errors.targetEndDate);
  assert.ok(invalid.errors.revisionPeriodDays);
  assert.ok(invalid.errors.disputeWindowDays);
  assert.ok(invalid.errors.milestone_0_dueDate);

  const valid = validateProposalInput({
    title: 'UI',
    counterpartyName: 'Elena Vance',
    counterpartyEmail: 'elena@studio.io',
    requireCounterpartyEmail: true,
    category: 'Design Systems',
    scopeSummary: 'Deliver responsive token library and component documentation.',
    targetEndDate: '2027-02-28',
    revisionPeriodDays: 1,
    disputeWindowDays: 60,
    milestones: [
      {
        title: 'Phase 1',
        deliverableSummary: 'Token definitions',
        amount: 2000,
        dueDate: '2027-02-15',
      },
    ],
  });

  assert.equal(valid.valid, true);
});

test('mergePendingSkill and validateProfileSaveInput validate fields and preserve pending skills/samples', () => {
  assert.deepEqual(mergePendingSkill(['React', 'PostgreSQL'], '  react  '), ['React', 'PostgreSQL']);
  assert.deepEqual(mergePendingSkill(['React'], 'TypeScript'), ['React', 'TypeScript']);

  const emptyName = validateProfileSaveInput({
    fullName: '   ',
    email: 'user@example.com',
    requireEmail: true,
    hourlyRateInput: '',
    projectRateMinInput: '',
    specialties: [],
    pendingSkill: '',
  });
  assert.equal(emptyName.valid, false);
  assert.match(emptyName.error ?? '', /full name/i);

  const incompleteDraft = validateProfileSaveInput({
    fullName: 'Elena Vance',
    email: 'elena@example.com',
    requireEmail: true,
    hourlyRateInput: '150',
    projectRateMinInput: '',
    specialties: ['React'],
    pendingSkill: 'Solidity',
    portfolioDraft: {
      title: 'Escrow Audit',
      summary: 'Short',
      deliverableType: 'Security',
      year: '2026',
      externalUrl: '',
    },
  });
  assert.equal(incompleteDraft.valid, false);
  assert.equal(incompleteDraft.pendingPortfolioValid, false);
  assert.match(incompleteDraft.error ?? '', /at least 8 characters/i);

  const validWithPending = validateProfileSaveInput({
    fullName: 'Elena Vance',
    email: 'elena@example.com',
    requireEmail: true,
    hourlyRateInput: '175',
    projectRateMinInput: '5000',
    specialties: ['React'],
    pendingSkill: 'PostgreSQL RLS',
    portfolioDraft: {
      title: 'Escrow Settlement Portal',
      summary: 'Built full-stack milestone release portal with automated checks.',
      deliverableType: 'Full-Stack Engineering',
      year: '2026',
      externalUrl: 'https://example.com/escrow',
    },
  });
  assert.equal(validWithPending.valid, true);
  assert.equal(validWithPending.hourlyRate, 175);
  assert.equal(validWithPending.projectRateMin, 5000);
  assert.deepEqual(validWithPending.mergedSkills, ['React', 'PostgreSQL RLS']);
  assert.equal(validWithPending.pendingPortfolioValid, true);
});

test('resolveProjectParticipantRole enforces true agreement role in live mode and respects demo toggle', () => {
  // Live provider cannot get client escrow/approval UI controls even if workspace activeRole is client
  assert.equal(
    resolveProjectParticipantRole({
      dataSource: 'supabase',
      profileId: 'provider-uuid',
      clientId: 'client-uuid',
      providerId: 'provider-uuid',
      activeRole: 'client',
    }),
    'provider'
  );

  // Live client always gets client role even if workspace activeRole is provider
  assert.equal(
    resolveProjectParticipantRole({
      dataSource: 'supabase',
      profileId: 'client-uuid',
      clientId: 'client-uuid',
      providerId: 'provider-uuid',
      activeRole: 'provider',
    }),
    'client'
  );

  // Demo mode respects activeRole toggle so judges/users can inspect both views
  assert.equal(
    resolveProjectParticipantRole({
      dataSource: 'demonstration',
      profileId: 'usr-alex-mercer',
      clientId: 'usr-alex-mercer',
      providerId: 'usr-studio-kestrel',
      activeRole: 'provider',
    }),
    'provider'
  );
});



