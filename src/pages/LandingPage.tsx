import React from 'react';
import { ArrowRight, CheckCircle2, FileCheck2, Lock, Scale, ShieldCheck, Layers } from 'lucide-react';
import { KovaLockup, KovaSymbol } from '../components/brand/KovaLogo';
import { Button } from '../components/ui/button';
import { useKova } from '../context/KovaContext';

const SIX_MODULES = [
  {
    index: '01.',
    title: 'Smart Agreement Builder',
    description:
      'Compose structured work agreements with explicit scope, deliverables, acceptance criteria, revision windows, and milestone payout schedules.',
  },
  {
    index: '02.',
    title: 'Structured Negotiation & Counteroffers',
    description:
      'Replace ambiguous chat threads with versioned counteroffers. Every proposed edit to scope, dates, or pricing generates an auditable diff.',
  },
  {
    index: '03.',
    title: 'Milestone Management',
    description:
      'Break complex engagements into sequential stages with independent due dates, acceptance criteria, and dedicated escrow allocations.',
  },
  {
    index: '04.',
    title: 'Proof of Delivery',
    description:
      'Service providers attach verifiable artifact references, release tags, and delivery summaries directly to each milestone record.',
  },
  {
    index: '05.',
    title: 'Programmable Escrow',
    description:
      'Client deposits remain segregated and protected until agreed milestone conditions are satisfied and approved for release.',
  },
  {
    index: '06.',
    title: 'Dispute Resolution',
    description:
      'Contested milestones freeze associated funds and route both parties through evidence-backed resolution without halting prior settled work.',
  },
];

export function LandingPage() {
  const { navigate, signInDemo } = useKova();

  return (
    <div className="min-h-screen bg-[#F3F2EE] text-[#14161A] flex flex-col">
      {/* 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-[#F3F2EE]/95 backdrop-blur-sm border-b border-[#E2E0DA]">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3D5BFF] rounded"
            aria-label="KOVA Home"
          >
            <KovaLockup variant="primary" height={26} />
          </button>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#3A3D44]">
            <a
              href="#workflow"
              className="hover:text-[#14161A] transition-colors whitespace-nowrap shrink-0"
            >
              Workflow
            </a>
            <a
              href="#modules"
              className="hover:text-[#14161A] transition-colors whitespace-nowrap shrink-0"
            >
              Modules
            </a>
            <a
              href="#architecture"
              className="hover:text-[#14161A] transition-colors whitespace-nowrap shrink-0"
            >
              Architecture
            </a>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="hover:text-[#14161A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign In
            </button>
          </nav>

          <div className="shrink-0">
            <Button variant="cobalt" onClick={() => signInDemo('client')}>
              Open Workspace
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section */}
        <section className="border-b border-[#E2E0DA] bg-[#FBFAF7]">
          <div className="max-w-[1200px] mx-auto px-6 py-16 lg:py-24 grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
              <div className="space-y-6">
                <p className="text-xs font-medium text-[#3D5BFF] tracking-wide">
                  Programmable Work Agreements &amp; Milestone Escrow
                </p>
                <h1
                  className="font-semibold tracking-tight text-[#14161A] leading-[1.08]"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.65rem)', textWrap: 'balance' }}
                >
                  Work agreed. Progress proven. Payments protected.
                </h1>
                <p className="text-base sm:text-lg leading-relaxed text-[#3A3D44] max-w-2xl">
                  KOVA connects clients with freelancers, specialists, and agencies through
                  structured agreements, versioned counteroffers, verifiable milestone delivery, and
                  condition-enforced escrow.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-2">
                <Button size="lg" variant="cobalt" onClick={() => signInDemo('client')}>
                  <span>Enter Demonstration Workspace</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
                <Button size="lg" variant="outline" onClick={() => navigate('/login')}>
                  Sign In / Register
                </Button>
              </div>
            </div>

            {/* Structured Agreement Schematic Card */}
            <div className="lg:col-span-5 flex flex-col justify-between rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-6">
              <div>
                <div className="flex items-center justify-between border-b border-[#E2E0DA] pb-4">
                  <div>
                    <p className="font-mono text-xs text-[#6B6E76]">KOVA-AGR-501</p>
                    <p className="text-sm font-semibold text-[#14161A] mt-0.5">
                      Agreement Lifecycle Blueprint
                    </p>
                  </div>
                  <KovaSymbol variant="primary" height={28} />
                </div>

                <div className="mt-5 space-y-4">
                  <div className="flex items-start justify-between gap-4 border-b border-[#E2E0DA] pb-3.5">
                    <div>
                      <p className="text-xs font-medium text-[#6B6E76]">01 · Terms Agreed</p>
                      <p className="text-sm font-medium text-[#14161A] mt-0.5">
                        Proposal &amp; Counteroffer v2 Accepted
                      </p>
                    </div>
                    <span className="font-mono text-sm font-medium tabular-nums text-[#14161A]">
                      $18,500
                    </span>
                  </div>

                  <div className="flex items-start justify-between gap-4 border-b border-[#E2E0DA] pb-3.5">
                    <div>
                      <p className="text-xs font-medium text-[#6B6E76]">02 · Milestone 1 Released</p>
                      <p className="text-sm font-medium text-[#14161A] mt-0.5">
                        Proof hash verified &amp; approved
                      </p>
                    </div>
                    <span className="font-mono text-sm font-medium tabular-nums text-[#15803D]">
                      $4,500 Settled
                    </span>
                  </div>

                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium text-[#3D5BFF]">03 · Escrow Protected</p>
                      <p className="text-sm font-medium text-[#14161A] mt-0.5">
                        Remaining milestones held in vault
                      </p>
                    </div>
                    <span className="font-mono text-sm font-medium tabular-nums text-[#14161A]">
                      $14,000 Locked
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-[#E2E0DA] flex items-center justify-between text-xs text-[#6B6E76]">
                <span>No unstructured chat</span>
                <span>Auditable revision diff</span>
              </div>
            </div>
          </div>
        </section>

        {/* Dual-Role Workflow Section */}
        <section id="workflow" className="max-w-[1200px] mx-auto px-6 py-16 lg:py-20">
          <div className="max-w-2xl mb-10">
            <p className="text-xs font-medium text-[#3D5BFF]">Dual-Role Platform</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-[#14161A]">
              One workspace for both sides of every agreement
            </h2>
            <p className="mt-3 text-sm sm:text-base text-[#3A3D44] leading-relaxed">
              Every KOVA account can operate as a Client or a Service Provider without switching
              platforms. Terms remain explicit from initial proposal through final payout.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E2E0DA] pb-3">
                <h3 className="text-lg font-semibold text-[#14161A]">For Clients</h3>
                <span className="text-xs font-mono text-[#6B6E76]">Funding &amp; Governance</span>
              </div>
              <ul className="space-y-3 text-sm text-[#3A3D44]">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                  <span>Draft structured proposals with fixed deliverables and schedules.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                  <span>Compare counterparty counteroffers line-by-line before signing.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                  <span>Fund escrow and release milestone payments only when proof is verified.</span>
                </li>
              </ul>
              <div className="pt-2">
                <Button variant="outline" size="sm" onClick={() => signInDemo('client')}>
                  Preview Client Workspace
                </Button>
              </div>
            </div>

            <div className="rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E2E0DA] pb-3">
                <h3 className="text-lg font-semibold text-[#14161A]">For Service Providers</h3>
                <span className="text-xs font-mono text-[#6B6E76]">Delivery &amp; Payouts</span>
              </div>
              <ul className="space-y-3 text-sm text-[#3A3D44]">
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                  <span>Receive unambiguous scope definitions and funded milestone commitments.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                  <span>Propose structured pricing or timeline counteroffers with clear rationale.</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-[#3D5BFF] shrink-0 mt-0.5" />
                  <span>Submit deliverable proof hashes and track deterministic escrow releases.</span>
                </li>
              </ul>
              <div className="pt-2">
                <Button variant="outline" size="sm" onClick={() => signInDemo('provider')}>
                  Preview Provider Workspace
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Six Core Modules */}
        <section id="modules" className="border-t border-b border-[#E2E0DA] bg-[#FBFAF7]">
          <div className="max-w-[1200px] mx-auto px-6 py-16 lg:py-20">
            <div className="max-w-2xl mb-10">
              <p className="text-xs font-medium text-[#3D5BFF]">Platform Architecture</p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-[#14161A]">
                Six structured modules from proposal to settlement
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {SIX_MODULES.map((mod) => (
                <div
                  key={mod.index}
                  className="rounded-md border border-[#E2E0DA] bg-[#F3F2EE] p-6 flex flex-col justify-between"
                >
                  <div>
                    <span className="font-mono text-xs font-medium text-[#3D5BFF]">
                      {mod.index}
                    </span>
                    <h3 className="mt-2 text-base font-semibold text-[#14161A]">{mod.title}</h3>
                    <p className="mt-2 text-sm text-[#3A3D44] leading-relaxed">
                      {mod.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Planned Infrastructure Layer */}
        <section id="architecture" className="max-w-[1200px] mx-auto px-6 py-16 lg:py-20">
          <div className="max-w-2xl mb-10">
            <p className="text-xs font-medium text-[#3D5BFF]">Integration Roadmap</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight text-[#14161A]">
              Prepared for verifiable storage, settlement, and policy enforcement
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 space-y-2.5">
              <FileCheck2 className="h-5 w-5 text-[#14161A]" />
              <h3 className="text-base font-semibold text-[#14161A]">Supabase Data Layer</h3>
              <p className="text-sm text-[#3A3D44] leading-relaxed">
                Structured for future authentication, PostgreSQL agreement persistence, user
                profiles, and deliverable artifact storage.
              </p>
            </div>

            <div className="rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 space-y-2.5">
              <Layers className="h-5 w-5 text-[#14161A]" />
              <h3 className="text-base font-semibold text-[#14161A]">X Layer Escrow Contracts</h3>
              <p className="text-sm text-[#3A3D44] leading-relaxed">
                Architected via Wagmi and Viem adapters for agreement registry, escrow custody,
                milestone releases, refunds, and dispute resolution.
              </p>
            </div>

            <div className="rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 space-y-2.5">
              <ShieldCheck className="h-5 w-5 text-[#3D5BFF]" />
              <h3 className="text-base font-semibold text-[#14161A]">TapeOut Policy Circuit</h3>
              <p className="text-sm text-[#3A3D44] leading-relaxed">
                Reusable milestone-release policy circuit planned to evaluate encoded agreement
                conditions before the escrow contract enforces payout outcomes.
              </p>
            </div>
          </div>

          <div className="mt-12 rounded-md border border-[#14161A] bg-[#14161A] text-[#F3F2EE] p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="space-y-2">
              <h3 className="text-xl font-semibold">Explore the interactive KOVA workspace</h3>
              <p className="text-sm text-[#B8BCC6] max-w-xl">
                Review demonstration proposals, issue structured counteroffers, submit proof of
                delivery, and inspect milestone escrow releases.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Button variant="cobalt" size="lg" onClick={() => signInDemo('client')}>
                Open Demonstration Workspace
              </Button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="bg-[#14161A] text-[#F3F2EE] border-t border-white/10">
        <div className="max-w-[1200px] mx-auto px-6 py-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div className="space-y-2">
            <KovaLockup variant="reversed" height={22} />
            <p className="text-xs text-[#9CA0AA]">
              Work agreed. Progress proven. Payments protected.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-[#B8BCC6]">
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="hover:text-white cursor-pointer"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => signInDemo('client')}
              className="hover:text-white cursor-pointer"
            >
              Dashboard
            </button>
            <button
              type="button"
              onClick={() => navigate('/proposals')}
              className="hover:text-white cursor-pointer"
            >
              Proposals
            </button>
            <span className="inline-flex items-center gap-1.5 text-[#9CA0AA]">
              <Lock className="h-3 w-3" />
              <span>Initial UI &amp; Architecture Build</span>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
