import { network } from "hardhat";

async function main() {
    const contractAddress = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
    const { ethers } = await network.connect();

    console.log("Connecting to FlightDelayInsurance at:", contractAddress);
    // Connect to deployed contract
    const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);

    // Get the signer (which is the default account, and the owner of the contract)
    const [signer] = await ethers.getSigners();

    console.log("\n1. Funding the insurance pool so it can pay out claims...");
    // The pool needs money to pay out multiplied premiums (e.g. 2x, 3x)
    // We send 1.0 ETH into the pool to cover payouts
    const fundTx = await contract.fundPool({ value: ethers.parseEther("1.0") });
    await fundTx.wait();
    console.log("✅ Pool funded!");

    const flightNumber = "AK6051";
    const origin = "KUL";
    const destination = "JHB";

    // We use Date.now() so every time you run this script, it generates a unique departureTime 
    // and therefore a unique RiskKey!
    const departureTime = Math.floor(Date.now() / 1000) + (2 * 24 * 60 * 60);

    console.log(`\n2. Buying policy for ${flightNumber}...`);
    const premium = ethers.parseEther("0.05"); // Premium is 0.05 ETH
    const buyTx = await contract.buyPolicy(flightNumber, origin, destination, departureTime, { value: premium });
    await buyTx.wait();

    // The policy ID is nextPolicyId - 1
    const nextPolicyId = await contract.nextPolicyId();
    const policyId = Number(nextPolicyId) - 1;
    console.log(`✅ Policy purchased at 0.05 ETH! Policy ID is: ${policyId}`);

    console.log(`\n3. Generating risk key for flight ${flightNumber}...`);
    const riskKey = await contract.getRiskKey(flightNumber, origin, destination, departureTime);
    console.log("Found Risk Key:", riskKey);

    console.log("\n4. Oracles/Owner sets flight status to Delayed (2) with 120 minutes delay...");
    // Parameters: riskKey, status enum (2 = Delayed), delayMinutes (120)
    const tx = await contract.setFlightStatus(riskKey, 2, 120);
    await tx.wait();
    console.log("✅ Flight marked as delayed!");

    console.log(`\n5. Claiming payout for Policy #${policyId}...`);
    // Track balance before claim to literally see the payout ETH coming in
    const balanceBefore = await ethers.provider.getBalance(signer.address);
    console.log(`Balance before claim: ${parseFloat(ethers.formatEther(balanceBefore)).toFixed(4)} ETH`);

    // Execute the claim
    const claimTx = await contract.claimPayout(policyId);
    const receipt = await claimTx.wait();

    const balanceAfter = await ethers.provider.getBalance(signer.address);
    console.log(`✅ Payout Claimed in block: ${receipt?.blockNumber}`);
    console.log(`Balance after claim:  ${parseFloat(ethers.formatEther(balanceAfter)).toFixed(4)} ETH`);

    // For a 120-minute delay, payout should be premium * 2 = 0.1 ETH.
    // The balance difference will be slightly less than +0.1 ETH because of gas costs used in the transaction.
    const approximateProfit = Number(ethers.formatEther(balanceAfter)) - Number(ethers.formatEther(balanceBefore));
    console.log(`Actual ETH Change:   +${approximateProfit.toFixed(4)} ETH (0.1 ETH reward minus gas)`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
