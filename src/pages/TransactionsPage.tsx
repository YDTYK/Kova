import React, { useMemo, useState } from 'react';
import { ExternalLink, ShieldCheck } from 'lucide-react';
import { AppShell } from '../components/layout/AppShell';
import { Card, CardContent } from '../components/ui/card';
import {
  TransactionStatusDisplay,
  formatTransactionType,
} from '../components/ui/status-helpers';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { useKova } from '../context/KovaContext';
import { cn, formatCurrency, formatDate } from '../lib/utils';
import {
  getOkxExplorerTxUrl,
  getXLayerExplorerTxUrl,
  isValidTxHash,
  XLAYER_TESTNET_CHAIN_ID,
} from '../services';
import type { TransactionType } from '../types/kova';

type TxFilter = 'all' | TransactionType;

export function TransactionsPage() {
  const { transactions, projects, navigate } = useKova();
  const [filter, setFilter] = useState<TxFilter>('all');

  const totals = useMemo(() => {
    const ledger = transactions.reduce(
      (acc, tx) => {
        if (tx.type === 'escrow_deposit') acc.deposited += tx.amount;
        if (
          tx.status !== 'held' &&
          (tx.type === 'milestone_release' || tx.type === 'dispute_settlement')
        ) {
          acc.released += tx.amount;
        }
        if (tx.type === 'escrow_refund') acc.refunded += tx.amount;
        if (tx.status === 'held') acc.held += tx.amount;
        return acc;
      },
      { deposited: 0, released: 0, refunded: 0, held: 0 }
    );

    if (projects.length > 0) {
      const fundedFromProjects = projects.reduce((sum, p) => sum + p.escrowFunded, 0);
      const releasedFromProjects = projects.reduce((sum, p) => sum + p.escrowReleased, 0);
      const remainingFromProjects = Math.max(
        0,
        projects.reduce(
          (sum, p) => sum + Math.max(0, p.escrowFunded - p.escrowReleased),
          0
        ) - ledger.refunded
      );
      return {
        deposited: Math.max(fundedFromProjects, ledger.deposited),
        released: Math.max(releasedFromProjects, ledger.released),
        refunded: ledger.refunded,
        held: ledger.held,
        remaining: remainingFromProjects,
      };
    }

    return {
      ...ledger,
      remaining: Math.max(0, ledger.deposited - ledger.released - ledger.refunded),
    };
  }, [transactions, projects]);

  const filtered = useMemo(() => {
    if (filter === 'all') return transactions;
    return transactions.filter((tx) => tx.type === filter);
  }, [transactions, filter]);

  const tabs: Array<{ id: TxFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'escrow_deposit', label: 'Deposits' },
    { id: 'milestone_release', label: 'Releases' },
    { id: 'dispute_settlement', label: 'Disputes' },
    { id: 'escrow_refund', label: 'Refunds' },
  ];

  return (
    <AppShell breadcrumb={['Workspace', 'Transactions']}>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#14161A]">
            Escrow &amp; Transactions
          </h1>
          <p className="mt-1 text-sm text-[#6B6E76]">
            Funded escrow deposits, released milestone payouts, and remaining balances.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card>
            <CardContent className="p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Funded Amount</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#14161A]">
                {formatCurrency(totals.deposited)}
              </p>
              <p className="mt-1 text-xs text-[#6B6E76]">Total deposited into escrow</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Released Payments</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#15803D]">
                {formatCurrency(totals.released)}
              </p>
              <p className="mt-1 text-xs text-[#6B6E76]">Paid out on approved milestones</p>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-5">
              <p className="text-xs font-medium text-[#6B6E76]">Remaining Balance</p>
              <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#3D5BFF]">
                {formatCurrency(totals.remaining)}
              </p>
              <p className="mt-1 text-xs text-[#6B6E76]">
                {totals.held > 0
                  ? `${formatCurrency(totals.held)} currently held in dispute`
                  : 'Held for upcoming milestones'}
              </p>
            </CardContent>
          </Card>
        </div>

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

        <Card>
          {filtered.length === 0 ? (
            <CardContent className="p-10 text-center text-sm text-[#6B6E76]">
              No transactions match this filter.
            </CardContent>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Type</TableHead>
                  <TableHead>Project &amp; Milestone</TableHead>
                  <TableHead>Parties</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Explorer</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((tx) => {
                  const hasTx = isValidTxHash(tx.txHash);
                  const chainId = tx.chainId ?? XLAYER_TESTNET_CHAIN_ID;
                  return (
                    <TableRow key={tx.id}>
                      <TableCell>
                        <p className="text-xs font-medium text-[#14161A]">
                          {formatTransactionType(tx.type)}
                        </p>
                        <p className="font-mono text-[11px] text-[#6B6E76]">
                          {tx.referenceCode}
                        </p>
                      </TableCell>
                      <TableCell>
                        <button
                          type="button"
                          onClick={() => navigate(`/projects/${tx.projectId}`)}
                          className="text-sm font-medium text-[#14161A] hover:text-[#3D5BFF] text-left cursor-pointer"
                        >
                          {tx.projectTitle}
                        </button>
                        {tx.milestoneTitle && (
                          <p className="text-xs text-[#6B6E76]">{tx.milestoneTitle}</p>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-[#3A3D44]">
                        {tx.fromParty} → {tx.toParty}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <TransactionStatusDisplay status={tx.status} />
                          {tx.tapeoutEvalOutput === '0x01' && (
                            <p className="inline-flex items-center gap-1 text-[11px] font-medium text-[#15803D]">
                              <ShieldCheck className="h-3 w-3" />
                              <span>Policy Verified</span>
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs">
                        {hasTx && tx.txHash ? (
                          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                            <a
                              href={getXLayerExplorerTxUrl(tx.txHash, chainId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#3D5BFF] hover:underline"
                            >
                              <span>
                                OKLink ({tx.txHash.slice(0, 6)}…{tx.txHash.slice(-4)})
                              </span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                            <a
                              href={getOkxExplorerTxUrl(tx.txHash, chainId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#6B6E76] hover:text-[#14161A] hover:underline"
                            >
                              <span>OKX</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        ) : (
                          <span className="text-xs text-[#6B6E76]">{tx.settlementRail}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right font-mono font-semibold tabular-nums">
                        {formatCurrency(tx.amount)}
                      </TableCell>
                      <TableCell className="font-mono text-xs tabular-nums text-[#6B6E76]">
                        {formatDate(tx.timestamp)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
