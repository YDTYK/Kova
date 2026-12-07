// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title ITapeOutProcessor
 * @notice Official TAP-02 Processor read/evaluate interface documented in
 *         TapeOutProtocol/TAPs/TAPs/TAP-02.md (§6).
 */
interface ITapeOutProcessor {
    function nextId() external view returns (uint256);

    function circuitInfo(uint256 id)
        external
        view
        returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);

    function netlist(uint256 id) external view returns (bytes memory);

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);

    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);
}

/**
 * @title ITapeOutProcessorFactory
 * @notice Official TAP-10 / TapeKit ProcessorFactory read interface
 *         (X Layer Mainnet 196: 0x1f09DAeFA827f02CBb40967cc91b259763760761).
 */
interface ITapeOutProcessorFactory {
    function cpuCount() external view returns (uint256);

    function cpuAt(uint256 index) external view returns (address);

    function isCPU(address cpu) external view returns (bool);
}

/**
 * @title ITapeOutContainerOpener
 * @notice Official TAP-10 / TapeKit ContainerOpener ERC-6551 derivation interface
 *         (X Layer Mainnet 196: 0x536adD8F30f03b69f6fbF29d425A816A0dC50106).
 */
interface ITapeOutContainerOpener {
    function accountOf(address cpu, uint256 id) external view returns (address);

    function isOpened(address cpu, uint256 id) external view returns (bool);
}
