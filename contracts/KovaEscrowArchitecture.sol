// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title KovaEscrowArchitecture
 * @notice Shared domain types for KOVA Agreement Registry, Programmable Escrow,
 *         Milestone Release, and Dispute Settlement on X Layer.
 */
abstract contract KovaEscrowArchitecture {
    enum AgreementLifecycle {
        Proposed,
        Active,
        Disputed,
        Completed,
        Refunded
    }

    enum DisputeOutcome {
        ReleaseToProvider,
        RefundToClient,
        Split
    }

    struct MilestoneAllocation {
        uint256 amount;
        uint64 dueTimestamp;
        bool submitted;
        bool approved;
        bool released;
        bool disputed;
        bytes32 verificationHash;
        string artifactUri;
        string revisionNote;
    }
}
