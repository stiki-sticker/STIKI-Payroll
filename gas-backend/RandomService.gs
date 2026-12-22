
/**
 * STIKI Payroll - Secure Random Service
 * Requests cryptographically secure random bytes from Cloudflare.
 */

function generateSecureRandomHex_(byteLength) {
  if (!Number.isInteger(byteLength) || byteLength < 16 || byteLength > 64) {
    throw new Error("Random byte length must be between 16 and 64.");
  }

  const properties = PropertiesService.getScriptProperties();

  const workerUrl = properties.getProperty("STIKI_RANDOM_WORKER_URL");
  const secret = properties.getProperty("STIKI_RANDOM_SECRET");

  if (!workerUrl || !secret) {
    throw new Error("Random service configuration is missing.");
  }

  const response = UrlFetchApp.fetch(workerUrl, {
    method: "post",
    contentType: "application/json",
    headers: {
      "X-STIKI-KEY": secret
    },
    payload: JSON.stringify({ length: byteLength }),
    muteHttpExceptions: true
  });

  const status = response.getResponseCode();

  if (status !== 200) {
    throw new Error("Random service request failed. HTTP " + status);
  }

  const result = JSON.parse(response.getContentText());

  if (!result.ok || typeof result.hex !== "string") {
    throw new Error("Random service returned an invalid response.");
  }

  const expectedLength = byteLength * 2;

  if (
    result.hex.length !== expectedLength ||
    !/^[0-9a-f]+$/i.test(result.hex)
  ) {
    throw new Error("Random service returned invalid random bytes.");
  }

  return result.hex.toLowerCase();
}

/**
 * Run manually to verify the connection.
 */
function testSecureRandomService() {
  const randomHex = generateSecureRandomHex_(32);

  Logger.log("Connection successful.");
  Logger.log("Generated character count: " + randomHex.length);

  return true;
}
