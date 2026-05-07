import { network } from "hardhat";
import fs from "node:fs/promises";
import path from "node:path";

type FlightStatusLabel = "Unknown" | "On Time" | "Delayed" | "Cancelled";

const OUTPUT_DIR = path.resolve("generated", "policy-nft-metadata");

function statusLabel(status: number): FlightStatusLabel {
  switch (status) {
    case 1:
      return "On Time";
    case 2:
      return "Delayed";
    case 3:
      return "Cancelled";
    default:
      return "Unknown";
  }
}

function isoDateFromSeconds(value: bigint | number): string {
  return new Date(Number(value) * 1000).toISOString();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

function buildPolicySvg(input: {
  policyId: string;
  flightNumber: string;
  origin: string;
  destination: string;
  departureTimeIso: string;
  contractAddress: string;
}): string {
  const route = `${input.origin} -> ${input.destination}`;
  const contractShort = `${input.contractAddress.slice(0, 6)}...${input.contractAddress.slice(-4)}`;

  return `
<svg width="1200" height="1200" viewBox="0 0 1200 1200" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="bg" x1="110" y1="80" x2="1090" y2="1120" gradientUnits="userSpaceOnUse">
      <stop stop-color="#F5EEFF"/>
      <stop offset="0.52" stop-color="#EDE7FF"/>
      <stop offset="1" stop-color="#EAF7FF"/>
    </linearGradient>
    <linearGradient id="accent" x1="154" y1="180" x2="1000" y2="1000" gradientUnits="userSpaceOnUse">
      <stop stop-color="#8732FB"/>
      <stop offset="1" stop-color="#2FC3FF"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="1200" rx="64" fill="url(#bg)"/>
  <rect x="72" y="72" width="1056" height="1056" rx="44" fill="#FFFFFF" fill-opacity="0.78" stroke="#E7D9FF" stroke-width="2"/>
  <rect x="118" y="118" width="264" height="46" rx="23" fill="#F1E7FF"/>
  <text x="154" y="149" fill="#7A2EF0" font-family="Arial, sans-serif" font-size="22" font-weight="700">Insureth Policy NFT</text>

  <text x="118" y="255" fill="#171B24" font-family="Arial, sans-serif" font-size="72" font-weight="800">${escapeXml(input.flightNumber)}</text>
  <text x="118" y="320" fill="#5E667A" font-family="Arial, sans-serif" font-size="30" font-weight="600">${escapeXml(route)}</text>

  <rect x="118" y="390" width="964" height="2" fill="#EEE7FF"/>

  <text x="118" y="470" fill="#8A90A2" font-family="Arial, sans-serif" font-size="22" font-weight="700">TOKEN ID</text>
  <text x="118" y="518" fill="#171B24" font-family="Arial, sans-serif" font-size="38" font-weight="800">#${escapeXml(input.policyId)}</text>

  <text x="118" y="620" fill="#8A90A2" font-family="Arial, sans-serif" font-size="22" font-weight="700">DEPARTURE</text>
  <text x="118" y="668" fill="#171B24" font-family="Arial, sans-serif" font-size="34" font-weight="700">${escapeXml(input.departureTimeIso)}</text>

  <text x="118" y="770" fill="#8A90A2" font-family="Arial, sans-serif" font-size="22" font-weight="700">STANDARD</text>
  <text x="118" y="818" fill="#171B24" font-family="Arial, sans-serif" font-size="34" font-weight="700">ERC-721 Soulbound</text>

  <rect x="700" y="448" width="300" height="300" rx="42" fill="url(#accent)"/>
  <path d="M830 510L905 555V645C905 706 872 762 818 792C764 762 731 706 731 645V555L806 510C813 506 823 506 830 510Z" fill="white" fill-opacity="0.92"/>
  <path d="M814 592C781 592 754 618 754 651C754 688 781 712 814 712C847 712 874 688 874 651C874 618 847 592 814 592ZM814 692C792 692 774 674 774 651C774 628 792 612 814 612C836 612 854 628 854 651C854 674 836 692 814 692Z" fill="#7B31F5"/>
  <path d="M794 650H834" stroke="#7B31F5" stroke-width="18" stroke-linecap="round"/>
  <path d="M814 631V669" stroke="#7B31F5" stroke-width="18" stroke-linecap="round"/>

  <rect x="118" y="976" width="964" height="84" rx="28" fill="#F7F4FF"/>
  <text x="152" y="1028" fill="#6F5A94" font-family="Arial, sans-serif" font-size="24" font-weight="700">Contract ${escapeXml(contractShort)}</text>
  <text x="852" y="1028" fill="#6F5A94" font-family="Arial, sans-serif" font-size="24" font-weight="700">Non-transferable proof of cover</text>
</svg>`.trim();
}

async function main() {
  const contractAddress = process.env.FLIGHT_INSURANCE_CONTRACT_ADDRESS;
  if (!contractAddress) {
    throw new Error("FLIGHT_INSURANCE_CONTRACT_ADDRESS is required");
  }

  const { ethers } = await network.connect();
  const contract = await ethers.getContractAt("FlightDelayInsurance", contractAddress);

  const nextPolicyId = await contract.nextPolicyId();
  const totalPolicies = Number(nextPolicyId);

  await fs.rm(OUTPUT_DIR, { recursive: true, force: true });
  await fs.mkdir(OUTPUT_DIR, { recursive: true });

  console.log(`Exporting ${totalPolicies} policy NFT metadata file(s) to ${OUTPUT_DIR}`);

  for (let policyId = 0; policyId < totalPolicies; policyId++) {
    const [policy, owner] = await Promise.all([
      contract.policies(policyId),
      contract.ownerOf(policyId)
    ]);
    const risk = await contract.risks(policy.riskKey);

    const policyIdText = String(policyId);
    const departureIso = isoDateFromSeconds(risk.departureTime);
    const status = Number(risk.status);
    const delayMinutes = Number(risk.delayMinutes);
    const payoutAmountEth = ethers.formatEther(policy.payoutAmount);
    const premiumEth = ethers.formatEther(policy.premium);

    const svg = buildPolicySvg({
      policyId: policyIdText,
      flightNumber: risk.flightNumber,
      origin: risk.origin,
      destination: risk.destination,
      departureTimeIso: departureIso,
      contractAddress
    });

    const metadata = {
      name: `Insureth Flight Policy #${policyIdText}`,
      description:
        "Soulbound NFT representing an Insureth flight delay insurance policy. Non-transferable and tied to the purchasing wallet as on-chain proof of policy ownership.",
      image: svgDataUri(svg),
      external_url: `${"https://sepolia.etherscan.io"}/token/${contractAddress}?a=${policyIdText}`,
      attributes: [
        { trait_type: "Policy ID", value: policyIdText },
        { trait_type: "Policy Type", value: "Flight Delay Insurance" },
        { trait_type: "Flight Number", value: risk.flightNumber },
        { trait_type: "Origin", value: risk.origin },
        { trait_type: "Destination", value: risk.destination },
        { trait_type: "Departure Time (UTC)", value: departureIso },
        { trait_type: "Status", value: statusLabel(status) },
        { trait_type: "Delay Minutes", value: delayMinutes },
        { trait_type: "Premium (ETH)", value: premiumEth },
        { trait_type: "Payout Amount (ETH)", value: payoutAmountEth },
        { trait_type: "Resolved", value: Boolean(risk.resolved) ? "Yes" : "No" },
        { trait_type: "Claimed", value: Boolean(policy.claimed) ? "Yes" : "No" },
        { trait_type: "Transferability", value: "Soulbound" },
        { trait_type: "Owner", value: owner }
      ]
    };

    await fs.writeFile(
      path.join(OUTPUT_DIR, policyIdText),
      JSON.stringify(metadata, null, 2),
      "utf8"
    );
  }

  console.log("Policy NFT metadata export complete.");
  console.log(`Next step: pin the folder ${OUTPUT_DIR} to IPFS and set policyTokenBaseURI to ipfs://<CID>/`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
