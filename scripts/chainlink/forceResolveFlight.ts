import { network, ethers } from "hardhat";

async function main() {
    const { ethers: hardhatEthers } = await network.connect();

    const contractAddress = "0x4744CC23DD85A3B99D00b5FB53A4210bd080f7D7";
    const riskKey = "0x895aec4c072a87f39639a67ac841ae54cfdf576338352f821543fb564a9b7e9e";
    const CANCELLED_STATUS = 3;

    console.log(`Force resolving risk ${riskKey} as CANCELLED (3)...`);

    const contract = await hardhatEthers.getContractAt("FlightDelayInsurance", contractAddress);
    
    // Check if it's already resolved
    const risk = await contract.risks(riskKey);
    if (risk.resolved) {
        console.log("Risk is already resolved.");
        return;
    }

    console.log("Sending simulation transaction...");
    const tx = await contract.simulateFlightResult(riskKey, CANCELLED_STATUS, 0);
    console.log(`Transaction hash: ${tx.hash}`);
    
    console.log("Waiting for confirmation...");
    await tx.wait();

    console.log("✅ Flight resolved! Checking policy status...");
    
    // Check policy #0 (which belongs to this risk)
    const policy = await contract.policies(0);
    console.log(`Policy #0 - Claimed: ${policy.claimed}, Payout: ${hardhatEthers.formatEther(policy.payoutAmount)} ETH`);
    
    if (policy.claimed) {
        console.log("\n🎉 Payout successful! Your wallet should have received the ETH.");
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
