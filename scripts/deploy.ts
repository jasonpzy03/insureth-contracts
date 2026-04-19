import { network } from "hardhat";

async function main() {
  const { ethers } = await network.connect();
  console.log("Preparing to deploy FlightDelayInsurance to Sepolia...");

  // Chainlink Functions configuration for Sepolia Testnet
  const routerAddress = "0xb83E47C2bC239B3bf370bc41e1459A34b41238D0";
  const donIdStr = "fun-ethereum-sepolia-1";
  const donIdBytes32 = ethers.encodeBytes32String(donIdStr);

  const payoutHelperFactory = await ethers.getContractFactory("FlightInsurancePayoutHelper");
  const payoutHelper = await payoutHelperFactory.deploy();
  await payoutHelper.waitForDeployment();

  console.log("Payout helper successfully deployed to:", await payoutHelper.getAddress());

  const factory = await ethers.getContractFactory("FlightDelayInsurance");

  const contract = await factory.deploy(
    routerAddress,
    donIdBytes32,
    await payoutHelper.getAddress()
  );

  await contract.waitForDeployment();

  console.log("Contract successfully deployed to:", await contract.getAddress());
  console.log("We passed the Sepolia Chainlink Functions Router:", routerAddress);
  console.log("We passed the payout helper:", await payoutHelper.getAddress());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
