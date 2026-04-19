import { network } from "hardhat";
import { SecretsManager } from "@chainlink/functions-toolkit";
import * as dotenv from "dotenv";
dotenv.config();

// ABIs needed for manual fetching
const RouterABI = ["function getContractById(bytes32 id) external view returns (address)"];
const CoordinatorABI = [
    "function getThresholdPublicKey() external view returns (bytes memory)",
    "function getDONPublicKey() external view returns (bytes memory)"
];

async function main() {
    const { ethers } = await network.connect();
    const [signer] = await ethers.getSigners();

    const contractAddress = "0xCCf5FfDEC8Bf38F7390C13Dd21DA13F7e16Cf583";
    const routerAddress = "0xb83E47C2bC239B3bf370bc41e1459A34b41238D0";
    const donId = "fun-ethereum-sepolia-1";

    const airlabsKey = process.env.AIRLABS_API_KEY;
    if (!airlabsKey) {
        throw new Error("AIRLABS_API_KEY not found in .env file");
    }

    console.log("Fetching DON public keys manually using ethers v6...");
    const router = await ethers.getContractAt(RouterABI, routerAddress);
    const donIdBytes32 = ethers.encodeBytes32String(donId);
    const coordinatorAddress = await router.getContractById(donIdBytes32);
    const coordinator = await ethers.getContractAt(CoordinatorABI, coordinatorAddress);

    const thresholdPublicKeyBytes = await coordinator.getThresholdPublicKey();
    const donPublicKeyBytes = await coordinator.getDONPublicKey();

    const thresholdPublicKey = JSON.parse(Buffer.from(thresholdPublicKeyBytes.slice(2), 'hex').toString('utf-8'));
    const donPublicKey = donPublicKeyBytes.slice(2);

    console.log("Initializing SecretsManager with injected keys...");
    const secretsManager = Object.create(SecretsManager.prototype);
    secretsManager.signer = {
        address: signer.address,
        provider: signer.provider,
        getAddress: async () => signer.address,
        signMessage: async (msg: string) => signer.signMessage(msg),
    };
    secretsManager.donId = donId;

    // Bypass initialize() and manually set keys
    (secretsManager as any).initialized = true;
    (secretsManager as any).fetchKeys = async () => ({ thresholdPublicKey, donPublicKey });
    (secretsManager as any).isInitialized = () => { };

    console.log("Encrypting secrets...");
    const secrets = { airlabsKey: airlabsKey };
    const encryptedSecretsObj = await secretsManager.encryptSecrets(secrets);

    console.log("Uploading secrets to DON...");
    const slotId = 0;
    const minutesExpiry = 1440;
    const uploadResult = await secretsManager.uploadEncryptedSecretsToDON({
        encryptedSecretsHexstring: encryptedSecretsObj.encryptedSecrets,
        gatewayUrls: [
            "https://01.functions-gateway.testnet.chain.link/",
            "https://02.functions-gateway.testnet.chain.link/"
        ],
        slotId: slotId,
        minutesUntilExpiration: minutesExpiry,
    });

    if (!uploadResult.success) {
        throw new Error(`Failed to upload secrets: ${uploadResult.errorMessage}`);
    }

    console.log(`✅ Secrets uploaded successfully! Version: ${uploadResult.version}`);

    console.log("Updating contract with secrets reference...");
    const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);
    const tx = await contract.setSecrets(slotId, uploadResult.version);
    await tx.wait();

    console.log("✅ Contract updated with new secrets reference!");
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
