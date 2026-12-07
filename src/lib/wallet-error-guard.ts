import { isMetaMaskPortError } from '../services/xlayer';

let installed = false;

/**
 * Registers early window listeners (prior to Wagmi / React mount) so external
 * Chrome extension inpage.js background-port failures (common inside embedded
 * preview iframes) do not surface as uncaught runtime crashes. User-initiated
 * wallet connections still catch and display actionable guidance in the UI.
 */
export function installWalletPortErrorGuard(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener(
    'unhandledrejection',
    (event: PromiseRejectionEvent) => {
      if (isMetaMaskPortError(event.reason)) {
        event.preventDefault();
      }
    },
    true
  );

  window.addEventListener(
    'error',
    (event: ErrorEvent) => {
      if (
        isMetaMaskPortError(event.error ?? event.message) ||
        (event.filename?.includes('nkbihfbeogaeaoehlefnkodbefgpgknn') &&
          event.message?.includes('Failed to connect to MetaMask'))
      ) {
        event.preventDefault();
      }
    },
    true
  );
}

installWalletPortErrorGuard();
