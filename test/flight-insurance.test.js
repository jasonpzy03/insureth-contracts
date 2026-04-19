const { expect } = require("chai");
const { ethers } = require("hardhat");

describe("FlightDelayInsurance", function () {
    let contract;
    let owner;
    let lp1;
    let lp2;
    let policyBuyer;

    const ONE_ETH = ethers.parseEther("1");
    const FIVE_ETH = ethers.parseEther("5");
    const TEN_ETH = ethers.parseEther("10");

    async function deployContract() {
        [owner, lp1, lp2, policyBuyer] = await ethers.getSigners();

        const FlightDelayInsurance = await ethers.getContractFactory(
            "FlightDelayInsurance"
        );

        contract = await FlightDelayInsurance.deploy(
            owner.address, // dummy router for local tests
            ethers.encodeBytes32String("don")
        );

        await contract.waitForDeployment();
    }

    async function getFutureDeparture(secondsAhead = 2 * 24 * 60 * 60) {
        const block = await ethers.provider.getBlock("latest");
        return block.timestamp + secondsAhead;
    }

    beforeEach(async function () {
        await deployContract();
    });

    it("should mint 1:1 shares for the first LP", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        const info = await contract.getInvestorInfo(lp1.address);

        expect(info.shares).to.equal(TEN_ETH);
        expect(info.totalValue).to.equal(TEN_ETH);
        expect(info.withdrawableNow).to.equal(TEN_ETH);

        expect(await contract.totalLiquidityShares()).to.equal(TEN_ETH);
        expect(await contract.totalFreeLiquidity()).to.equal(TEN_ETH);
        expect(await contract.totalReservedLiquidity()).to.equal(0);
        expect(await contract.totalPoolAssets()).to.equal(TEN_ETH);
    });

    it("should increase existing LP share value when pool receives profit/donation", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        await owner.sendTransaction({
            to: await contract.getAddress(),
            value: FIVE_ETH,
        });

        const info = await contract.getInvestorInfo(lp1.address);

        expect(info.shares).to.equal(TEN_ETH);
        expect(info.totalValue).to.equal(ethers.parseEther("15"));
        expect(info.withdrawableNow).to.equal(ethers.parseEther("15"));

        expect(await contract.totalPoolAssets()).to.equal(ethers.parseEther("15"));
        expect(await contract.totalFreeLiquidity()).to.equal(ethers.parseEther("15"));
    });

    it("should mint fewer shares for later LP after profit was added", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        await owner.sendTransaction({
            to: await contract.getAddress(),
            value: TEN_ETH,
        });

        // Pool assets now 20, total shares still 10
        // lp2 deposits 10 => gets 10 * 10 / 20 = 5 shares
        await contract.connect(lp2).provideLiquidity({ value: TEN_ETH });

        const info1 = await contract.getInvestorInfo(lp1.address);
        const info2 = await contract.getInvestorInfo(lp2.address);

        expect(info1.shares).to.equal(TEN_ETH); // 10 shares
        expect(info2.shares).to.equal(FIVE_ETH); // 5 shares

        expect(await contract.totalLiquidityShares()).to.equal(
            ethers.parseEther("15")
        );
        expect(await contract.totalPoolAssets()).to.equal(ethers.parseEther("30"));

        expect(info1.totalValue).to.equal(ethers.parseEther("20"));
        expect(info2.totalValue).to.equal(ethers.parseEther("10"));
    });

    it("should reserve liquidity correctly when a policy is bought", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        const departureTime = await getFutureDeparture();
        const premiumPaid = ONE_ETH;

        await contract.connect(policyBuyer).buyPolicy(
            "AK6051",
            "KUL",
            "JHB",
            departureTime,
            { value: premiumPaid }
        );

        // fee = 5% of 1.0 = 0.05
        // netPremium = 0.95
        // maxPayout = 2.85
        // additionalReserveNeeded = 2.85 - 0.95 = 1.90
        // free after = 10 - 1.90 = 8.10
        // reserved after = 2.85
        // total assets after = 10.95
        expect(await contract.totalFreeLiquidity()).to.equal(
            ethers.parseEther("8.1")
        );
        expect(await contract.totalReservedLiquidity()).to.equal(
            ethers.parseEther("2.85")
        );
        expect(await contract.totalPoolAssets()).to.equal(
            ethers.parseEther("10.95")
        );

        const policy = await contract.policies(0);
        expect(policy.holder).to.equal(policyBuyer.address);
        expect(policy.premium).to.equal(ethers.parseEther("0.95"));
        expect(policy.active).to.equal(true);
        expect(policy.claimed).to.equal(false);
    });

    it("should pay out policy and reduce LP value when flight is cancelled", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        const departureTime = await getFutureDeparture();
        await contract.connect(policyBuyer).buyPolicy(
            "AK6051",
            "KUL",
            "JHB",
            departureTime,
            { value: ONE_ETH }
        );

        const riskKey = await contract.getRiskKey(
            "AK6051",
            "KUL",
            "JHB",
            departureTime
        );

        const beforeInfo = await contract.getInvestorInfo(lp1.address);
        expect(beforeInfo.totalValue).to.equal(ethers.parseEther("10.95"));

        await expect(
            contract.connect(owner).simulateFlightResult(riskKey, 3, 0) // Cancelled
        ).to.emit(contract, "AutoPayoutTriggered");

        // For cancelled flight, payout = 3 * premium = 2.85
        // After resolution:
        // reserved goes from 2.85 -> 0
        // free stays 8.1 + (2.85 - 2.85) = 8.1
        // total assets becomes 8.1
        expect(await contract.totalReservedLiquidity()).to.equal(0);
        expect(await contract.totalFreeLiquidity()).to.equal(
            ethers.parseEther("8.1")
        );
        expect(await contract.totalPoolAssets()).to.equal(
            ethers.parseEther("8.1")
        );

        const afterInfo = await contract.getInvestorInfo(lp1.address);
        expect(afterInfo.totalValue).to.equal(ethers.parseEther("8.1"));

        const policy = await contract.policies(0);
        expect(policy.active).to.equal(false);
        expect(policy.claimed).to.equal(true);
        expect(policy.payoutAmount).to.equal(ethers.parseEther("2.85"));
    });

    it("should release unused reserve back to free liquidity when no payout occurs", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        const departureTime = await getFutureDeparture();
        await contract.connect(policyBuyer).buyPolicy(
            "AK6051",
            "KUL",
            "JHB",
            departureTime,
            { value: ONE_ETH }
        );

        const riskKey = await contract.getRiskKey(
            "AK6051",
            "KUL",
            "JHB",
            departureTime
        );

        await contract.connect(owner).simulateFlightResult(riskKey, 1, 0); // OnTime

        // Before resolution: free 8.1, reserved 2.85, total 10.95
        // OnTime payout = 0
        // After resolution: reserved 0, free = 8.1 + 2.85 = 10.95
        expect(await contract.totalReservedLiquidity()).to.equal(0);
        expect(await contract.totalFreeLiquidity()).to.equal(
            ethers.parseEther("10.95")
        );
        expect(await contract.totalPoolAssets()).to.equal(
            ethers.parseEther("10.95")
        );

        const info = await contract.getInvestorInfo(lp1.address);
        expect(info.totalValue).to.equal(ethers.parseEther("10.95"));
        expect(info.withdrawableNow).to.equal(ethers.parseEther("10.95"));
    });

    it("should restrict withdrawal by proportional share of free liquidity", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });
        await contract.connect(lp2).provideLiquidity({ value: TEN_ETH });

        // Pool: free 20, shares 20
        // Donate 20, so each LP total value grows, but shares remain 10 each
        await owner.sendTransaction({
            to: await contract.getAddress(),
            value: ethers.parseEther("20"),
        });

        // total assets = free = 40, each LP owns 50%, so each total value = 20
        let info1 = await contract.getInvestorInfo(lp1.address);
        let info2 = await contract.getInvestorInfo(lp2.address);

        expect(info1.totalValue).to.equal(ethers.parseEther("20"));
        expect(info2.totalValue).to.equal(ethers.parseEther("20"));

        const departureTime = await getFutureDeparture();
        await contract.connect(policyBuyer).buyPolicy(
            "MH1234",
            "KUL",
            "SIN",
            departureTime,
            { value: ONE_ETH }
        );

        // After policy:
        // free = 40 - 1.9 = 38.1
        // reserved = 2.85
        // total assets = 40.95
        // each LP owns 50%
        // each total entitlement = 20.475
        // each share of free liquidity = 19.05
        // so max withdrawable = 19.05
        info1 = await contract.getInvestorInfo(lp1.address);
        expect(info1.totalValue).to.equal(ethers.parseEther("20.475"));
        expect(info1.withdrawableNow).to.equal(ethers.parseEther("19.05"));

        await expect(
            contract.connect(lp1).withdrawCapital(ethers.parseEther("20"))
        ).to.be.revertedWith("Amount exceeds your share of free liquidity");

        await expect(
            contract.connect(lp1).withdrawCapital(ethers.parseEther("19.05"))
        ).to.not.be.reverted;
    });

    it("should reduce shares when withdrawing capital", async function () {
        await contract.connect(lp1).provideLiquidity({ value: TEN_ETH });

        await owner.sendTransaction({
            to: await contract.getAddress(),
            value: TEN_ETH,
        });

        // assets 20, shares 10
        // withdrawing 5 assets should burn ceil(5 * 10 / 20) = 2.5 shares => 2.5e18
        await contract.connect(lp1).withdrawCapital(FIVE_ETH);

        const info = await contract.getInvestorInfo(lp1.address);

        expect(info.shares).to.equal(ethers.parseEther("7.5"));
        expect(await contract.totalLiquidityShares()).to.equal(
            ethers.parseEther("7.5")
        );
        expect(await contract.totalFreeLiquidity()).to.equal(
            ethers.parseEther("15")
        );
        expect(await contract.totalPoolAssets()).to.equal(
            ethers.parseEther("15")
        );
        expect(info.totalValue).to.equal(ethers.parseEther("15"));
    });
});