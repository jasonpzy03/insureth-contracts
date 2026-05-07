import * as fs from 'fs';
import * as path from 'path';

const CONTRACT_ARTIFACT_PATH = 'artifacts/contracts/flight-insurance.sol/FlightDelayInsurance.json';
const CLIENT_PORTAL_CONSTANTS_PATH = '../insureth-frontend/frontend/projects/client-portal/src/app/features/insurance/flight-insurance/constants/flight-insurance-contract.constants.ts';
const BACKOFFICE_CONSTANTS_PATH = '../insureth-frontend/frontend/projects/back-office/src/app/features/contract-admin/flight-insurance-admin.constants.ts';
const NEW_ADDRESS = process.argv[2];

function updateFile(filePath: string, abiConstantName: string) {
    const fullPath = path.resolve(filePath);
    if (!fs.existsSync(fullPath)) {
        console.error(`File not found: ${fullPath}`);
        return;
    }

    const artifact = JSON.parse(fs.readFileSync(CONTRACT_ARTIFACT_PATH, 'utf8'));
    const newAbi = JSON.stringify(artifact.abi, null, 2);

    let content = fs.readFileSync(fullPath, 'utf8');

    // Update Address only when a new deployed address is provided.
    if (NEW_ADDRESS) {
        content = content.replace(
            /export const FLIGHT_INSURANCE_CONTRACT_ADDRESS = '0x[a-fA-F0-9]{40}';/,
            `export const FLIGHT_INSURANCE_CONTRACT_ADDRESS = '${NEW_ADDRESS}';`
        );
    }

    // Update ABI
    // Using a regex to replace everything between the start of the ABI array and its end.
    // Note: This assumes the ABI is the next export and ends with ];
    const abiRegex = new RegExp(`export const ${abiConstantName} = \\[([\\s\\S]*?)\\];`);
    const newAbiExport = `export const ${abiConstantName} = ${newAbi};`;
    
    // Simpler replacement if regex is tricky: find the variable and replace until next export or end of file
    const startMarker = `export const ${abiConstantName} = [`;
    const startIndex = content.indexOf(startMarker);
    if (startIndex !== -1) {
        // Find matching closing bracket
        let depth = 0;
        let endIndex = -1;
        for (let i = startIndex + startMarker.length - 1; i < content.length; i++) {
            if (content[i] === '[') depth++;
            if (content[i] === ']') depth--;
            if (depth === 0) {
                endIndex = i + 1;
                break;
            }
        }
        
        if (endIndex !== -1) {
            const suffix = content[endIndex] === ';' ? ';' : '';
            content = content.substring(0, startIndex) + `export const ${abiConstantName} = ${newAbi}${suffix}` + content.substring(endIndex + suffix.length);
            fs.writeFileSync(fullPath, content);
            console.log(`Updated ABI and Address in ${filePath}`);
        } else {
            console.error(`Could not find end of ABI in ${filePath}`);
        }
    } else {
        console.error(`Could not find ${abiConstantName} in ${filePath}`);
    }
}

console.log("Synchronizing frontends...");
updateFile(CLIENT_PORTAL_CONSTANTS_PATH, 'FLIGHT_INSURANCE_ABI');
updateFile(BACKOFFICE_CONSTANTS_PATH, 'FLIGHT_INSURANCE_ADMIN_ABI');
console.log("Done!");
