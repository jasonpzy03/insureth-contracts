import fs from "node:fs/promises";
import path from "node:path";

const INPUT_DIR = path.resolve("generated", "policy-nft-metadata");
const PINATA_API_URL = "https://api.pinata.cloud/pinning/pinFileToIPFS";

async function buildFormDataFromDirectory(directoryPath: string): Promise<FormData> {
  const formData = new FormData();
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });

  for (const entry of entries) {
    if (!entry.isFile()) {
      continue;
    }

    const fullPath = path.join(directoryPath, entry.name);
    const content = await fs.readFile(fullPath);
    const blob = new Blob([content], { type: "application/json" });
    formData.append("file", blob, entry.name);
  }

  formData.append(
    "pinataMetadata",
    JSON.stringify({
      name: "insureth-policy-nft-metadata"
    })
  );
  formData.append(
    "pinataOptions",
    JSON.stringify({
      cidVersion: 1,
      wrapWithDirectory: true
    })
  );

  return formData;
}

async function main() {
  const pinataJwt = process.env.PINATA_JWT;
  if (!pinataJwt) {
    throw new Error("PINATA_JWT is required");
  }

  await fs.access(INPUT_DIR);

  const formData = await buildFormDataFromDirectory(INPUT_DIR);
  const response = await fetch(PINATA_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${pinataJwt}`
    },
    body: formData
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Pinata upload failed (${response.status}): ${body}`);
  }

  const payload = (await response.json()) as { IpfsHash: string };
  const baseUri = `ipfs://${payload.IpfsHash}/`;

  console.log("Pinata upload successful.");
  console.log(`Metadata directory CID: ${payload.IpfsHash}`);
  console.log(`Set your contract policyTokenBaseURI to: ${baseUri}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
