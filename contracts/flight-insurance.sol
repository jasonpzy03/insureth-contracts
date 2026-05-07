// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {FunctionsClient} from "@chainlink/contracts/src/v0.8/functions/v1_0_0/FunctionsClient.sol";
import {FunctionsRequest} from "@chainlink/contracts/src/v0.8/functions/v1_0_0/libraries/FunctionsRequest.sol";
import {FlightInsurancePayoutHelper} from "./flight-insurance-payout-helper.sol";

// Define the Automation interface directly to avoid version conflict dependencies
interface AutomationCompatibleInterface {
    function checkUpkeep(
        bytes calldata checkData
    ) external returns (bool upkeepNeeded, bytes memory performData);

    function performUpkeep(bytes calldata performData) external;
}

/// @title Automated Flight Delay Insurance
/// @notice Parametric flight insurance powered by Chainlink Functions & Automation
/// @dev Each purchased policy is minted as a non-transferable ERC-721 token.
///      LPs use a share-based model. Profits/losses are not tracked separately.
///      They are reflected in share value automatically.
contract FlightDelayInsurance is
    FunctionsClient,
    AutomationCompatibleInterface
{
    using FunctionsRequest for FunctionsRequest.Request;

    error SoulboundToken();
    error PolicyTokenDoesNotExist();

    enum PlatformFeeMode {
        Percentage,
        FlatAmount
    }

    enum FlightStatus {
        Unknown,
        OnTime,
        Delayed,
        Cancelled
    }

    struct FlightRisk {
        string flightNumber;
        string origin;
        string destination;
        uint256 departureTime;
        FlightStatus status;
        int256 delayMinutes;
        bool oracleRequested;
        bool resolved;
        bool exists;
    }

    struct Policy {
        bytes32 riskKey;
        uint256 premium;
        uint256 payoutAmount;
        bool active;
        bool claimed;
    }

    struct Investor {
        uint256 shares;
    }

    address public owner;
    uint256 public nextPolicyId;
    FlightInsurancePayoutHelper public payoutHelper;
    string public policyTokenBaseURI;

    string private constant _POLICY_TOKEN_NAME = "Insureth Flight Policy";
    string private constant _POLICY_TOKEN_SYMBOL = "IFP";

    uint256 public minPurchaseLeadTime = 1 hours;
    uint256 public maxPurchaseLeadTime = 30 days;
    uint256 public postDeparturePurchaseGracePeriod;
    uint256 public platformFeePercentage = 5; // 5%
    uint256 public platformFeeFlatAmount;
    PlatformFeeMode public platformFeeMode = PlatformFeeMode.Percentage;
    uint256 public minDelayPayoutThresholdMinutes = 45;
    uint256 public maxDelayPayoutThresholdMinutes = 180;
    uint256 public minDelayPayoutMultiplierBps = 15_000; // 1.5x
    uint256 public maxDelayPayoutMultiplierBps = 30_000; // 3.0x
    uint256 public cancellationPayoutMultiplierBps = 30_000; // 3.0x

    // --- LP Pool State ---
    uint256 public totalFreeLiquidity;
    uint256 public totalReservedLiquidity;
    uint256 public totalLiquidityShares;

    mapping(address => Investor) public investors;

    // --- Chainlink Functions State ---
    bytes32 public donId;
    string public sourceCode;
    uint64 public subscriptionId;
    uint32 public gasLimit = 300000;
    uint8 public secretsSlotID;
    uint64 public secretsVersion;
    bool public useSecrets;

    // --- Chainlink Automation State ---
    bytes32[] public activeRisks;
    uint256 public verificationBuffer = 2 hours;

    mapping(bytes32 => bytes32) public requestToRisk;
    mapping(bytes32 => FlightRisk) public risks;
    mapping(uint256 => Policy) public policies;
    mapping(bytes32 => uint256[]) public riskPolicies;

    // --- Policy NFT State ---
    mapping(uint256 => address) private _policyTokenOwners;
    mapping(address => uint256) private _policyTokenBalances;
    mapping(uint256 => string) private _policyTokenUris;

    event Transfer(
        address indexed from,
        address indexed to,
        uint256 indexed tokenId
    );
    event Approval(
        address indexed owner,
        address indexed approved,
        uint256 indexed tokenId
    );
    event ApprovalForAll(
        address indexed owner,
        address indexed operator,
        bool approved
    );
    event PolicyTokenURISet(uint256 indexed tokenId, string tokenUri);

    event PolicyPurchased(
        uint256 indexed policyId,
        address indexed policyHolder,
        bytes32 indexed riskKey,
        string flightNumber,
        string origin,
        string destination,
        uint256 departureTime,
        uint256 premiumPaid
    );

    event FlightStatusRequested(
        bytes32 indexed requestId,
        bytes32 indexed riskKey
    );

    event FlightStatusResolved(
        bytes32 indexed riskKey,
        FlightStatus status,
        int256 delayMinutes
    );

    event AutoPayoutTriggered(
        uint256 indexed policyId,
        address indexed holder,
        uint256 payoutAmount
    );

    event LiquidityProvided(
        address indexed investor,
        uint256 assets,
        uint256 sharesMinted
    );

    event LiquidityWithdrawn(
        address indexed investor,
        uint256 assets,
        uint256 sharesBurned
    );

    event PoolDonation(address indexed sender, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "Only owner can call this");
        _;
    }

    constructor(
        address _router,
        bytes32 _donId,
        address _payoutHelper
    ) FunctionsClient(_router) {
        require(_payoutHelper != address(0), "Payout helper required");
        owner = msg.sender;
        donId = _donId;
        payoutHelper = FlightInsurancePayoutHelper(_payoutHelper);
    }

    // ==========================================
    // ADMIN CONFIG
    // ==========================================

    function setChainlinkConfig(
        string memory _sourceCode,
        uint64 _subscriptionId,
        uint32 _gasLimit
    ) external onlyOwner {
        sourceCode = _sourceCode;
        subscriptionId = _subscriptionId;
        gasLimit = _gasLimit;
    }

    function setVerificationBuffer(uint256 _newBuffer) external onlyOwner {
        verificationBuffer = _newBuffer;
    }

    function setAdminControls(
        uint256 newVerificationBuffer,
        uint256 newMinPurchaseLeadTime,
        uint256 newMaxPurchaseLeadTime,
        uint256 newPostDeparturePurchaseGracePeriod,
        uint8 newPlatformFeeMode,
        uint256 newPlatformFeePercentage,
        uint256 newPlatformFeeFlatAmount,
        uint256 newMinThresholdMinutes,
        uint256 newMaxThresholdMinutes,
        uint256 newMinMultiplierBps,
        uint256 newMaxMultiplierBps,
        uint256 newCancellationMultiplierBps
    ) external onlyOwner {
        require(newPlatformFeePercentage <= 100, "Fee cannot exceed 100");
        require(
            newPlatformFeeMode <= uint8(PlatformFeeMode.FlatAmount),
            "Invalid fee mode"
        );
        require(
            newMaxThresholdMinutes > newMinThresholdMinutes,
            "Invalid delay thresholds"
        );
        require(newMinMultiplierBps > 0, "Min payout must be positive");
        require(
            newMaxMultiplierBps >= newMinMultiplierBps,
            "Max payout must exceed min payout"
        );
        require(
            newCancellationMultiplierBps > 0,
            "Payout multiplier must be positive"
        );

        verificationBuffer = newVerificationBuffer;
        minPurchaseLeadTime = newMinPurchaseLeadTime;
        maxPurchaseLeadTime = newMaxPurchaseLeadTime;
        postDeparturePurchaseGracePeriod = newPostDeparturePurchaseGracePeriod;
        platformFeeMode = PlatformFeeMode(newPlatformFeeMode);
        platformFeePercentage = newPlatformFeePercentage;
        platformFeeFlatAmount = newPlatformFeeFlatAmount;
        minDelayPayoutThresholdMinutes = newMinThresholdMinutes;
        maxDelayPayoutThresholdMinutes = newMaxThresholdMinutes;
        minDelayPayoutMultiplierBps = newMinMultiplierBps;
        maxDelayPayoutMultiplierBps = newMaxMultiplierBps;
        cancellationPayoutMultiplierBps = newCancellationMultiplierBps;
    }

    function setPurchaseWindow(
        uint256 newMinPurchaseLeadTime,
        uint256 newMaxPurchaseLeadTime
    ) external onlyOwner {
        minPurchaseLeadTime = newMinPurchaseLeadTime;
        maxPurchaseLeadTime = newMaxPurchaseLeadTime;
    }

    function setPostDeparturePurchaseGracePeriod(
        uint256 newGracePeriod
    ) external onlyOwner {
        postDeparturePurchaseGracePeriod = newGracePeriod;
    }

    function setPlatformFeePercentage(uint256 newFee) external onlyOwner {
        require(newFee <= 100, "Fee cannot exceed 100");
        platformFeePercentage = newFee;
    }

    function setPlatformFeeFlatAmount(uint256 newFlatFee) external onlyOwner {
        platformFeeFlatAmount = newFlatFee;
    }

    function setPlatformFeeMode(uint8 newMode) external onlyOwner {
        require(
            newMode <= uint8(PlatformFeeMode.FlatAmount),
            "Invalid fee mode"
        );
        platformFeeMode = PlatformFeeMode(newMode);
    }

    function setDelayPayoutCurve(
        uint256 newMinThresholdMinutes,
        uint256 newMaxThresholdMinutes,
        uint256 newMinMultiplierBps,
        uint256 newMaxMultiplierBps
    ) external onlyOwner {
        require(
            newMaxThresholdMinutes > newMinThresholdMinutes,
            "Invalid delay thresholds"
        );
        require(newMinMultiplierBps > 0, "Min payout must be positive");
        require(
            newMaxMultiplierBps >= newMinMultiplierBps,
            "Max payout must exceed min payout"
        );

        minDelayPayoutThresholdMinutes = newMinThresholdMinutes;
        maxDelayPayoutThresholdMinutes = newMaxThresholdMinutes;
        minDelayPayoutMultiplierBps = newMinMultiplierBps;
        maxDelayPayoutMultiplierBps = newMaxMultiplierBps;
    }

    function setCancellationPayoutMultiplier(
        uint256 newCancellationMultiplierBps
    ) external onlyOwner {
        require(
            newCancellationMultiplierBps > 0,
            "Payout multiplier must be positive"
        );

        cancellationPayoutMultiplierBps = newCancellationMultiplierBps;
    }

    function setSecrets(uint8 slotID, uint64 version) external onlyOwner {
        secretsSlotID = slotID;
        secretsVersion = version;
        useSecrets = true;
    }

    function setUseSecrets(bool _use) external onlyOwner {
        useSecrets = _use;
    }

    function setPolicyTokenBaseURI(
        string memory newBaseURI
    ) external onlyOwner {
        policyTokenBaseURI = newBaseURI;
    }

    function setPolicyTokenURI(
        uint256 tokenId,
        string memory newTokenURI
    ) external onlyOwner {
        _requireMinted(tokenId);
        _policyTokenUris[tokenId] = newTokenURI;
        emit PolicyTokenURISet(tokenId, newTokenURI);
    }

    function resetOracleRequest(bytes32 riskKey) external onlyOwner {
        FlightRisk storage risk = risks[riskKey];
        require(risk.exists, "Risk not found");
        require(!risk.resolved, "Cannot reset resolved risk");

        risk.oracleRequested = false;
    }

    // ==========================================
    // POLICY PURCHASE
    // ==========================================

    function buyPolicy(
        string memory flightNumber,
        string memory origin,
        string memory destination,
        uint256 departureTime
    ) external payable {
        require(bytes(flightNumber).length > 0, "Flight number is required");
        require(
            departureTime + postDeparturePurchaseGracePeriod >
                block.timestamp + minPurchaseLeadTime,
            "Too late to buy"
        );
        require(
            departureTime <= block.timestamp + maxPurchaseLeadTime,
            "Flight too far in future"
        );

        bytes32 riskKey = getRiskKey(
            flightNumber,
            origin,
            destination,
            departureTime
        );

        if (!risks[riskKey].exists) {
            risks[riskKey] = FlightRisk({
                flightNumber: flightNumber,
                origin: origin,
                destination: destination,
                departureTime: departureTime,
                status: FlightStatus.Unknown,
                delayMinutes: 0,
                oracleRequested: false,
                resolved: false,
                exists: true
            });

            activeRisks.push(riskKey);
        }

        uint256 fee = calculatePlatformFee(msg.value);
        uint256 netPremium = msg.value - fee;
        uint256 maxPayout = calculateMaximumPayout(netPremium);

        // Because the net premium stays in the pool, only reserve the extra amount needed.
        uint256 additionalReserveNeeded = maxPayout > netPremium
            ? maxPayout - netPremium
            : 0;

        require(
            totalFreeLiquidity >= additionalReserveNeeded,
            "Insufficient free liquidity"
        );

        if (fee > 0) {
            payable(owner).transfer(fee);
        }

        totalFreeLiquidity -= additionalReserveNeeded;
        totalReservedLiquidity += maxPayout;

        policies[nextPolicyId] = Policy({
            riskKey: riskKey,
            premium: netPremium,
            payoutAmount: 0,
            active: true,
            claimed: false
        });

        _mintPolicyToken(msg.sender, nextPolicyId);
        riskPolicies[riskKey].push(nextPolicyId);

        emit PolicyPurchased(
            nextPolicyId,
            msg.sender,
            riskKey,
            flightNumber,
            origin,
            destination,
            departureTime,
            msg.value
        );

        nextPolicyId++;
    }

    // ==========================================
    // CHAINLINK AUTOMATION KEEPER LOGIC
    // ==========================================

    function checkUpkeep(
        bytes calldata /* checkData */
    )
        external
        view
        override
        returns (bool upkeepNeeded, bytes memory performData)
    {
        for (uint256 i = 0; i < activeRisks.length; i++) {
            bytes32 riskKey = activeRisks[i];
            FlightRisk storage risk = risks[riskKey];

            if (!risk.resolved && !risk.oracleRequested) {
                if (
                    block.timestamp >= risk.departureTime + verificationBuffer
                ) {
                    return (true, abi.encode(riskKey));
                }
            }
        }

        return (false, bytes(""));
    }

    function performUpkeep(bytes calldata performData) external override {
        bytes32 riskKey = abi.decode(performData, (bytes32));
        FlightRisk storage risk = risks[riskKey];

        require(risk.exists, "Risk not found");
        require(!risk.resolved, "Already resolved");
        require(!risk.oracleRequested, "Oracle already requested");
        require(
            block.timestamp >= risk.departureTime + verificationBuffer,
            "Verification window not reached"
        );

        risk.oracleRequested = true;
        _requestVerificationInternal(riskKey);
    }

    // ==========================================
    // CHAINLINK FUNCTIONS ORACLE LOGIC
    // ==========================================

    function requestOracleVerification(
        bytes32 riskKey
    ) external returns (bytes32) {
        FlightRisk storage risk = risks[riskKey];

        require(risk.exists, "Risk not found");
        require(!risk.resolved, "Already resolved");
        require(!risk.oracleRequested, "Oracle already requested");

        risk.oracleRequested = true;
        return _requestVerificationInternal(riskKey);
    }

    function _requestVerificationInternal(
        bytes32 riskKey
    ) internal returns (bytes32 requestId) {
        FlightRisk storage risk = risks[riskKey];
        require(bytes(sourceCode).length > 0, "Oracle source code missing");

        FunctionsRequest.Request memory req;
        req.initializeRequestForInlineJavaScript(sourceCode);

        string[] memory args = new string[](1);
        args[0] = risk.flightNumber;
        req.setArgs(args);

        if (useSecrets) {
            req.addDONHostedSecrets(secretsSlotID, secretsVersion);
        }

        requestId = _sendRequest(
            req.encodeCBOR(),
            subscriptionId,
            gasLimit,
            donId
        );

        requestToRisk[requestId] = riskKey;
        emit FlightStatusRequested(requestId, riskKey);
    }

    function fulfillRequest(
        bytes32 requestId,
        bytes memory response,
        bytes memory /* err */
    ) internal override {
        bytes32 riskKey = requestToRisk[requestId];
        require(risks[riskKey].exists, "Risk not mapped");
        require(response.length > 0, "Empty response from Oracle");

        (uint256 statusInt, int256 delayMinutes) = abi.decode(
            response,
            (uint256, int256)
        );

        FlightStatus status = FlightStatus(statusInt);

        FlightRisk storage risk = risks[riskKey];
        risk.status = status;
        risk.delayMinutes = delayMinutes;
        risk.resolved = true;

        emit FlightStatusResolved(riskKey, status, delayMinutes);

        _removeActiveRisk(riskKey);
        _resolvePoliciesAndAdjustPool(riskKey, status, delayMinutes);
    }

    // ==========================================
    // LIQUIDITY POOL LOGIC (SHARE-BASED)
    // ==========================================

    function totalPoolAssets() public view returns (uint256) {
        return totalFreeLiquidity + totalReservedLiquidity;
    }

    function sharesToAssets(uint256 shares) public view returns (uint256) {
        if (totalLiquidityShares == 0 || shares == 0) {
            return 0;
        }

        return (shares * totalPoolAssets()) / totalLiquidityShares;
    }

    function assetsToShares(uint256 assets) public view returns (uint256) {
        if (assets == 0) {
            return 0;
        }

        uint256 poolAssets = totalPoolAssets();

        // First LP or empty pool: 1 asset = 1 share
        if (totalLiquidityShares == 0 || poolAssets == 0) {
            return assets;
        }

        return (assets * totalLiquidityShares) / poolAssets;
    }

    function assetsToSharesRoundUp(
        uint256 assets
    ) internal view returns (uint256) {
        if (assets == 0) {
            return 0;
        }

        uint256 poolAssets = totalPoolAssets();

        if (totalLiquidityShares == 0 || poolAssets == 0) {
            return assets;
        }

        return (assets * totalLiquidityShares + poolAssets - 1) / poolAssets;
    }

    function maxWithdrawable(address user) public view returns (uint256) {
        Investor storage inv = investors[user];

        if (inv.shares == 0 || totalLiquidityShares == 0) {
            return 0;
        }

        uint256 userTotalEntitlement = sharesToAssets(inv.shares);
        uint256 userShareOfFreeLiquidity = (totalFreeLiquidity * inv.shares) /
            totalLiquidityShares;

        return
            userTotalEntitlement < userShareOfFreeLiquidity
                ? userTotalEntitlement
                : userShareOfFreeLiquidity;
    }

    function provideLiquidity() external payable {
        require(msg.value > 0, "Zero liquidity");

        uint256 mintedShares;
        uint256 poolAssetsBeforeDeposit = totalPoolAssets();

        if (totalLiquidityShares == 0 || poolAssetsBeforeDeposit == 0) {
            mintedShares = msg.value;
        } else {
            mintedShares =
                (msg.value * totalLiquidityShares) /
                poolAssetsBeforeDeposit;
            require(mintedShares > 0, "Deposit too small");
        }

        investors[msg.sender].shares += mintedShares;
        totalLiquidityShares += mintedShares;
        totalFreeLiquidity += msg.value;

        emit LiquidityProvided(msg.sender, msg.value, mintedShares);
    }

    function withdrawCapital(uint256 assetAmount) external {
        require(assetAmount > 0, "Zero amount");

        Investor storage inv = investors[msg.sender];
        require(inv.shares > 0, "No liquidity position");

        uint256 allowed = maxWithdrawable(msg.sender);
        require(
            assetAmount <= allowed,
            "Amount exceeds your share of free liquidity"
        );

        uint256 sharesToBurn = assetsToSharesRoundUp(assetAmount);
        require(sharesToBurn > 0, "Zero shares to burn");
        require(sharesToBurn <= inv.shares, "Insufficient shares");

        inv.shares -= sharesToBurn;
        totalLiquidityShares -= sharesToBurn;
        totalFreeLiquidity -= assetAmount;

        payable(msg.sender).transfer(assetAmount);

        emit LiquidityWithdrawn(msg.sender, assetAmount, sharesToBurn);
    }

    function getInvestorInfo(
        address user
    )
        external
        view
        returns (uint256 shares, uint256 totalValue, uint256 withdrawableNow)
    {
        Investor storage inv = investors[user];
        shares = inv.shares;
        totalValue = sharesToAssets(inv.shares);
        withdrawableNow = maxWithdrawable(user);
    }

    // ==========================================
    // INTERNAL POOL RESOLUTION LOGIC
    // ==========================================

    function _resolvePoliciesAndAdjustPool(
        bytes32 riskKey,
        FlightStatus status,
        int256 delayMinutes
    ) internal {
        uint256[] memory pIds = riskPolicies[riskKey];
        uint256 totalPayoutThisRisk = 0;
        uint256 totalMaxPayoutThisRisk = 0;

        for (uint256 i = 0; i < pIds.length; i++) {
            uint256 pId = pIds[i];
            Policy storage policy = policies[pId];

            if (policy.active && !policy.claimed) {
                uint256 maxPayoutForPolicy = policy.premium * 3;
                uint256 payout = calculatePayout(
                    policy.premium,
                    status,
                    delayMinutes
                );

                totalMaxPayoutThisRisk += maxPayoutForPolicy;
                totalPayoutThisRisk += payout;

                policy.payoutAmount = payout;
                policy.claimed = true;
                policy.active = false;

                if (payout > 0) {
                    address policyOwner = ownerOf(pId);

                    require(
                        address(this).balance >= payout,
                        "Insufficient contract balance for payout"
                    );

                    payable(policyOwner).transfer(payout);
                    emit AutoPayoutTriggered(pId, policyOwner, payout);
                }
            }
        }

        if (totalMaxPayoutThisRisk > 0) {
            require(
                totalReservedLiquidity >= totalMaxPayoutThisRisk,
                "Reserved liquidity underflow"
            );

            totalReservedLiquidity -= totalMaxPayoutThisRisk;

            // Unused reserve becomes free liquidity again.
            // Actual payout already left the contract balance via transfer.
            totalFreeLiquidity += (totalMaxPayoutThisRisk -
                totalPayoutThisRisk);
        }
    }

    function _removeActiveRisk(bytes32 riskKey) internal {
        for (uint256 i = 0; i < activeRisks.length; i++) {
            if (activeRisks[i] == riskKey) {
                activeRisks[i] = activeRisks[activeRisks.length - 1];
                activeRisks.pop();
                break;
            }
        }
    }

    // ==========================================
    // PURE / VIEW HELPERS
    // ==========================================

    function calculatePayout(
        uint256 premium,
        FlightStatus status,
        int256 delayMinutes
    ) public view returns (uint256) {
        return
            payoutHelper.calculatePayout(
                premium,
                uint8(status),
                delayMinutes,
                _getPayoutConfig()
            );
    }

    function getDelayPayoutMultiplierBps(
        uint256 delayMinutes
    ) public view returns (uint256) {
        return
            payoutHelper.getDelayPayoutMultiplierBps(
                delayMinutes,
                _getPayoutConfig()
            );
    }

    function calculateMaximumPayout(
        uint256 premium
    ) public view returns (uint256) {
        return payoutHelper.calculateMaximumPayout(premium, _getPayoutConfig());
    }

    function getMaximumPayoutMultiplierBps() public view returns (uint256) {
        return payoutHelper.getMaximumPayoutMultiplierBps(_getPayoutConfig());
    }

    function getPayoutConfiguration()
        external
        view
        returns (
            uint256 minDelayThresholdMinutes,
            uint256 maxDelayThresholdMinutes,
            uint256 minDelayMultiplierBps,
            uint256 maxDelayMultiplierBps,
            uint256 cancellationMultiplierBps
        )
    {
        minDelayThresholdMinutes = minDelayPayoutThresholdMinutes;
        maxDelayThresholdMinutes = maxDelayPayoutThresholdMinutes;
        minDelayMultiplierBps = minDelayPayoutMultiplierBps;
        maxDelayMultiplierBps = maxDelayPayoutMultiplierBps;
        cancellationMultiplierBps = cancellationPayoutMultiplierBps;
    }

    function _getPayoutConfig()
        internal
        view
        returns (FlightInsurancePayoutHelper.PayoutConfig memory config)
    {
        config = FlightInsurancePayoutHelper.PayoutConfig({
            minDelayThresholdMinutes: minDelayPayoutThresholdMinutes,
            maxDelayThresholdMinutes: maxDelayPayoutThresholdMinutes,
            minDelayMultiplierBps: minDelayPayoutMultiplierBps,
            maxDelayMultiplierBps: maxDelayPayoutMultiplierBps,
            cancellationMultiplierBps: cancellationPayoutMultiplierBps
        });
    }

    function calculatePlatformFee(
        uint256 grossPremium
    ) public view returns (uint256) {
        if (grossPremium == 0) {
            return 0;
        }

        if (platformFeeMode == PlatformFeeMode.FlatAmount) {
            require(
                platformFeeFlatAmount < grossPremium,
                "Flat fee must be less than premium"
            );
            return platformFeeFlatAmount;
        }

        return (grossPremium * platformFeePercentage) / 100;
    }

    function getPremiumBreakdown(
        uint256 grossPremium
    )
        external
        view
        returns (
            uint256 feeAmount,
            uint256 netPremium,
            uint8 feeMode,
            uint256 feeValue
        )
    {
        feeAmount = calculatePlatformFee(grossPremium);
        netPremium = grossPremium - feeAmount;
        feeMode = uint8(platformFeeMode);
        feeValue = platformFeeMode == PlatformFeeMode.FlatAmount
            ? platformFeeFlatAmount
            : platformFeePercentage;
    }

    function getRiskKey(
        string memory flightNumber,
        string memory origin,
        string memory destination,
        uint256 departureTime
    ) public pure returns (bytes32) {
        return
            keccak256(
                abi.encodePacked(
                    flightNumber,
                    origin,
                    destination,
                    departureTime
                )
            );
    }

    // ==========================================
    // POLICY NFT (SOULBOUND ERC-721)
    // ==========================================

    function name() external pure returns (string memory) {
        return _POLICY_TOKEN_NAME;
    }

    function symbol() external pure returns (string memory) {
        return _POLICY_TOKEN_SYMBOL;
    }

    function supportsInterface(
        bytes4 interfaceId
    ) external pure returns (bool) {
        return
            interfaceId == 0x01ffc9a7 || // ERC165
            interfaceId == 0x80ac58cd || // ERC721
            interfaceId == 0x5b5e139f; // ERC721Metadata
    }

    function balanceOf(address tokenOwner) external view returns (uint256) {
        require(tokenOwner != address(0), "Zero address");
        return _policyTokenBalances[tokenOwner];
    }

    function ownerOf(uint256 tokenId) public view returns (address) {
        address tokenOwner = _policyTokenOwners[tokenId];
        require(tokenOwner != address(0), "Policy token does not exist");
        return tokenOwner;
    }

    function tokenURI(
        uint256 tokenId
    ) external view returns (string memory) {
        _requireMinted(tokenId);

        if (bytes(_policyTokenUris[tokenId]).length > 0) {
            return _policyTokenUris[tokenId];
        }

        if (bytes(policyTokenBaseURI).length == 0) {
            return string(abi.encodePacked("policy://", _uintToString(tokenId)));
        }

        return
            string(
                abi.encodePacked(policyTokenBaseURI, _uintToString(tokenId))
            );
    }

    function approve(address, uint256) external pure {
        revert SoulboundToken();
    }

    function setApprovalForAll(address, bool) external pure {
        revert SoulboundToken();
    }

    function getApproved(uint256 tokenId) external view returns (address) {
        _requireMinted(tokenId);
        return address(0);
    }

    function isApprovedForAll(
        address,
        address
    ) external pure returns (bool) {
        return false;
    }

    function transferFrom(address, address, uint256) external pure {
        revert SoulboundToken();
    }

    function safeTransferFrom(address, address, uint256) external pure {
        revert SoulboundToken();
    }

    function safeTransferFrom(
        address,
        address,
        uint256,
        bytes calldata
    ) external pure {
        revert SoulboundToken();
    }

    // ==========================================
    // LOCAL TESTING ONLY - REMOVE BEFORE MAINNET
    // ==========================================

    function simulateFlightResult(
        bytes32 riskKey,
        uint256 statusInt,
        int256 delayMinutes
    ) external onlyOwner {
        FlightRisk storage risk = risks[riskKey];

        require(risk.exists, "Risk not found");
        require(!risk.resolved, "Already resolved");

        FlightStatus status = FlightStatus(statusInt);
        risk.status = status;
        risk.delayMinutes = delayMinutes;
        risk.resolved = true;

        emit FlightStatusResolved(riskKey, status, delayMinutes);

        _removeActiveRisk(riskKey);
        _resolvePoliciesAndAdjustPool(riskKey, status, delayMinutes);
    }

    receive() external payable {
        totalFreeLiquidity += msg.value;
        emit PoolDonation(msg.sender, msg.value);
    }

    function _mintPolicyToken(address to, uint256 tokenId) internal {
        require(to != address(0), "Zero address");
        require(_policyTokenOwners[tokenId] == address(0), "Policy token exists");

        _policyTokenOwners[tokenId] = to;
        _policyTokenBalances[to] += 1;

        emit Transfer(address(0), to, tokenId);
    }

    function _requireMinted(uint256 tokenId) internal view {
        if (_policyTokenOwners[tokenId] == address(0)) {
            revert PolicyTokenDoesNotExist();
        }
    }

    function _uintToString(
        uint256 value
    ) internal pure returns (string memory) {
        if (value == 0) {
            return "0";
        }

        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }

        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }

        return string(buffer);
    }
}
