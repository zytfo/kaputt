// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Kaputt public report registry
/// @notice A tamper-proof record of city reports and their status changes. Only the Kaputt
/// agent can write. Anyone can read the events and compute, e.g., how long MA 28 takes.
/// @dev Privacy: no photos, names, contacts or exact coordinates. Only a hash of the report
/// content (to prove it was not altered later) and a coarse geohash (a cell of about 1 km).
/// Times: `at` is the agent's clock (simulated in the demo, so "+7 days" works); `recordedAt`
/// is the block time, which nobody controls. Per report, `at` never goes backwards.
contract KaputtRegistry {
    address public immutable agent;

    struct Report {
        bytes32 contentHash;
        bytes32 status;
        uint64 filedAt;
        uint64 updatedAt;
    }

    mapping(uint256 => Report) public reports;
    uint256 public reportCount;

    event ReportFiled(uint256 indexed id, bytes32 contentHash, bytes32 category,
                      bytes32 department, bytes6 geohash, uint64 at, uint64 recordedAt);
    event StatusChanged(uint256 indexed id, bytes32 status, uint64 at, uint64 recordedAt);

    error NotAgent();
    error AlreadyFiled(uint256 id);
    error NotFiled(uint256 id);
    error TimeWentBack(uint256 id);

    constructor() {
        agent = msg.sender;
    }

    modifier onlyAgent() {
        if (msg.sender != agent) revert NotAgent();
        _;
    }

    /// @notice Record a new report. A report can be filed once; its hash can never change.
    function fileReport(uint256 id, bytes32 contentHash, bytes32 category, bytes32 department,
                        bytes6 geohash, bytes32 status, uint64 at) external onlyAgent {
        if (reports[id].filedAt != 0) revert AlreadyFiled(id);
        uint64 recordedAt = uint64(block.timestamp);
        reports[id] = Report(contentHash, status, at, at);
        reportCount += 1;
        emit ReportFiled(id, contentHash, category, department, geohash, at, recordedAt);
        emit StatusChanged(id, status, at, recordedAt);
    }

    /// @notice Record a status change (routed, in_progress, resolved, verified, rejected).
    function setStatus(uint256 id, bytes32 status, uint64 at) external onlyAgent {
        Report storage r = reports[id];
        if (r.filedAt == 0) revert NotFiled(id);
        if (at < r.updatedAt) revert TimeWentBack(id);
        r.status = status;
        r.updatedAt = at;
        emit StatusChanged(id, status, at, uint64(block.timestamp));
    }
}
