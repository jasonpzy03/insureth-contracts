import { network } from "hardhat";

/**
 * Simulates a flight result for local testing.
 * 
 * Usage:
 *   npx hardhat run scripts/simulatePayout.ts --network localhost
 * 
 * Before running:
 *   1. Deploy the contract locally
 *   2. Provide liquidity (from frontend or script)
 *   3. Buy a policy (from frontend)
 *   4. Then run this script to resolve the flight
 */
async function main() {
  const { ethers } = await network.connect();

  const contractAddress = "0x4A679253410272dd5232B3Ff7cF5dbB88f295319";
  const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);

  // --- CONFIG: Change these to match your test policy ---
  const flightNumber = "AK6051";     // Must match what was used in buyPolicy
  const origin = "KUL";              // Must match
  const destination = "JHB";         // Must match
  const departureTime = 1777098727;  // Must match the exact timestamp used

  // Flight result to simulate:
  //   1 = OnTime (no payout)
  //   2 = Delayed (payout depends on delayMinutes)
  //   3 = Cancelled
  const statusToSimulate = 1;        // Delayed
  const delayMinutesToSimulate = 120; // 2 hours → 2x payout
  // --- END CONFIG ---

  // Compute the riskKey (must match the on-chain key)
  const riskKey = await contract.getRiskKey(flightNumber, origin, destination, departureTime);
  console.log("Risk Key:", riskKey);

  // Check if the risk exists
  const risk = await contract.risks(riskKey);
  if (!risk.exists) {
    console.error("❌ Risk not found! Make sure the flight details match an existing policy.");
    console.log("  Flight:", flightNumber, origin, "→", destination);
    console.log("  Departure:", departureTime, `(${new Date(departureTime * 1000).toISOString()})`);
    return;
  }

  if (risk.resolved) {
    console.log("⚠️  This flight has already been resolved.");
    return;
  }

  console.log(`\nSimulating flight result for ${flightNumber}:`);
  console.log(`  Status: ${statusToSimulate} (${["Unknown", "OnTime", "Delayed", "Cancelled"][statusToSimulate]})`);
  console.log(`  Delay: ${delayMinutesToSimulate} minutes`);

  // Log pool state before
  const freeBefore = await contract.totalFreeLiquidity();
  const reservedBefore = await contract.totalReservedLiquidity();
  console.log(`\nPool BEFORE:`);
  console.log(`  Free Liquidity: ${ethers.formatEther(freeBefore)} ETH`);
  console.log(`  Reserved: ${ethers.formatEther(reservedBefore)} ETH`);

  // Execute the simulation
  const tx = await contract.simulateFlightResult(riskKey, statusToSimulate, delayMinutesToSimulate);
  await tx.wait();

  console.log(`\n✅ Flight resolved! Tx: ${tx.hash}`);

  // Log pool state after
  const freeAfter = await contract.totalFreeLiquidity();
  const reservedAfter = await contract.totalReservedLiquidity();
  console.log(`\nPool AFTER:`);
  console.log(`  Free Liquidity: ${ethers.formatEther(freeAfter)} ETH`);
  console.log(`  Reserved: ${ethers.formatEther(reservedAfter)} ETH`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
