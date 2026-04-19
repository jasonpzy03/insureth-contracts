import { network } from "hardhat";

async function main() {
  const { ethers } = await network.connect();
  console.log("Preparing to deploy FlightDelayInsurance to local Hardhat network...");

  // Mock Chainlink Functions configuration for Local Hardhat testing
  // We use the deployer's address as a safe mock router address since we're strictly deploying.
  const [deployer] = await ethers.getSigners();
  const mockRouterAddress = deployer.address; 
  const donIdStr = "fun-ethereum-local-1";
  const donIdBytes32 = ethers.encodeBytes32String(donIdStr);

  const payoutHelperFactory = await ethers.getContractFactory("FlightInsurancePayoutHelper");
  const payoutHelper = await payoutHelperFactory.deploy();
  await payoutHelper.waitForDeployment();

  console.log("Payout helper deployed locally to:", await payoutHelper.getAddress());

  const factory = await ethers.getContractFactory("FlightDelayInsurance");

  // Pass the mock Router Address, DON ID, and deployed payout helper.
  const contract = await factory.deploy(
    mockRouterAddress,
    donIdBytes32,
    await payoutHelper.getAddress()
  );

  await contract.waitForDeployment();

  console.log("🚀 Contract successfully deployed locally to:", await contract.getAddress());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
