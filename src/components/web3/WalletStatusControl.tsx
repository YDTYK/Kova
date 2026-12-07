import React, { useEffect, useRef, useState } from 'react';
import { Wallet, ArrowRightLeft, LogOut, ExternalLink } from 'lucide-react';
import {
  useAccount,
  useBalance,
  useConnect,
  useDisconnect,
  useSwitchChain,
  type Connector,
} from 'wagmi';
import { formatEther } from 'viem';
import {
  dedupeAndOrderConnectors,
  formatWalletConnectionError,
  isEmbeddedIframe,
  isMetaMaskPortError,
  XLAYER_TESTNET_CHAIN_ID,
} from '../../services';
import { cn } from '../../lib/utils';

function shortenAddress(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function WalletStatusControl() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connectAsync, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync, isPending: isSwitching } = useSwitchChain();
  const { data: balanceData } = useBalance({
    address,
    chainId: XLAYER_TESTNET_CHAIN_ID,
    query: { enabled: Boolean(address) },
  });

  const [menuOpen, setMenuOpen] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [showIframeLink, setShowIframeLink] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node | null)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const isOnTestnet = chainId === XLAYER_TESTNET_CHAIN_ID;
  const uniqueConnectors = dedupeAndOrderConnectors(connectors);
  const primaryConnector = uniqueConnectors[0];
  const displayError = connectError ?? (error ? formatWalletConnectionError(error) : null);

  const handleConnectConnector = async (connector: Connector) => {
    setConnectError(null);
    setShowIframeLink(false);
    try {
      const result = await connectAsync({ connector });
      setMenuOpen(false);
      if (result.chainId !== XLAYER_TESTNET_CHAIN_ID) {
        try {
          await switchChainAsync({ chainId: XLAYER_TESTNET_CHAIN_ID });
        } catch (switchErr) {
          setConnectError(formatWalletConnectionError(switchErr));
        }
      }
    } catch (err) {
      setConnectError(formatWalletConnectionError(err));
      setShowIframeLink(isEmbeddedIframe() && isMetaMaskPortError(err));
      setMenuOpen(true);
    }
  };

  const handleSwitchToTestnet = async () => {
    setConnectError(null);
    setShowIframeLink(false);
    try {
      await switchChainAsync({ chainId: XLAYER_TESTNET_CHAIN_ID });
      setMenuOpen(false);
    } catch (err) {
      setConnectError(formatWalletConnectionError(err));
      setShowIframeLink(isEmbeddedIframe() && isMetaMaskPortError(err));
    }
  };

  if (!isConnected || !address) {
    return (
      <div ref={containerRef} className="relative">
        <button
          type="button"
          onClick={() => {
            setConnectError(null);
            if (uniqueConnectors.length === 1 && primaryConnector) {
              void handleConnectConnector(primaryConnector);
            } else {
              setMenuOpen((o) => !o);
            }
          }}
          disabled={isPending}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#E2E0DA] bg-white px-2.5 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
        >
          <Wallet className="h-3.5 w-3.5 text-[#3D5BFF] shrink-0" />
          <span>{isPending ? 'Connecting...' : 'Connect Wallet'}</span>
        </button>

        {menuOpen && (
          <div className="absolute right-0 mt-2 w-72 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] shadow-lg z-40 p-2 space-y-1">
            <p className="px-2 py-1 text-[11px] font-medium text-[#6B6E76]">
              Select Wallet (X Layer Testnet)
            </p>
            {uniqueConnectors.map((c) => (
              <button
                key={c.uid}
                type="button"
                disabled={isPending}
                onClick={() => {
                  void handleConnectConnector(c);
                }}
                className="flex w-full items-center justify-between rounded px-3 py-2 text-xs font-medium text-[#14161A] hover:bg-[#F3F2EE] cursor-pointer disabled:opacity-60"
              >
                <span>{c.name}</span>
                <span className="font-mono text-[10px] text-[#6B6E76]">
                  {c.id.includes('.') ? 'Detected' : 'Browser'}
                </span>
              </button>
            ))}
            {displayError && (
              <div role="alert" className="mx-1 mt-1 rounded border border-[#991B1B]/25 bg-[#FEE2E2]/50 px-2.5 py-2 text-[11px] text-[#991B1B] space-y-1.5">
                <p>{displayError}</p>
                {showIframeLink && typeof window !== 'undefined' && (
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[#3D5BFF] hover:underline"
                  >
                    <span>Open KOVA in new browser tab</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}
            {!displayError && isEmbeddedIframe() && typeof window !== 'undefined' && (
              <div className="mx-1 mt-1 border-t border-[#E2E0DA] pt-1.5 px-1 text-[11px] text-[#6B6E76]">
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-[#3D5BFF] hover:underline"
                >
                  <span>Open in new tab for wallet extensions</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={containerRef} className="relative flex items-center gap-1.5">
      {!isOnTestnet && (
        <button
          type="button"
          disabled={isSwitching}
          onClick={() => {
            void handleSwitchToTestnet();
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#FEF3C7]/70 px-2.5 text-xs font-medium text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer whitespace-nowrap"
        >
          <ArrowRightLeft className="h-3.5 w-3.5" />
          <span>{isSwitching ? 'Switching...' : 'Switch Network'}</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => setMenuOpen((o) => !o)}
        aria-expanded={menuOpen}
        aria-label="Connected X Layer wallet"
        className={cn(
          'inline-flex h-9 items-center gap-2 rounded-md border px-2.5 text-xs font-medium cursor-pointer whitespace-nowrap transition-colors',
          isOnTestnet
            ? 'border-[#15803D]/30 bg-[#DCFCE7]/35 text-[#14161A]'
            : 'border-[#E2E0DA] bg-white text-[#14161A]'
        )}
      >
        <span
          className={cn(
            'h-2 w-2 rounded-[2px]',
            isOnTestnet ? 'bg-[#15803D]' : 'bg-[#B45309]'
          )}
        />
        <span className="font-mono">{shortenAddress(address)}</span>
        {balanceData && (
          <span className="hidden xl:inline font-mono text-[11px] text-[#6B6E76]">
            {Number(formatEther(balanceData.value)).toFixed(3)} OKB
          </span>
        )}
      </button>

      {menuOpen && (
        <div className="absolute right-0 top-11 w-64 rounded-md border border-[#E2E0DA] bg-[#FBFAF7] shadow-lg z-40 p-3 space-y-2.5">
          <div className="space-y-1 border-b border-[#E2E0DA] pb-2">
            <p className="text-[11px] text-[#6B6E76]">Connected Wallet</p>
            <p className="font-mono text-xs font-medium text-[#14161A] break-all">{address}</p>
            <p className="text-[11px] text-[#6B6E76]">
              Network:{' '}
              <span className="font-medium text-[#14161A]">
                {isOnTestnet ? 'X Layer Testnet (1952)' : `Chain ${chainId ?? 'Unknown'}`}
              </span>
            </p>
            {balanceData && (
              <p className="font-mono text-[11px] text-[#14161A]">
                Balance: {Number(formatEther(balanceData.value)).toFixed(4)} OKB
              </p>
            )}
          </div>
          {!isOnTestnet && (
            <button
              type="button"
              onClick={() => {
                void handleSwitchToTestnet();
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-xs font-medium text-[#3D5BFF] hover:bg-[#F3F2EE] cursor-pointer"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              <span>Switch to X Layer Testnet</span>
            </button>
          )}
          {displayError && (
            <p role="alert" className="text-[11px] text-[#991B1B]">
              {displayError}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setMenuOpen(false);
              setConnectError(null);
              disconnect();
            }}
            className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-xs font-medium text-[#991B1B] hover:bg-[#F3F2EE] cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Disconnect Wallet</span>
          </button>
        </div>
      )}
    </div>
  );
}
