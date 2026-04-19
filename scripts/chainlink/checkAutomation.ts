import { network } from "hardhat";

async function main() {
    const { ethers } = await network.connect();

    // Use your latest contract address
    const contractAddress = "0xB71C7B86CDb44824aD7242Ac6ef058067d5fE09E";
    const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);

    console.log("Checking Automation status...");

    // 1. Call checkUpkeep (Read-only, costs no gas)
    const [upkeepNeeded, performData] = await contract.checkUpkeep("0x");

    if (upkeepNeeded) {
        console.log("✅ Upkeep is NEEDED!");
        console.log("Flight ID (Risk Key) to resolve:", performData);

        // 2. Optionally trigger it (Costs GAS)
        // console.log("\nTriggering performUpkeep manually...");
        // const tx = await contract.performUpkeep(performData);
        // await tx.wait();
        // console.log("🚀 Transaction successful! Oracle request sent:", tx.hash);
    } else {
        console.log("❌ Upkeep NOT needed yet. (Conditions not met or window not reached)");
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
