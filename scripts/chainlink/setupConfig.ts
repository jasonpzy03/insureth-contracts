import fs from "fs";
import path from "path";
import { network } from "hardhat";

async function main() {
    const { ethers } = await network.connect();

    // 1. This is your newly deployed contract address!
    const contractAddress = "0xCCf5FfDEC8Bf38F7390C13Dd21DA13F7e16Cf583";

    // 2. Enter your Chainlink Subscription ID here (You must get this from functions.chain.link)
    const subscriptionId = 6492; // <--- UPDATE THIS TO YOUR SUBSCRIPTION ID!

    console.log(`Setting up Chainlink configuration for contract ${contractAddress}...`);

    // We dynamically read your local javascript oracle file
    const sourcePath = path.join(process.cwd(), "scripts", "chainlink", "request.js");
    const source = fs.readFileSync(sourcePath).toString();

    // The maximum gas limit the Oracle is allowed to use when fulfilling the transaction (300k is safe)
    const gasLimit = 300000;

    // Connect to your deployed contract
    const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);

    console.log("Sending transaction to setChainlinkConfig...");
    const tx = await contract.setChainlinkConfig(source, subscriptionId, gasLimit);

    console.log(`Waiting for block confirmation (Tx Hash: ${tx.hash})...`);
    await tx.wait();

    console.log("✅ Chainlink Configuration Successfully Saved On-Chain!");
    console.log("The Oracle is fully prepared to take requests.");
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
