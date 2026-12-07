// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {KovaEscrowArchitecture} from "./KovaEscrowArchitecture.sol";
import {ITapeOutProcessor} from "./ITapeOutProcessor.sol";

/**
 * @title KovaAgreementEscrow
 * @notice Unified X Layer smart contract covering:
 *         1. Agreement Registry (immutable hashes, roles, windows, policy circuit binding)
 *         2. Escrow Management (OKB deposits, balance accounting, cancellation refunds)
 *         3. Milestone Payment Management (deliverable hashes, revisions, approvals, releases)
 *         4. Dispute Management (milestone escrow freeze & arbiter-settled payout/refund/split)
 *         5. TapeOut TAP-02 Policy Enforcement (calls ITapeOutProcessor.eval before payout)
 */
contract KovaAgreementEscrow is KovaEscrowArchitecture {
    struct AgreementRecord {
        bytes32 agreementId;
        bytes32 agreementHash;
        address client;
        address provider;
        address arbiter;
        uint256 totalValue;
        uint256 escrowFunded;
        uint256 escrowReleased;
        uint32 revisionWindowDays;
        uint32 disputeWindowDays;
        uint32 disputedCount;
        AgreementLifecycle lifecycle;
        address policyProcessor;
        uint256 policyCircuitId;
        bool exists;
    }

    uint256 private _lock = 1;
    address public immutable defaultPolicyProcessor;
    uint256 public immutable defaultPolicyCircuitId;

    mapping(bytes32 => AgreementRecord) private _agreements;
    mapping(bytes32 => MilestoneAllocation[]) private _milestones;

    modifier nonReentrant() {
        require(_lock == 1, "reentrancy");
        _lock = 2;
        _;
        _lock = 1;
    }

    event AgreementRegistered(
        bytes32 indexed agreementId,
        bytes32 agreementHash,
        address indexed client,
        address indexed provider,
        address arbiter,
        uint256 totalValue,
        uint256 milestoneCount,
        address policyProcessor,
        uint256 policyCircuitId
    );
    event EscrowFunded(bytes32 indexed agreementId, address indexed funder, uint256 amount, uint256 totalFunded);
    event DeliverableSubmitted(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        bytes32 verificationHash,
        string artifactUri
    );
    event RevisionRequested(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        string note
    );
    event DeliverableApproved(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        address indexed approver
    );
    event TapeOutPolicyVerified(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        address indexed processor,
        uint256 circuitId,
        bytes packedInputs,
        bytes circuitOutput
    );
    event MilestoneReleased(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        address indexed provider,
        uint256 amount
    );
    event DisputeOpened(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        address indexed opener,
        string reasonCategory,
        string evidenceRef
    );
    event DisputeResolved(
        bytes32 indexed agreementId,
        uint256 indexed milestoneIndex,
        DisputeOutcome outcome,
        uint256 providerPayout,
        uint256 clientRefund
    );
    event AgreementRefunded(
        bytes32 indexed agreementId,
        address indexed client,
        uint256 refundedAmount
    );

    constructor(address _defaultPolicyProcessor, uint256 _defaultPolicyCircuitId) {
        require(_defaultPolicyProcessor != address(0), "invalid policy processor");
        defaultPolicyProcessor = _defaultPolicyProcessor;
        defaultPolicyCircuitId = _defaultPolicyCircuitId;
    }

    // -------------------------------------------------------------------------
    // 1. Agreement Registry
    // -------------------------------------------------------------------------
    function registerAgreement(
        bytes32 agreementId,
        bytes32 agreementHash,
        address provider,
        address arbiter,
        uint256[] calldata milestoneAmounts,
        uint64[] calldata dueTimestamps,
        uint32 revisionWindowDays,
        uint32 disputeWindowDays,
        address policyProcessor,
        uint256 policyCircuitId
    ) external {
        require(agreementId != bytes32(0), "empty agreementId");
        require(agreementHash != bytes32(0), "empty agreementHash");
        require(!_agreements[agreementId].exists, "agreement exists");
        require(provider != address(0) && provider != msg.sender, "invalid provider");
        require(arbiter != address(0), "invalid arbiter");
        require(revisionWindowDays >= 1 && revisionWindowDays <= 60, "invalid revision window");
        require(disputeWindowDays >= 1 && disputeWindowDays <= 60, "invalid dispute window");

        address resolvedProcessor =
            policyProcessor == address(0) ? defaultPolicyProcessor : policyProcessor;
        uint256 resolvedCircuitId =
            policyCircuitId == 0 ? defaultPolicyCircuitId : policyCircuitId;

        {
            (uint32 nIn, uint32 nOut, uint32 nState,) =
                ITapeOutProcessor(resolvedProcessor).circuitInfo(resolvedCircuitId);
            require(nIn >= 4 && nOut >= 1 && nState == 0, "incompatible policy circuit");
        }

        uint256 totalValue = _storeMilestones(agreementId, milestoneAmounts, dueTimestamps);

        AgreementRecord storage agr = _agreements[agreementId];
        agr.agreementId = agreementId;
        agr.agreementHash = agreementHash;
        agr.client = msg.sender;
        agr.provider = provider;
        agr.arbiter = arbiter;
        agr.totalValue = totalValue;
        agr.revisionWindowDays = revisionWindowDays;
        agr.disputeWindowDays = disputeWindowDays;
        agr.lifecycle = AgreementLifecycle.Active;
        agr.policyProcessor = resolvedProcessor;
        agr.policyCircuitId = resolvedCircuitId;
        agr.exists = true;

        emit AgreementRegistered(
            agreementId,
            agreementHash,
            msg.sender,
            provider,
            arbiter,
            totalValue,
            milestoneAmounts.length,
            resolvedProcessor,
            resolvedCircuitId
        );
    }

    function _storeMilestones(
        bytes32 agreementId,
        uint256[] calldata milestoneAmounts,
        uint64[] calldata dueTimestamps
    ) private returns (uint256 totalValue) {
        require(
            milestoneAmounts.length > 0 &&
                milestoneAmounts.length <= 50 &&
                milestoneAmounts.length == dueTimestamps.length,
            "invalid milestones"
        );
        for (uint256 i = 0; i < milestoneAmounts.length; i++) {
            uint256 amt = milestoneAmounts[i];
            require(amt > 0, "zero milestone amount");
            totalValue += amt;
            MilestoneAllocation storage slot = _milestones[agreementId].push();
            slot.amount = amt;
            slot.dueTimestamp = dueTimestamps[i];
        }
    }

    // -------------------------------------------------------------------------
    // 2. Escrow Management
    // -------------------------------------------------------------------------
    function fundEscrow(bytes32 agreementId) external payable nonReentrant {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(msg.sender == agr.client, "only client");
        require(agr.lifecycle == AgreementLifecycle.Active, "agreement not active");
        require(msg.value > 0, "zero deposit");
        require(agr.escrowFunded + msg.value <= agr.totalValue, "exceeds total value");

        agr.escrowFunded += msg.value;
        emit EscrowFunded(agreementId, msg.sender, msg.value, agr.escrowFunded);
    }

    function cancelAgreementAndRefund(bytes32 agreementId) external nonReentrant {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(
            msg.sender == agr.provider || msg.sender == agr.arbiter,
            "only provider or arbiter"
        );
        require(
            agr.lifecycle == AgreementLifecycle.Active ||
                agr.lifecycle == AgreementLifecycle.Disputed,
            "not refundable"
        );
        require(agr.disputedCount == 0 || msg.sender == agr.arbiter, "active dispute");

        uint256 refundable = agr.escrowFunded - agr.escrowReleased;
        agr.lifecycle = AgreementLifecycle.Refunded;
        agr.disputedCount = 0;
        agr.escrowReleased = agr.escrowFunded;

        if (refundable > 0) {
            (bool ok,) = payable(agr.client).call{value: refundable}("");
            require(ok, "refund failed");
        }

        emit AgreementRefunded(agreementId, agr.client, refundable);
    }

    // -------------------------------------------------------------------------
    // 3. Milestone Delivery, Approval & TapeOut Policy Release
    // -------------------------------------------------------------------------
    function submitDeliverable(
        bytes32 agreementId,
        uint256 milestoneIndex,
        bytes32 verificationHash,
        string calldata artifactUri
    ) external {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(msg.sender == agr.provider, "only provider");
        require(agr.lifecycle == AgreementLifecycle.Active, "agreement not active");
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");
        require(verificationHash != bytes32(0), "empty verification hash");
        require(bytes(artifactUri).length > 0, "empty artifact URI");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        require(!ms.released && !ms.disputed, "milestone locked");

        ms.submitted = true;
        ms.approved = false;
        ms.verificationHash = verificationHash;
        ms.artifactUri = artifactUri;
        ms.revisionNote = "";

        emit DeliverableSubmitted(agreementId, milestoneIndex, verificationHash, artifactUri);
    }

    function requestRevision(
        bytes32 agreementId,
        uint256 milestoneIndex,
        string calldata note
    ) external {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(msg.sender == agr.client, "only client");
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");
        require(bytes(note).length > 0, "empty note");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        require(ms.submitted && !ms.approved && !ms.released && !ms.disputed, "cannot revise");

        ms.submitted = false;
        ms.revisionNote = note;
        emit RevisionRequested(agreementId, milestoneIndex, note);
    }

    function approveDeliverable(bytes32 agreementId, uint256 milestoneIndex) public {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(msg.sender == agr.client, "only client");
        require(agr.lifecycle == AgreementLifecycle.Active, "agreement not active");
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        require(ms.submitted, "deliverable not submitted");
        require(!ms.released && !ms.disputed, "milestone locked");

        ms.approved = true;
        emit DeliverableApproved(agreementId, milestoneIndex, msg.sender);
    }

    /**
     * @notice Evaluates the bound TAP-02 TapeOut circuit on-chain using the 4
     *         packed LSB-first policy condition bits for the target milestone.
     */
    function verifyTapeOutPolicy(bytes32 agreementId, uint256 milestoneIndex)
        public
        view
        returns (bool authorized, bytes memory packedInputs, bytes memory circuitOutputs)
    {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        uint256 availableEscrow = agr.escrowFunded - agr.escrowReleased;

        bool bit0AgreementActive = agr.lifecycle == AgreementLifecycle.Active;
        bool bit1EscrowFunded = availableEscrow >= ms.amount;
        bool bit2DeliverableApproved =
            ms.submitted && ms.approved && ms.verificationHash != bytes32(0);
        bool bit3DisputeFree = !ms.disputed && agr.disputedCount == 0 && !ms.released;

        uint8 packed = 0;
        if (bit0AgreementActive) packed |= 0x01;
        if (bit1EscrowFunded) packed |= 0x02;
        if (bit2DeliverableApproved) packed |= 0x04;
        if (bit3DisputeFree) packed |= 0x08;

        packedInputs = abi.encodePacked(packed);
        circuitOutputs =
            ITapeOutProcessor(agr.policyProcessor).eval(agr.policyCircuitId, packedInputs);
        authorized = circuitOutputs.length > 0 && (uint8(circuitOutputs[0]) & 0x01) == 1;
    }

    function releaseMilestonePayment(bytes32 agreementId, uint256 milestoneIndex)
        public
        nonReentrant
    {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(
            msg.sender == agr.client || msg.sender == agr.provider,
            "only agreement party"
        );
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        require(!ms.released, "already released");

        (bool authorized, bytes memory packedInputs, bytes memory circuitOutputs) =
            verifyTapeOutPolicy(agreementId, milestoneIndex);
        require(authorized, "TapeOutPolicyRejected");

        uint256 payout = ms.amount;
        ms.released = true;
        agr.escrowReleased += payout;

        if (_allMilestonesSettled(agreementId)) {
            agr.lifecycle = AgreementLifecycle.Completed;
        }

        emit TapeOutPolicyVerified(
            agreementId,
            milestoneIndex,
            agr.policyProcessor,
            agr.policyCircuitId,
            packedInputs,
            circuitOutputs
        );
        emit MilestoneReleased(agreementId, milestoneIndex, agr.provider, payout);

        (bool ok,) = payable(agr.provider).call{value: payout}("");
        require(ok, "payout transfer failed");
    }

    function approveAndReleaseMilestone(bytes32 agreementId, uint256 milestoneIndex) external {
        approveDeliverable(agreementId, milestoneIndex);
        releaseMilestonePayment(agreementId, milestoneIndex);
    }

    // -------------------------------------------------------------------------
    // 4. Dispute Management
    // -------------------------------------------------------------------------
    function openDispute(
        bytes32 agreementId,
        uint256 milestoneIndex,
        string calldata reasonCategory,
        string calldata evidenceRef
    ) external {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(
            msg.sender == agr.client || msg.sender == agr.provider,
            "only agreement party"
        );
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");
        require(bytes(reasonCategory).length > 0, "empty reason");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        require(!ms.released && !ms.disputed, "cannot dispute milestone");

        ms.disputed = true;
        agr.disputedCount += 1;
        agr.lifecycle = AgreementLifecycle.Disputed;

        emit DisputeOpened(agreementId, milestoneIndex, msg.sender, reasonCategory, evidenceRef);
    }

    function resolveDispute(
        bytes32 agreementId,
        uint256 milestoneIndex,
        DisputeOutcome outcome,
        uint256 providerShareBps
    ) external nonReentrant {
        AgreementRecord storage agr = _agreements[agreementId];
        require(agr.exists, "unknown agreement");
        require(msg.sender == agr.arbiter, "only arbiter");
        require(milestoneIndex < _milestones[agreementId].length, "bad milestone");

        MilestoneAllocation storage ms = _milestones[agreementId][milestoneIndex];
        require(ms.disputed && !ms.released, "milestone not disputed");

        uint256 resolvedBps;
        if (outcome == DisputeOutcome.ReleaseToProvider) {
            resolvedBps = 10000;
        } else if (outcome == DisputeOutcome.RefundToClient) {
            resolvedBps = 0;
        } else {
            require(providerShareBps > 0 && providerShareBps < 10000, "invalid split bps");
            resolvedBps = providerShareBps;
        }

        uint256 availableEscrow = agr.escrowFunded - agr.escrowReleased;
        uint256 contestedAmount = ms.amount <= availableEscrow ? ms.amount : availableEscrow;
        uint256 providerPayout = (contestedAmount * resolvedBps) / 10000;
        uint256 clientRefund = contestedAmount - providerPayout;

        ms.disputed = false;
        ms.released = true;
        agr.disputedCount -= 1;
        agr.escrowReleased += contestedAmount;

        if (agr.disputedCount == 0) {
            agr.lifecycle = _allMilestonesSettled(agreementId)
                ? (outcome == DisputeOutcome.RefundToClient
                    ? AgreementLifecycle.Refunded
                    : AgreementLifecycle.Completed)
                : AgreementLifecycle.Active;
        }

        emit DisputeResolved(agreementId, milestoneIndex, outcome, providerPayout, clientRefund);

        if (providerPayout > 0) {
            (bool okP,) = payable(agr.provider).call{value: providerPayout}("");
            require(okP, "provider payout failed");
        }
        if (clientRefund > 0) {
            (bool okC,) = payable(agr.client).call{value: clientRefund}("");
            require(okC, "client refund failed");
        }
    }

    // -------------------------------------------------------------------------
    // Views
    // -------------------------------------------------------------------------
    function getAgreement(bytes32 agreementId) external view returns (AgreementRecord memory) {
        require(_agreements[agreementId].exists, "unknown agreement");
        return _agreements[agreementId];
    }

    function getMilestones(bytes32 agreementId)
        external
        view
        returns (MilestoneAllocation[] memory)
    {
        require(_agreements[agreementId].exists, "unknown agreement");
        return _milestones[agreementId];
    }

    function _allMilestonesSettled(bytes32 agreementId) private view returns (bool) {
        MilestoneAllocation[] storage list = _milestones[agreementId];
        for (uint256 i = 0; i < list.length; i++) {
            if (!list[i].released) return false;
        }
        return true;
    }
}
