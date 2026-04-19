import { network } from "hardhat";

async function main() {
    const { ethers } = await network.connect();

    const contractAddress = "0xB71C7B86CDb44824aD7242Ac6ef058067d5fE09E";
    const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);

    // --- CONFIG: Change this to the Policy ID you want to check ---
    const policyId = 0;
    // -------------------------------------------------------------

    console.log(`Checking Policy #${policyId}...\n`);

    try {
        const policy = await contract.policies(policyId);

        if (policy.holder === ethers.ZeroAddress) {
            console.log("❌ Policy does not exist.");
            return;
        }

        console.log("📄 Policy Details:");
        console.log(`  Holder:         ${policy.holder}`);
        console.log(`  Premium:        ${ethers.formatEther(policy.premium)} ETH`);
        console.log(`  Payout Amount:  ${ethers.formatEther(policy.payoutAmount)} ETH`);
        console.log(`  Status:         ${policy.active ? "Active" : "Closed"}`);
        console.log(`  Claimed:        ${policy.claimed ? "Yes" : "No"}`);
        console.log(`  Risk Key:       ${policy.riskKey}`);

        // Now check the flight (Risk) details
        const risk = await contract.risks(policy.riskKey);
        const buffer = await contract.verificationBuffer();
        const readyTime = Number(risk.departureTime) + Number(buffer);
        const now = Math.floor(Date.now() / 1000);

        // Check if it's in the active list
        let isActiveInList = false;
        try {
            // This is a bit slow on-chain but works for debugging
            let i = 0;
            while(true) {
                const key = await contract.activeRisks(i);
                if (key === policy.riskKey) {
                    isActiveInList = true;
                    break;
                }
                i++;
            }
        } catch(e) { /* reaching end of array */ }

        console.log("\n✈️  Flight Status:");
        console.log(`  Flight Number:  ${risk.flightNumber}`);
        console.log(`  Departure:      ${new Date(Number(risk.departureTime) * 1000).toLocaleString()}`);
        console.log(`  Ready For Check:${new Date(readyTime * 1000).toLocaleString()}`);
        console.log(`  Resolved:       ${risk.resolved ? "✅ Yes" : "⏳ Pending"}`);
        console.log(`  Oracle Asked:   ${risk.oracleRequested ? "⚠️ Yes (Already Requested)" : "No"}`);
        console.log(`  In Active List: ${isActiveInList ? "Yes" : "❌ No (Missing from automation loop!)"}`);
        
        if (now < readyTime) {
            console.log(`\n⏳ Automation is waiting... (Ready in ${Math.ceil((readyTime - now) / 60)} minutes)`);
        } else if (risk.oracleRequested) {
            console.log(`\n⚠️ Automation is paused because an Oracle request is already in progress.`);
        } else if (!isActiveInList) {
            console.log(`\n❌ Automation cannot trigger because this flight is not in the active list.`);
        } else {
            console.log(`\n✅ Everything looks perfect. Automation should be triggering.`);
        }

        const statuses = ["Unknown", "OnTime", "Delayed", "Cancelled"];
        console.log(`\n  Result:         ${statuses[Number(risk.status)]}`);
        console.log(`  Delay:          ${risk.delayMinutes} minutes`);

    } catch (error) {
        console.error("Error fetching policy:", error);
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
