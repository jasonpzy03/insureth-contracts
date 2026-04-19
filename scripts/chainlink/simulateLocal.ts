import fs from "fs";
import path from "path";
import { simulateScript } from "@chainlink/functions-toolkit";
import { network } from "hardhat";

async function main() {
    console.log("Simulating Chainlink Functions Script Locally...");
    const { ethers } = await network.connect();
    // In ES Modules ("type": "module"), __dirname is not available. 
    // We use process.cwd() to resolve the absolute path from the project root.
    const sourcePath = path.join(process.cwd(), "scripts", "chainlink", "request.js");
    const source = fs.readFileSync(sourcePath).toString();

    // The arguments we send to the javascript script. 
    // Usually args[0] is the flightNumber to check.
    const args = ["DL3922"];

    // We mock the secrets here. In production, these are stored in the Chainlink DON.
    // Replace with a real API key in your .env if you want to test the real airlabs response!
    const secrets = { airlabsKey: process.env.AIRLABS_API_KEY || "YOUR_MOCK_API_KEY" };

    try {
        console.log(`Running simulation for flight ${args[0]} with source code...`);
        const { responseBytesHexstring, errorString } = await simulateScript({
            source,
            args,
            bytesArgs: [],
            secrets,
        });

        if (errorString) {
            console.error("\n❌ Simulation Execution Error:", errorString);
            return;
        }

        console.log("\n✅ Simulation successful! Raw Response Hex:", responseBytesHexstring);

        // Decode the 64-byte ABI-encoded response manually built in the JS script
        if (responseBytesHexstring && responseBytesHexstring !== "0x") {
            const [status, delayMins] = ethers.AbiCoder.defaultAbiCoder().decode(
                ["uint256", "int256"],
                responseBytesHexstring
            );

            console.log(`\n✈️ Decoded Flight Status: ${status} `);
            console.log(`   (1 = OnTime, 2 = Delayed, 3 = Cancelled, 4 = Diverted)`);
            console.log(`⏳ Decoded Delay Minutes: ${delayMins}`);
        }

    } catch (e) {
        console.error("\n❌ Simulation Exception thrown:");
        console.error(e);
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
