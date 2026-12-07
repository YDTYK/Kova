// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ITapeOutProcessor} from "./ITapeOutProcessor.sol";

/**
 * @title TapeOutPolicyCircuit
 * @notice TAP-02 conforming on-chain boolean netlist evaluator for X Layer.
 * @dev Implements exact TAP-02 signal numbering and LSB-first bit packing:
 *      - Signal 0 = constant 0
 *      - Signal 1 = constant 1
 *      - Signals 2 .. 2 + nIn - 1 = circuit inputs
 *      - Signals 2 + nIn .. = element outputs in record order
 *      - Opcode 0x00: NAND(a:u24, b:u24) (7 bytes, big-endian signal indices)
 *      - Opcode 0x01: LATCH(d:u24) (4 bytes, big-endian signal index)
 *      Circuit #1 is pre-registered as KOVA's 4-input Milestone Release Policy Gate:
 *        in[0] = agreementActive
 *        in[1] = milestoneFunded
 *        in[2] = deliverableApproved
 *        in[3] = disputeFree
 *        out[0] = ((in[0] & in[1]) & (in[2] & in[3]))
 */
contract TapeOutPolicyCircuit is ITapeOutProcessor {
    struct CircuitRecord {
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 gateCount;
        bytes netlistData;
        bool exists;
    }

    uint256 private _nextCircuitId = 1;
    mapping(uint256 => CircuitRecord) private _circuits;

    event CircuitRegistered(
        uint256 indexed circuitId,
        uint32 nIn,
        uint32 nOut,
        uint32 nState,
        uint32 gateCount
    );

    constructor() {
        // Compile the default 4-input AND gate purely from 6 TAP-02 NAND (0x00) opcodes:
        // Signals: 0=const0, 1=const1, 2=in0, 3=in1, 4=in2, 5=in3
        //  sig 6:  NAND(2, 3)  => !(in0 & in1)
        //  sig 7:  NAND(6, 6)  => in0 & in1
        //  sig 8:  NAND(4, 5)  => !(in2 & in3)
        //  sig 9:  NAND(8, 8)  => in2 & in3
        //  sig 10: NAND(7, 9)  => !((in0 & in1) & (in2 & in3))
        //  sig 11: NAND(10,10) => (in0 & in1) & (in2 & in3)
        bytes memory policyNetlist = abi.encodePacked(
            _encodeNand(2, 3),
            _encodeNand(6, 6),
            _encodeNand(4, 5),
            _encodeNand(8, 8),
            _encodeNand(7, 9),
            _encodeNand(10, 10)
        );
        _registerCircuit(policyNetlist, 4, 1);
    }

    function nextId() external view override returns (uint256) {
        return _nextCircuitId;
    }

    function circuitInfo(uint256 id)
        external
        view
        override
        returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)
    {
        CircuitRecord storage rec = _circuits[id];
        require(rec.exists, "no circuit");
        return (rec.nIn, rec.nOut, rec.nState, rec.gateCount);
    }

    function netlist(uint256 id) external view override returns (bytes memory) {
        CircuitRecord storage rec = _circuits[id];
        require(rec.exists, "no circuit");
        return rec.netlistData;
    }

    function registerPolicyCircuit(bytes calldata netlistData, uint32 nIn, uint32 nOut)
        external
        returns (uint256 id)
    {
        return _registerCircuit(netlistData, nIn, nOut);
    }

    function eval(uint256 id, bytes calldata inputs)
        external
        view
        override
        returns (bytes memory outputs)
    {
        CircuitRecord storage rec = _circuits[id];
        require(rec.exists, "no circuit");
        require(rec.nState == 0, "has latch: use step");
        (, outputs) = _evaluateNetlist(rec.netlistData, rec.nIn, rec.nOut, rec.nState, "", inputs);
    }

    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        override
        returns (bytes memory newState, bytes memory outputs)
    {
        CircuitRecord storage rec = _circuits[id];
        require(rec.exists, "no circuit");
        return _evaluateNetlist(rec.netlistData, rec.nIn, rec.nOut, rec.nState, state, inputs);
    }

    function _registerCircuit(bytes memory data, uint32 nIn, uint32 nOut)
        internal
        returns (uint256 id)
    {
        require(nOut > 0, "no outputs");
        require(nIn <= 65536 && nOut <= 65536, "too many pins");

        (uint32 nState, uint32 gateCount, uint256 totalSignals) = _validateNetlist(data, nIn);
        require(2 + uint256(nIn) + uint256(nOut) <= totalSignals, "too few signals for outputs");

        id = _nextCircuitId++;
        _circuits[id] = CircuitRecord({
            nIn: nIn,
            nOut: nOut,
            nState: nState,
            gateCount: gateCount,
            netlistData: data,
            exists: true
        });

        emit CircuitRegistered(id, nIn, nOut, nState, gateCount);
    }

    function _validateNetlist(bytes memory data, uint32 nIn)
        internal
        pure
        returns (uint32 nState, uint32 gateCount, uint256 totalSignals)
    {
        uint256 cursor = 0;
        totalSignals = 2 + uint256(nIn);
        uint256 len = data.length;

        // First pass: count signals and validate NAND backward references & opcodes
        uint256[] memory latchTargets = new uint256[](len / 4);
        uint256 latchCount = 0;

        while (cursor < len) {
            uint8 opcode = uint8(data[cursor]);
            if (opcode == 0x00) {
                require(cursor + 7 <= len, "truncated nand");
                uint24 a = _readU24(data, cursor + 1);
                uint24 b = _readU24(data, cursor + 4);
                require(uint256(a) < totalSignals && uint256(b) < totalSignals, "NAND: future signal");
                totalSignals += 1;
                gateCount += 1;
                cursor += 7;
            } else if (opcode == 0x01) {
                require(cursor + 4 <= len, "truncated latch");
                uint24 d = _readU24(data, cursor + 1);
                latchTargets[latchCount++] = uint256(d);
                totalSignals += 1;
                gateCount += 1;
                nState += 1;
                cursor += 4;
            } else {
                revert("bad opcode");
            }
        }

        // LATCH d may refer forward up to totalSignals - 1 (TAP-02 §3 condition 5)
        for (uint256 i = 0; i < latchCount; i++) {
            require(latchTargets[i] < totalSignals, "LATCH d out of range");
        }
    }

    function _evaluateNetlist(
        bytes memory data,
        uint32 nIn,
        uint32 nOut,
        uint32 nState,
        bytes memory state,
        bytes memory inputs
    ) internal pure returns (bytes memory newState, bytes memory outputs) {
        uint256 elemCount = 0;
        uint256 cursor = 0;
        uint256 len = data.length;
        while (cursor < len) {
            uint8 opcode = uint8(data[cursor]);
            cursor += (opcode == 0x00 ? 7 : 4);
            elemCount++;
        }

        uint256 totalSignals = 2 + uint256(nIn) + elemCount;
        bool[] memory sig = new bool[](totalSignals);
        sig[0] = false;
        sig[1] = true;

        for (uint256 i = 0; i < nIn; i++) {
            sig[2 + i] = _readBit(inputs, i);
        }

        uint256[] memory latchSignalIdx = new uint256[](nState);
        uint24[] memory latchDIdx = new uint24[](nState);

        cursor = 0;
        uint256 nextSig = 2 + uint256(nIn);
        uint256 latchCursor = 0;

        while (cursor < len) {
            uint8 opcode = uint8(data[cursor]);
            if (opcode == 0x00) {
                uint24 a = _readU24(data, cursor + 1);
                uint24 b = _readU24(data, cursor + 4);
                sig[nextSig] = !(sig[a] && sig[b]);
                nextSig++;
                cursor += 7;
            } else {
                uint24 d = _readU24(data, cursor + 1);
                sig[nextSig] = _readBit(state, latchCursor);
                latchSignalIdx[latchCursor] = latchCursor;
                latchDIdx[latchCursor] = d;
                latchCursor++;
                nextSig++;
                cursor += 4;
            }
        }

        newState = new bytes((uint256(nState) + 7) / 8);
        for (uint256 l = 0; l < nState; l++) {
            if (sig[latchDIdx[l]]) {
                _setBit(newState, latchSignalIdx[l]);
            }
        }

        outputs = new bytes((uint256(nOut) + 7) / 8);
        uint256 outStart = totalSignals - uint256(nOut);
        for (uint256 o = 0; o < nOut; o++) {
            if (sig[outStart + o]) {
                _setBit(outputs, o);
            }
        }
    }

    function _encodeNand(uint24 a, uint24 b) private pure returns (bytes memory) {
        return abi.encodePacked(uint8(0x00), a, b);
    }

    function _readU24(bytes memory data, uint256 offset) private pure returns (uint24) {
        return (uint24(uint8(data[offset])) << 16)
            | (uint24(uint8(data[offset + 1])) << 8)
            | uint24(uint8(data[offset + 2]));
    }

    function _readBit(bytes memory packed, uint256 bitIdx) private pure returns (bool) {
        uint256 byteIdx = bitIdx / 8;
        if (byteIdx >= packed.length) return false;
        return (uint8(packed[byteIdx]) & uint8(1 << (bitIdx % 8))) != 0;
    }

    function _setBit(bytes memory packed, uint256 bitIdx) private pure {
        uint256 byteIdx = bitIdx / 8;
        packed[byteIdx] = bytes1(uint8(packed[byteIdx]) | uint8(1 << (bitIdx % 8)));
    }
}
