import React from 'react';
import { StatusLabel } from './primitives';
import type {
  AgreementStatus,
  AvailabilityStatus,
  DisputeStatus,
  InvitationStatus,
  MilestoneStatus,
  ProjectStatus,
  ProposalStatus,
  TransactionStatus,
  TransactionType,
} from '../../types/kova';

export function AvailabilityStatusDisplay({ status }: { status: AvailabilityStatus }) {
  switch (status) {
    case 'available':
      return <StatusLabel tone="success" label="Available" />;
    case 'limited':
      return <StatusLabel tone="cobalt" label="Limited Availability" />;
    case 'booked':
      return <StatusLabel tone="warning" label="Currently Booked" />;
    default:
      return <StatusLabel tone="neutral" label="Unavailable" />;
  }
}

export function InvitationStatusDisplay({ status }: { status: InvitationStatus }) {
  switch (status) {
    case 'accepted':
      return <StatusLabel tone="success" label="Accepted" />;
    case 'declined':
      return <StatusLabel tone="danger" label="Declined" />;
    case 'expired':
      return <StatusLabel tone="neutral" label="Expired" />;
    default:
      return <StatusLabel tone="warning" label="Pending" />;
  }
}

export function ProposalStatusDisplay({ status }: { status: ProposalStatus }) {
  switch (status) {
    case 'accepted':
      return <StatusLabel tone="success" label="Accepted" />;
    case 'counteroffered':
      return <StatusLabel tone="cobalt" label="Counteroffered" />;
    case 'pending_review':
      return <StatusLabel tone="warning" label="Pending Review" />;
    case 'declined':
      return <StatusLabel tone="danger" label="Declined" />;
    default:
      return <StatusLabel tone="neutral" label="Draft" />;
  }
}

export function ProjectStatusDisplay({ status }: { status: ProjectStatus }) {
  switch (status) {
    case 'active':
      return <StatusLabel tone="cobalt" label="Active" />;
    case 'completed':
      return <StatusLabel tone="success" label="Completed" />;
    case 'disputed':
      return <StatusLabel tone="danger" label="Disputed" />;
    default:
      return <StatusLabel tone="warning" label="Awaiting Funding" />;
  }
}

export function MilestoneStatusDisplay({ status }: { status: MilestoneStatus }) {
  switch (status) {
    case 'released':
      return <StatusLabel tone="success" label="Released" />;
    case 'approved':
      return <StatusLabel tone="success" label="Approved" />;
    case 'submitted':
      return <StatusLabel tone="cobalt" label="Proof Submitted" />;
    case 'in_progress':
      return <StatusLabel tone="neutral" label="In Progress" />;
    case 'revision_requested':
      return <StatusLabel tone="warning" label="Revision Requested" />;
    case 'disputed':
      return <StatusLabel tone="danger" label="Disputed" />;
    default:
      return <StatusLabel tone="neutral" label="Scheduled" />;
  }
}

export function AgreementStatusDisplay({ status }: { status: AgreementStatus }) {
  switch (status) {
    case 'active':
      return <StatusLabel tone="cobalt" label="Active" />;
    case 'fulfilled':
      return <StatusLabel tone="success" label="Fulfilled" />;
    case 'disputed':
      return <StatusLabel tone="danger" label="Disputed" />;
    case 'terminated':
      return <StatusLabel tone="neutral" label="Terminated" />;
    default:
      return <StatusLabel tone="warning" label="Pending Signature" />;
  }
}

export function DisputeStatusDisplay({ status }: { status: DisputeStatus }) {
  switch (status) {
    case 'open':
      return <StatusLabel tone="danger" label="Open Case" />;
    case 'evidence_review':
      return <StatusLabel tone="warning" label="Evidence Review" />;
    case 'resolved_release':
      return <StatusLabel tone="success" label="Resolved · Released" />;
    case 'resolved_refund':
      return <StatusLabel tone="neutral" label="Resolved · Refunded" />;
    case 'resolved_split':
      return <StatusLabel tone="cobalt" label="Resolved · Split" />;
  }
}

export function TransactionStatusDisplay({ status }: { status: TransactionStatus }) {
  switch (status) {
    case 'settled':
      return <StatusLabel tone="success" label="Settled" />;
    case 'held':
      return <StatusLabel tone="warning" label="Held in Escrow" />;
    default:
      return <StatusLabel tone="neutral" label="Pending" />;
  }
}

export function formatTransactionType(type: TransactionType): string {
  switch (type) {
    case 'escrow_deposit':
      return 'Escrow Deposit';
    case 'milestone_release':
      return 'Milestone Release';
    case 'escrow_refund':
      return 'Escrow Refund';
    case 'dispute_settlement':
      return 'Dispute Settlement';
    default:
      return 'Escrow Entry';
  }
}
