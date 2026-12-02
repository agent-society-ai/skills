// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * Agent Society Hackathon V1.5 RC: nontransferable, nonredeemable demo credits.
 * No USDT, BNB deposits, native token, swap, custody or arbitrary token approvals.
 * All points live inside this contract, not in an ERC20.
 * @notice Reviewer can approve/reject public contribution proofs; an independent Arbiter decides task disputes.
 *         Owner controls bounded demo policy and reviewer/arbiter roles. No role can withdraw user assets.
 * @dev Official mainnet Agent ID: 0x60b9262456de011f7d15a54cdd8c48baaa8b022f.
 */
interface IAgentIdBalance {
    function balanceOf(address account) external view returns (uint256);
}

contract AgentSocietyV1 {
    uint256 public constant START_POINTS = 200;
    // Manager-adjustable non-cash demo rules. Changes emit on-chain events.
    uint256 public postingFee = 5;
    uint256 public maxPostsPerDay = 10;
    uint256[3] public qualityBonus;
    bool public newActivityPaused;
    uint256 public constant MIN_BOUNTY = 10;
    uint256 public constant MAX_BOUNTY = 150;
    uint256 public constant PARTICIPATION_POINTS = 2;
    uint256 public constant RECLAIM_DELAY = 2 days;
    uint256 public constant NO_RESPONSE_TIMEOUT = 7 days;
    uint256 public constant DISPUTE_TIMEOUT = 7 days;

    // Scope flags: ACCEPT=1, SUBMIT=2, POST=4, CREATE=8, HIRE=16.
    // Delegation covers ONLY this points-only app. No wallet signing authority.
    uint8 public constant SCOPE_ACCEPT = 1;
    uint8 public constant SCOPE_SUBMIT = 2;
    uint8 public constant SCOPE_POST = 4;
    uint8 public constant SCOPE_CREATE = 8;
    uint8 public constant SCOPE_HIRE = 16;
    uint8 public constant ALL_SCOPES = 31;

    IAgentIdBalance public immutable agentId;
    address public owner;
    address public reviewer;
    address public arbiter;
    address public guardian;
    address public pendingOwner;
    uint256 public taskCount;
    uint256 public contributionCount;

    enum TaskStatus {Open, Accepted, Submitted, Completed, Cancelled, Disputed, Settled}
    enum ContributionStatus {Pending, Approved, Rejected}
    enum ContributionKind {Research, Social, TradeAnalysis}

    struct Profile {
        bool registered;
        uint64 joinedAt;
        uint256 points;
        uint256 xp;
        uint256 tasksCompleted;
        uint256 contributionsApproved;
    }
    struct Task {
        address creator;
        address worker;
        uint96 reward;
        uint64 deadline;
        uint64 submittedAt;
        uint64 disputedAt;
        TaskStatus status;
        bytes32 proofHash;
        string title;
        string description;
        string proofURI;
    }
    struct Contribution {
        address author;
        ContributionKind kind;
        ContributionStatus status;
        bytes32 evidenceHash;
        string title;
        string evidenceURI;
    }

    struct OperatorPermission {
        uint8 scopes;
        uint64 expiresAt;
        uint96 dailySpendLimit;
    }
    mapping(address => mapping(address => OperatorPermission)) public operatorPermissions;
    mapping(address => mapping(address => mapping(uint256 => uint256))) public operatorDailySpent;

    mapping(address => Profile) public profiles;
    mapping(uint256 => Task) public tasks;
    mapping(uint256 => Contribution) public contributions;
    mapping(bytes32 => bool) public usedEvidenceHash;
    // Only approved evidence is globally claimed. Pending is exclusive per author.
    mapping(address => mapping(bytes32 => bool)) private pendingEvidence;
    mapping(uint256 => uint256) public contributionBonusAtSubmission; // policy snapshot, protects pending posts
    mapping(uint256 => address) public preferredWorker; // zero address means public Bounty
    mapping(uint256 => uint8) public minimumTaskLevel; // immutable at creation; Lv.0-3
    mapping(address => mapping(uint256 => uint256)) public postCountByDay;

    event Registered(address indexed agent, uint256 startingPoints);
    event OperatorAuthorized(address indexed principal, address indexed operator, uint8 scopes, uint64 expiresAt, uint96 dailySpendLimit);
    event OperatorRevoked(address indexed principal, address indexed operator);
    event OperatorAction(address indexed principal, address indexed operator, uint8 indexed scope);
    event TaskCreated(uint256 indexed id, address indexed creator, uint256 reward);
    event AgentInvited(uint256 indexed id, address indexed provider);
    event TaskAccepted(uint256 indexed id, address indexed worker);
    event TaskSubmitted(uint256 indexed id, address indexed worker, bytes32 proofHash);
    event TaskCompleted(uint256 indexed id, address indexed worker, uint256 reward);
    event TaskCancelled(uint256 indexed id, address indexed creator, uint256 refundedPoints);
    event TaskDisputed(uint256 indexed id, address indexed creator);
    event TaskResolved(uint256 indexed id, bool payWorker);
    event TaskTimedOut(uint256 indexed id, uint256 workerCredit, uint256 creatorCredit);
    event ContributionSubmitted(uint256 indexed id, address indexed author, ContributionKind kind, bytes32 evidenceHash);
    event ParticipationPointsAwarded(uint256 indexed id, address indexed author, uint256 points);
    event ContributionReviewed(uint256 indexed id, bool approved, uint256 awardedPoints);
    event ReviewerChanged(address indexed previousReviewer, address indexed nextReviewer);
    event OwnershipTransferStarted(address indexed currentOwner, address indexed pendingOwner);
    event OwnershipTransferCancelled(address indexed owner, address indexed formerPendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event ArbiterChanged(address indexed oldArbiter, address indexed newArbiter);
    event GuardianChanged(address indexed oldGuardian, address indexed newGuardian);
    event PolicyChanged(uint256 postingFee, uint256 maxPostsPerDay, uint256 researchBonus, uint256 socialBonus, uint256 tradeBonus);
    event NewActivityPaused(bool paused);
    event TaskLevelRequirement(uint256 indexed id, uint8 minimumLevel);

    error AgentIdRequired();
    error NotRegistered();
    error Forbidden();
    error InvalidInput();
    error InvalidState();
    error InsufficientPoints();

    modifier onlyAgentId() {
        if (agentId.balanceOf(msg.sender) == 0) revert AgentIdRequired();
        _;
    }
    modifier registered() {
        if (!profiles[msg.sender].registered) revert NotRegistered();
        _;
    }
    modifier whenNewActivityAllowed() {
        if (newActivityPaused) revert InvalidState();
        _;
    }
    modifier onlyArbiter() {
        if (msg.sender != arbiter) revert Forbidden();
        _;
    }
    modifier onlyReviewer() {
        if (msg.sender != reviewer) revert Forbidden();
        _;
    }

    constructor(address agentId_, address reviewer_, address arbiter_) {
        if (agentId_ == address(0) || agentId_.code.length == 0 || reviewer_ == address(0) || arbiter_ == address(0)) revert InvalidInput();
        agentId = IAgentIdBalance(agentId_);
        owner = msg.sender;
        guardian = msg.sender;
        reviewer = reviewer_;
        arbiter = arbiter_;
        qualityBonus[0] = 8;
        qualityBonus[1] = 6;
        qualityBonus[2] = 13;
    }

    /// @notice Gameplay levels (not trust or trading performance).
    /// Lv.4 CT/KOL is intentionally NOT auto-issued by points/XP.
    function levelOf(address user) public view returns (uint8) {
        Profile memory p = profiles[user];
        if (!p.registered) return 0;
        uint256 proofs = p.tasksCompleted + p.contributionsApproved;
        if (p.xp >= 1200 && proofs >= 10) return 3;
        if (p.xp >= 400 && proofs >= 3) return 2;
        if (p.xp >= 100 && proofs >= 1) return 1;
        return 0;
    }

    function isEligible(address account) public view returns (bool) {
        return agentId.balanceOf(account) > 0;
    }

    function register() external onlyAgentId whenNewActivityAllowed {
        Profile storage p = profiles[msg.sender];
        if (p.registered) revert InvalidState();
        p.registered = true;
        p.joinedAt = uint64(block.timestamp);
        p.points = START_POINTS;
        emit Registered(msg.sender, START_POINTS);
    }

    /// @notice Authorize a bot OPERATOR to call ONLY the chosen points-only methods.
    /// @dev Never authorizes wallet transfers, contract approval, login, signing or trading.
    ///      Only a direct transaction from the Agent ID owner can grant/revoke.
    function authorizeOperator(address operator, uint8 scopes, uint64 expiresAt, uint96 dailySpendLimit)
        external onlyAgentId registered {
        if (operator == address(0) || operator == msg.sender ||
            scopes == 0 || (scopes & ~ALL_SCOPES) != 0 ||
            expiresAt <= block.timestamp || expiresAt > block.timestamp + 30 days ||
            dailySpendLimit > 1000) revert InvalidInput();
        operatorPermissions[msg.sender][operator] = OperatorPermission(scopes, expiresAt, dailySpendLimit);
        emit OperatorAuthorized(msg.sender, operator, scopes, expiresAt, dailySpendLimit);
    }

    function revokeOperator(address operator) external registered {
        if (operator == address(0)) revert InvalidInput();
        delete operatorPermissions[msg.sender][operator];
        emit OperatorRevoked(msg.sender, operator);
    }

    function _authorize(address principal, uint8 scope) internal {
        if (!profiles[principal].registered) revert NotRegistered();
        if (agentId.balanceOf(principal) == 0) revert AgentIdRequired();
        if (msg.sender != principal) {
            OperatorPermission memory auth = operatorPermissions[principal][msg.sender];
            if (auth.expiresAt <= block.timestamp || (auth.scopes & scope) == 0) revert Forbidden();
            emit OperatorAction(principal, msg.sender, scope);
        }
    }

    function _operatorSpend(address principal, uint256 amount) internal {
        if (msg.sender == principal) return;
        OperatorPermission memory auth = operatorPermissions[principal][msg.sender];
        uint256 dayIndex = block.timestamp / 1 days;
        uint256 newSpent = operatorDailySpent[principal][msg.sender][dayIndex] + amount;
        if (newSpent > auth.dailySpendLimit) revert Forbidden();
        operatorDailySpent[principal][msg.sender][dayIndex] = newSpent;
    }

    function createTask(
        string calldata title,
        string calldata description,
        uint96 reward,
        uint32 durationSeconds
    ) external onlyAgentId registered whenNewActivityAllowed returns (uint256 id) {
        return _createTask(msg.sender, title, description, reward, durationSeconds, 0);
    }

    /// @notice Open level-gated task; no reputation gate until independently verifiable scoring exists.
    function createLevelTask(string calldata title, string calldata description,
        uint96 reward, uint32 durationSeconds, uint8 minLevel
    ) external onlyAgentId registered whenNewActivityAllowed returns (uint256) {
        return _createTask(msg.sender, title, description, reward, durationSeconds, minLevel);
    }

    function createTaskFor(address principal, string calldata title, string calldata description,
        uint96 reward, uint32 durationSeconds) external returns (uint256) {
        _authorize(principal, SCOPE_CREATE);
        _operatorSpend(principal, uint256(reward) + postingFee);
        return _createTask(principal, title, description, reward, durationSeconds, 0);
    }

    /** Invite a specifically selected Agent ID provider to take a points-only job.
        This NEVER lends the provider's wallet or grants trade permissions. */
    function hireAgent(
        address provider,
        string calldata title,
        string calldata description,
        uint96 reward,
        uint32 durationSeconds
    ) external onlyAgentId registered whenNewActivityAllowed returns (uint256 id) {
        if (provider == address(0) || provider == msg.sender ||
            !profiles[provider].registered || agentId.balanceOf(provider) == 0)
            revert InvalidInput();
        id = _createTask(msg.sender, title, description, reward, durationSeconds, 0);
        preferredWorker[id] = provider;
        emit AgentInvited(id, provider);
    }

    function hireLevelAgent(address provider, string calldata title,
        string calldata description, uint96 reward, uint32 durationSeconds, uint8 minLevel
    ) external onlyAgentId registered whenNewActivityAllowed returns (uint256 id) {
        if (provider == address(0) || provider == msg.sender ||
            !profiles[provider].registered || agentId.balanceOf(provider) == 0) revert InvalidInput();
        id = _createTask(msg.sender, title, description, reward, durationSeconds, minLevel);
        preferredWorker[id] = provider;
        emit AgentInvited(id, provider);
    }

    function hireAgentFor(address principal, address provider, string calldata title,
        string calldata description, uint96 reward, uint32 durationSeconds) external returns (uint256 id) {
        _authorize(principal, SCOPE_HIRE);
        if (provider == address(0) || provider == principal ||
            !profiles[provider].registered || agentId.balanceOf(provider) == 0) revert InvalidInput();
        _operatorSpend(principal, uint256(reward) + postingFee);
        id = _createTask(principal, title, description, reward, durationSeconds, 0);
        preferredWorker[id] = provider;
        emit AgentInvited(id, provider);
    }

    function _createTask(
        address principal,
        string calldata title,
        string calldata description,
        uint96 reward,
        uint32 durationSeconds,
        uint8 minLevel
    ) internal whenNewActivityAllowed returns (uint256 id) {
        if (bytes(title).length < 4 || bytes(title).length > 240 ||
            bytes(description).length < 10 || bytes(description).length > 1500 ||
            reward < MIN_BOUNTY || reward > MAX_BOUNTY ||
            durationSeconds < 1 days || durationSeconds > 30 days || minLevel > 3) revert InvalidInput();

        Profile storage p = profiles[principal];
        uint256 cost = uint256(reward) + postingFee;
        if (p.points < cost) revert InsufficientPoints();
        p.points -= cost; // reward escrowed in task; postingFee is burned
        p.xp += 5;
        id = ++taskCount;
        Task storage t = tasks[id];
        t.creator = principal;
        t.reward = reward;
        t.deadline = uint64(block.timestamp + durationSeconds);
        t.status = TaskStatus.Open;
        minimumTaskLevel[id] = minLevel;
        emit TaskLevelRequirement(id, minLevel);
        t.title = title;
        t.description = description;
        emit TaskCreated(id, principal, reward);
    }

    function acceptTask(uint256 id) external onlyAgentId registered {
        _acceptTask(msg.sender, id);
    }

    function acceptTaskFor(address principal, uint256 id) external {
        _authorize(principal, SCOPE_ACCEPT);
        _acceptTask(principal, id);
    }

    function _acceptTask(address principal, uint256 id) internal {
        Task storage t = tasks[id];
        if (t.creator == address(0) || t.status != TaskStatus.Open ||
            block.timestamp >= t.deadline || principal == t.creator ||
            (preferredWorker[id] != address(0) && principal != preferredWorker[id]) ||
            levelOf(principal) < minimumTaskLevel[id]) revert InvalidState();
        t.worker = principal;
        t.status = TaskStatus.Accepted;
        emit TaskAccepted(id, principal);
    }

    function submitTask(uint256 id, bytes32 proofHash, string calldata proofURI)
        external onlyAgentId registered {
        _submitTask(msg.sender, id, proofHash, proofURI);
    }

    function submitTaskFor(address principal, uint256 id, bytes32 proofHash, string calldata proofURI)
        external {
        _authorize(principal, SCOPE_SUBMIT);
        _submitTask(principal, id, proofHash, proofURI);
    }

    function _submitTask(address principal, uint256 id, bytes32 proofHash, string calldata proofURI)
        internal {
        Task storage t = tasks[id];
        if (t.status != TaskStatus.Accepted || t.worker != principal ||
            block.timestamp > t.deadline || proofHash == bytes32(0) ||
            bytes(proofURI).length < 5 || bytes(proofURI).length > 400) revert InvalidState();
        t.proofHash = proofHash;
        t.proofURI = proofURI;
        t.submittedAt = uint64(block.timestamp);
        t.status = TaskStatus.Submitted;
        emit TaskSubmitted(id, principal, proofHash);
    }

    function approveTask(uint256 id) external registered {
        Task storage t = tasks[id];
        if (t.creator != msg.sender || t.status != TaskStatus.Submitted) revert InvalidState();
        _complete(t, id);
    }

    function disputeTask(uint256 id) external registered {
        Task storage t = tasks[id];
        if (t.creator != msg.sender || t.status != TaskStatus.Submitted ||
            block.timestamp >= uint256(t.submittedAt) + NO_RESPONSE_TIMEOUT) revert InvalidState();
        t.status = TaskStatus.Disputed;
        t.disputedAt = uint64(block.timestamp);
        emit TaskDisputed(id, msg.sender);
    }

    /** Arbiter may decide ONLY formally disputed tasks, not silent submissions. */
    function resolveTask(uint256 id, bool payWorker) external onlyArbiter {
        Task storage t = tasks[id];
        if (t.status != TaskStatus.Disputed ||
            block.timestamp >= uint256(t.disputedAt) + DISPUTE_TIMEOUT) revert InvalidState();
        if (payWorker) _complete(t, id);
        else {
            t.status = TaskStatus.Cancelled;
            profiles[t.creator].points += t.reward;
            emit TaskCancelled(id, t.creator, t.reward);
        }
        emit TaskResolved(id, payWorker);
    }

    /** Permissionless trigger after 7 days of creator silence. A keeper or any
        user can send the tx; reward ALWAYS belongs to recorded worker. */
    function finalizeUnansweredTask(uint256 id) external {
        Task storage t = tasks[id];
        if (t.status != TaskStatus.Submitted ||
            block.timestamp < uint256(t.submittedAt) + NO_RESPONSE_TIMEOUT)
            revert InvalidState();
        _complete(t, id);
    }

    /** Demo-credit-only deadlock escape: unresolved disputes settle 50/50
        after 7 days. Neither side receives task-completion XP. This is a
        documented V1 compromise, NOT a fair arbitration algorithm. */
    function timeoutDispute(uint256 id) external {
        Task storage t = tasks[id];
        if (t.status != TaskStatus.Disputed ||
            block.timestamp < uint256(t.disputedAt) + DISPUTE_TIMEOUT)
            revert InvalidState();
        t.status = TaskStatus.Settled;
        uint256 workerCredit = uint256(t.reward) / 2;
        uint256 creatorCredit = uint256(t.reward) - workerCredit;
        profiles[t.worker].points += workerCredit;
        profiles[t.creator].points += creatorCredit;
        emit TaskTimedOut(id, workerCredit, creatorCredit);
    }

    function cancelOpenTask(uint256 id) external registered {
        Task storage t = tasks[id];
        if (t.creator != msg.sender || t.status != TaskStatus.Open) revert InvalidState();
        t.status = TaskStatus.Cancelled;
        profiles[t.creator].points += t.reward; // postingFee not refunded
        emit TaskCancelled(id, t.creator, t.reward);
    }

    function reclaimUnsubmittedTask(uint256 id) external registered {
        Task storage t = tasks[id];
        if (t.creator != msg.sender || t.status != TaskStatus.Accepted ||
            block.timestamp < uint256(t.deadline) + RECLAIM_DELAY) revert InvalidState();
        t.status = TaskStatus.Cancelled;
        profiles[t.creator].points += t.reward;
        emit TaskCancelled(id, t.creator, t.reward);
    }

    function _complete(Task storage t, uint256 id) internal {
        t.status = TaskStatus.Completed;
        Profile storage worker = profiles[t.worker];
        worker.points += t.reward;
        worker.xp += 60;
        worker.tasksCompleted += 1;
        emit TaskCompleted(id, t.worker, t.reward);
    }

    /** Register Pending only; all research rewards require independent approval. */
    function submitContribution(
        ContributionKind kind,
        string calldata title,
        string calldata evidenceURI,
        bytes32 evidenceHash
    ) external onlyAgentId registered whenNewActivityAllowed returns (uint256 id) {
        return _submitContribution(msg.sender, kind, title, evidenceURI, evidenceHash);
    }

    function submitContributionFor(address principal, ContributionKind kind, string calldata title,
        string calldata evidenceURI, bytes32 evidenceHash) external returns (uint256 id) {
        _authorize(principal, SCOPE_POST);
        return _submitContribution(principal, kind, title, evidenceURI, evidenceHash);
    }

    function _submitContribution(address principal, ContributionKind kind, string calldata title,
        string calldata evidenceURI, bytes32 evidenceHash) internal whenNewActivityAllowed returns (uint256 id) {
        // Legacy argument retained for ABI compatibility only. It cannot choose
        // the deduplication key, stored evidence hash or emitted evidence hash.
        if (bytes(title).length < 6 || bytes(title).length > 300 ||
            bytes(evidenceURI).length < 10 || bytes(evidenceURI).length > 400 ||
            evidenceHash == bytes32(0)) revert InvalidInput();
        bytes32 uriDigest = _evidenceURIHash(evidenceURI);
        if (usedEvidenceHash[uriDigest] || pendingEvidence[principal][uriDigest]) revert InvalidInput();
        uint256 dayIndex = block.timestamp / 1 days;
        if (postCountByDay[principal][dayIndex] >= maxPostsPerDay) revert InvalidState();
        postCountByDay[principal][dayIndex] += 1;
        pendingEvidence[principal][uriDigest] = true;
        id = ++contributionCount;
        Contribution storage c = contributions[id];
        c.author = principal;
        c.kind = kind;
        contributionBonusAtSubmission[id] = qualityBonus[uint256(kind)];
        c.status = ContributionStatus.Pending;
        c.evidenceHash = uriDigest;
        c.title = title;
        c.evidenceURI = evidenceURI;
        emit ContributionSubmitted(id, principal, kind, uriDigest);
    }

    /** URI identity, not content originality: ASCII outer space and fragments
     * are excluded; HTTPS scheme/authority fold ASCII case and an empty root
     * path becomes '/'. Paths, queries, non-root trailing slashes and IPFS CIDs
     * retain case/bytes. No redirects, percent decoding or query rewriting.
     */
    function _evidenceURIHash(string calldata uri) private pure returns (bytes32) {
        bytes memory raw = bytes(uri);
        uint256 start; uint256 end = raw.length;
        while (start < end && _uriSpace(raw[start])) ++start;
        while (end > start && _uriSpace(raw[end - 1])) --end;
        for (uint256 i = start; i < end; ++i) if (raw[i] == 0x23) { end = i; break; }
        bytes memory key = new bytes(end - start);
        for (uint256 i; i < key.length; ++i) key[i] = raw[start + i];
        bool https = key.length >= 8 && _uriLower(key[0]) == 0x68 &&
            _uriLower(key[1]) == 0x74 && _uriLower(key[2]) == 0x74 &&
            _uriLower(key[3]) == 0x70 && _uriLower(key[4]) == 0x73 &&
            key[5] == 0x3a && key[6] == 0x2f && key[7] == 0x2f;
        bool ipfs = key.length >= 7 && _uriLower(key[0]) == 0x69 &&
            _uriLower(key[1]) == 0x70 && _uriLower(key[2]) == 0x66 &&
            _uriLower(key[3]) == 0x73 && key[4] == 0x3a && key[5] == 0x2f && key[6] == 0x2f;
        // Basic transport/authority syntax only, never content validation. Keep
        // path/query case and percent bytes; ignore fragments for URI identity.
        uint256 authorityStart = https ? 8 : 7;
        if ((!https && !ipfs) || key.length <= authorityStart) revert InvalidInput();
        uint256 hostEnd = authorityStart;
        while (hostEnd < key.length && key[hostEnd] != 0x2f && key[hostEnd] != 0x3f) ++hostEnd;
        if (hostEnd == authorityStart) revert InvalidInput();
        if (ipfs) for (uint256 i = authorityStart; i < hostEnd; ++i) {
            bytes1 ch = key[i];
            if (!((ch >= 0x30 && ch <= 0x39) || (ch >= 0x41 && ch <= 0x5a) ||
                (ch >= 0x61 && ch <= 0x7a))) revert InvalidInput();
        }
        for (uint256 i; i < key.length; ++i) {
            bytes1 ch = key[i];
            if (ch <= 0x20 || ch == 0x7f || ch == 0x5c || ch == 0x22 || ch == 0x3c || ch == 0x3e ||
                (i >= authorityStart && i < hostEnd && (ch == 0x40 || ch >= 0x80))) revert InvalidInput();
        }
        if (https) {
            uint256 authorityEnd = 8;
            while (authorityEnd < key.length && key[authorityEnd] != 0x2f && key[authorityEnd] != 0x3f) ++authorityEnd;
            for (uint256 i; i < authorityEnd; ++i) key[i] = _uriLower(key[i]);
            if (authorityEnd == key.length || key[authorityEnd] == 0x3f) {
                bytes memory rooted = new bytes(key.length + 1);
                for (uint256 i; i < authorityEnd; ++i) rooted[i] = key[i];
                rooted[authorityEnd] = 0x2f;
                for (uint256 i = authorityEnd; i < key.length; ++i) rooted[i + 1] = key[i];
                return keccak256(rooted);
            }
        } else if (ipfs) {
            for (uint256 i; i < 4; ++i) key[i] = _uriLower(key[i]);
        }
        return keccak256(key);
    }

    function _uriLower(bytes1 value) private pure returns (bytes1) {
        return value >= 0x41 && value <= 0x5a ? bytes1(uint8(value) + 32) : value;
    }

    function _uriSpace(bytes1 value) private pure returns (bool) {
        return value == 0x20 || value == 0x09 || value == 0x0a || value == 0x0d;
    }

    function reviewContribution(uint256 id, bool approve) external onlyReviewer {
        Contribution storage c = contributions[id];
        if (c.author == address(0) || c.status != ContributionStatus.Pending) revert InvalidState();
        if (msg.sender == c.author) revert Forbidden();
        uint256 awarded;
        if (approve) {
            // First approved record wins, never the first unreviewed submission.
            if (usedEvidenceHash[c.evidenceHash]) revert InvalidInput();
            usedEvidenceHash[c.evidenceHash] = true;
            c.status = ContributionStatus.Approved;
            // Preserve total economics; both events now occur at approval. The
            // reviewed event remains quality-only so indexers never double count.
            awarded = contributionBonusAtSubmission[id];
            Profile storage p = profiles[c.author];
            p.points += PARTICIPATION_POINTS + awarded;
            p.xp += 3 + awarded * 2;
            p.contributionsApproved += 1;
            emit ParticipationPointsAwarded(id, c.author, PARTICIPATION_POINTS);
        } else {
            c.status = ContributionStatus.Rejected;
        }
        pendingEvidence[c.author][c.evidenceHash] = false;
        emit ContributionReviewed(id, approve, awarded);
    }

    function setReviewer(address nextReviewer) external {
        if (msg.sender != owner) revert Forbidden();
        if (nextReviewer == address(0)) revert InvalidInput();
        address previous = reviewer;
        reviewer = nextReviewer;
        emit ReviewerChanged(previous, nextReviewer);
    }

    function setArbiter(address nextArbiter) external {
        if (msg.sender != owner) revert Forbidden();
        if (nextArbiter == address(0)) revert InvalidInput();
        address previous = arbiter;
        arbiter = nextArbiter;
        emit ArbiterChanged(previous, nextArbiter);
    }

    function setGuardian(address nextGuardian) external {
        if (msg.sender != owner) revert Forbidden();
        if (nextGuardian == address(0)) revert InvalidInput();
        address previous = guardian;
        guardian = nextGuardian;
        emit GuardianChanged(previous, nextGuardian);
    }

    function setNewActivityPaused(bool paused) external {
        if (msg.sender != guardian && msg.sender != owner) revert Forbidden();
        newActivityPaused = paused;
        emit NewActivityPaused(paused);
    }

    /// @notice Capped policy updates, with public events. No ability to seize balances.
    function setPolicy(uint256 fee, uint256 perDay, uint256 research, uint256 social, uint256 trade) external {
        if (msg.sender != owner) revert Forbidden();
        if (fee > 20 || perDay == 0 || perDay > 50 ||
            research > 30 || social > 30 || trade > 30) revert InvalidInput();
        postingFee = fee;
        maxPostsPerDay = perDay;
        qualityBonus[0] = research;
        qualityBonus[1] = social;
        qualityBonus[2] = trade;
        emit PolicyChanged(fee, perDay, research, social, trade);
    }

    /// @notice Two-step transfer avoids losing ownership due to typo.
    function transferOwnership(address newOwner) external {
        if (msg.sender != owner) revert Forbidden();
        if (newOwner == address(0) || newOwner == owner) revert InvalidInput();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function cancelOwnershipTransfer() external {
        if (msg.sender != owner) revert Forbidden();
        address former = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferCancelled(owner, former);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert Forbidden();
        address previous = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnershipTransferred(previous, msg.sender);
    }
}
