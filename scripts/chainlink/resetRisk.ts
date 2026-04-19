import { network, ethers } from "hardhat";

async function main() {
    const { ethers: hardhatEthers } = await network.connect();

    const contractAddress = "0x4744CC23DD85A3B99D00b5FB53A4210bd080f7D7";
    const riskKey = "0x895aec4c072a87f39639a67ac841ae54cfdf576338352f821543fb564a9b7e9e";

    console.log(`Resetting oracleRequested for risk: ${riskKey}...`);

    const contract = await hardhatEthers.getContractAt("FlightDelayInsurance", contractAddress);
    
    // Check current status
    const riskBefore = await contract.risks(riskKey);
    console.log(`Current oracleRequested: ${riskBefore.oracleRequested}`);

    if (!riskBefore.oracleRequested) {
        console.log("Already reset or not requested.");
        return;
    }

    const tx = await contract.resetOracleRequest(riskKey);
    console.log(`Sending reset transaction: ${tx.hash}`);
    await tx.wait();

    const riskAfter = await contract.risks(riskKey);
    console.log(`✅ Success! New oracleRequested: ${riskAfter.oracleRequested}`);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
