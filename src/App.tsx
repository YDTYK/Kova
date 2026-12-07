import React, { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider } from 'wagmi';
import { KovaProvider, useKova } from './context/KovaContext';
import { isEmbeddedIframe, isMetaMaskPortError, wagmiConfig } from './services';
import { AgreementsPage } from './pages/AgreementsPage';
import { AuthPage } from './pages/AuthPage';
import { CounterofferPage } from './pages/CounterofferPage';
import { CreateProposalPage } from './pages/CreateProposalPage';
import { DashboardPage } from './pages/DashboardPage';
import { DisputesPage } from './pages/DisputesPage';
import { FindProfessionalsPage } from './pages/FindProfessionalsPage';
import { LandingPage } from './pages/LandingPage';
import { NegotiationHistoryPage } from './pages/NegotiationHistoryPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { ProjectDetailsPage } from './pages/ProjectDetailsPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProposalDetailsPage } from './pages/ProposalDetailsPage';
import { ProposalsPage } from './pages/ProposalsPage';
import { ProviderProfilePage } from './pages/ProviderProfilePage';
import { SettingsPage } from './pages/SettingsPage';
import { TransactionsPage } from './pages/TransactionsPage';

const queryClient = new QueryClient();

function AuthCallbackScreen() {
  const { navigate, dataLoading } = useKova();
  return (
    <div className="min-h-screen bg-[#F3F2EE] flex items-center justify-center p-6">
      <div className="rounded-md border border-[#E2E0DA] bg-[#FBFAF7] p-6 max-w-sm w-full text-center space-y-3">
        <p className="text-sm font-semibold text-[#14161A]">Completing authentication</p>
        <p className="text-xs text-[#6B6E76]">
          {dataLoading
            ? 'Verifying your session and associating pending proposal invitations...'
            : 'Verifying your session with Supabase. If you are not redirected automatically, continue below.'}
        </p>
        <button
          type="button"
          onClick={() => navigate('/dashboard')}
          className="text-xs font-medium text-[#3D5BFF] hover:underline cursor-pointer"
        >
          Continue to Dashboard
        </button>
      </div>
    </div>
  );
}

function KovaRouter() {
  const { currentPath } = useKova();
  const rawPath = currentPath.split('?')[0] || '/';
  const path = rawPath === '/' ? '/' : rawPath.replace(/\/+$/, '');

  if (path === '/') return <LandingPage />;
  if (path === '/login') return <AuthPage initialMode="login" />;
  if (path === '/register') return <AuthPage initialMode="register" />;
  if (path === '/auth/reset-password') return <AuthPage initialMode="reset_password" />;
  if (path === '/auth/callback') return <AuthCallbackScreen />;
  if (path === '/dashboard') return <DashboardPage />;
  if (path === '/professionals') return <FindProfessionalsPage />;
  if (path === '/projects') return <ProjectsPage />;
  if (path === '/proposals') return <ProposalsPage />;
  if (path === '/proposals/new') return <CreateProposalPage />;
  if (path === '/agreements') return <AgreementsPage />;
  if (path === '/transactions') return <TransactionsPage />;
  if (path === '/disputes') return <DisputesPage />;
  if (path === '/profile') return <ProfilePage />;
  if (path === '/notifications') return <NotificationsPage />;
  if (path === '/settings') return <SettingsPage />;

  const professionalMatch = path.match(/^\/professionals\/([^/]+)$/);
  if (professionalMatch) {
    return <ProviderProfilePage providerId={professionalMatch[1]} />;
  }

  const projectMatch = path.match(/^\/projects\/([^/]+)$/);
  if (projectMatch) {
    return <ProjectDetailsPage projectId={projectMatch[1]} />;
  }

  const counterofferMatch = path.match(/^\/proposals\/([^/]+)\/counteroffer$/);
  if (counterofferMatch) {
    return <CounterofferPage proposalId={counterofferMatch[1]} />;
  }

  const historyMatch = path.match(/^\/proposals\/([^/]+)\/history$/);
  if (historyMatch) {
    return <NegotiationHistoryPage proposalId={historyMatch[1]} />;
  }

  const proposalMatch = path.match(/^\/proposals\/([^/]+)$/);
  if (proposalMatch) {
    return <ProposalDetailsPage proposalId={proposalMatch[1]} />;
  }

  return <DashboardPage />;
}

export default function App() {
  useEffect(() => {
    const handleRejection = (event: PromiseRejectionEvent) => {
      if (isMetaMaskPortError(event.reason)) {
        event.preventDefault();
      }
    };
    const handleError = (event: ErrorEvent) => {
      if (
        isMetaMaskPortError(event.error ?? event.message) ||
        (event.filename?.includes('nkbihfbeogaeaoehlefnkodbefgpgknn') &&
          event.message?.includes('Failed to connect to MetaMask'))
      ) {
        event.preventDefault();
      }
    };
    window.addEventListener('unhandledrejection', handleRejection);
    window.addEventListener('error', handleError);
    return () => {
      window.removeEventListener('unhandledrejection', handleRejection);
      window.removeEventListener('error', handleError);
    };
  }, []);

  return (
    <WagmiProvider config={wagmiConfig} reconnectOnMount={!isEmbeddedIframe()}>
      <QueryClientProvider client={queryClient}>
        <KovaProvider>
          <KovaRouter />
        </KovaProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
