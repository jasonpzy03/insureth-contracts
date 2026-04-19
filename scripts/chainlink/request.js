// This script is executed off-chain by the Chainlink nodes (DON)

const flightNumber = args[0];
const apiKey = secrets.airlabsKey;

if (!apiKey) {
    throw Error("Airlabs API key not set in secrets.");
}

// Airlabs API call to search for the specific flight
const url = `https://airlabs.co/api/v9/flight?api_key=${apiKey}&flight_iata=${flightNumber}`;

const apiRequest = Functions.makeHttpRequest({
    url: url,
    method: "GET",
    timeout: 9000,
});

const response = await apiRequest;

if (response.error) {
    throw Error("API Request Failed");
}

const data = response.data;

if (data.error) {
    throw Error(`API Data Error: ${data.error.message || JSON.stringify(data.error)}`);
}

if (!data.response) {
    // 0 = Unknown
    const b = new Uint8Array(64);
    // uint256 status (0) in first 32 bytes
    // int256 delay (0) in next 32 bytes
    return b;
}

// ...

// The /flight endpoint returns an object, /flights returns an array.
const flight = Array.isArray(data.response) ? data.response[0] : data.response;
if (!flight) {
    const b = new Uint8Array(64);
    return b;
}

const apiStatus = (flight.status || "").toLowerCase(); // e.g., "scheduled", "cancelled"
const delayMins = flight.delayed || 0; // Airlabs provides delay in minutes

let finalStatus = 0; // Default Unknown (0)

if (apiStatus === "cancelled") {
    finalStatus = 3; // Cancelled
} else if (delayMins > 0) {
    finalStatus = 2; // Delayed
} else if (apiStatus === "landed" || apiStatus === "arrived") {
    finalStatus = 1; // OnTime
}

// Standard ABI Encoding for (uint256, int256)
// First 32 bytes is the status, next 32 bytes is the delay.
const resultBuf = new Uint8Array(64);

// Helper to write a 32-bit integer to the end of a 32-byte slot (Big Endian)
const writeInt32BE = (arr, offset, value) => {
    arr[offset + 28] = (value >> 24) & 0xff;
    arr[offset + 29] = (value >> 16) & 0xff;
    arr[offset + 30] = (value >> 8) & 0xff;
    arr[offset + 31] = value & 0xff;
};

writeInt32BE(resultBuf, 0, finalStatus);
writeInt32BE(resultBuf, 32, delayMins);

return resultBuf;
