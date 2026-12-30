
/**
 * STIKI Payroll - Firebase Authentication
 *
 * Verifies Firebase ID tokens using Google's Identity Toolkit API.
 * Validates token claims against the verified Firebase identity.
 *
 * Firebase Project: stiki-payroll
 */

const FIREBASE_AUTH_CONFIG = Object.freeze({
  PROJECT_ID: "stiki-payroll",
  LOOKUP_URL:
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup"
});


/**
 * Verifies a Firebase ID token.
 *
 * Google Identity Toolkit validates the token.
 * JWT claims are additionally checked against the verified identity.
 */
function verifyFirebaseIdToken_(idToken) {
  if (
    typeof idToken !== "string" ||
    !idToken.trim()
  ) {
    throw new Error("Authentication required.");
  }

  const token = idToken.trim();
  const tokenParts = token.split(".");

  if (
    tokenParts.length !== 3 ||
    tokenParts.some(function(part) {
      return !part;
    })
  ) {
    throw new Error("Invalid authentication token.");
  }

  const apiKey = PropertiesService
    .getScriptProperties()
    .getProperty("FIREBASE_WEB_API_KEY");

  if (!apiKey) {
    throw new Error("Firebase configuration is missing.");
  }

  // 1. Ask Google's verified identity service to validate the token.
  let response;

  try {
    response = UrlFetchApp.fetch(
      FIREBASE_AUTH_CONFIG.LOOKUP_URL +
        "?key=" + encodeURIComponent(apiKey),
      {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify({
          idToken: token
        }),
        muteHttpExceptions: true
      }
    );
  } catch (error) {
    console.error(
      "Firebase verification request failed: " + String(error)
    );

    throw new Error(
      "Authentication verification is temporarily unavailable."
    );
  }

  if (response.getResponseCode() !== 200) {
    throw new Error("Invalid or expired authentication.");
  }

  let result;

  try {
    result = JSON.parse(response.getContentText());
  } catch (error) {
    throw new Error(
      "Firebase returned an invalid verification response."
    );
  }

  if (
    !result.users ||
    !Array.isArray(result.users) ||
    result.users.length !== 1
  ) {
    throw new Error(
      "Authentication could not be verified."
    );
  }

  const firebaseUser = result.users[0];

  // 2. Decode claims only after obtaining Google's verification response.
  const claims = decodeFirebaseTokenPayload_(token);

  const now = Math.floor(Date.now() / 1000);

  // 3. Validate verified Firebase identity.
  if (
    !firebaseUser.localId ||
    firebaseUser.disabled === true ||
    firebaseUser.emailVerified !== true
  ) {
    throw new Error("Email verification is required.");
  }

  const verifiedEmail = String(
    firebaseUser.email || ""
  ).trim().toLowerCase();

  const claimEmail = String(
    claims.email || ""
  ).trim().toLowerCase();

  // 4. Validate JWT claims against the verified Firebase identity.
  if (
    claims.aud !== FIREBASE_AUTH_CONFIG.PROJECT_ID ||
    claims.iss !==
      "https://securetoken.google.com/" +
      FIREBASE_AUTH_CONFIG.PROJECT_ID ||
    claims.sub !== firebaseUser.localId ||
    !Number.isFinite(claims.exp) ||
    !Number.isFinite(claims.iat) ||
    !Number.isFinite(claims.auth_time) ||
    claims.exp <= now ||
    claims.iat > now ||
    claims.auth_time > now ||
    claims.auth_time <= 0 ||
    claims.email_verified !== true ||
    !verifiedEmail ||
    claimEmail !== verifiedEmail
  ) {
    throw new Error("Invalid Firebase token claims.");
  }

  // 5. Return trusted identity information.
  return {
    uid: firebaseUser.localId,
    email: verifiedEmail,
    emailVerified: true,
    displayName: firebaseUser.displayName || "",
    authTime: claims.auth_time
  };
}


/**
 * Decodes the payload of a Firebase JWT.
 *
 * This function DOES NOT independently verify a JWT signature.
 * Signature and token validity are checked through Google's
 * accounts:lookup endpoint in verifyFirebaseIdToken_().
 */
function decodeFirebaseTokenPayload_(token) {
  if (
    typeof token !== "string" ||
    !token.trim()
  ) {
    throw new Error("Invalid Firebase token.");
  }

  const parts = token.split(".");

  if (
    parts.length !== 3 ||
    !parts[1]
  ) {
    throw new Error("Invalid Firebase token structure.");
  }

  try {
    const payloadBytes = Utilities.base64DecodeWebSafe(
      parts[1]
    );

    const payloadText = Utilities
      .newBlob(payloadBytes)
      .getDataAsString("UTF-8");

    const claims = JSON.parse(payloadText);

    if (
      !claims ||
      typeof claims !== "object" ||
      Array.isArray(claims)
    ) {
      throw new Error("Invalid token payload.");
    }

    return claims;

  } catch (error) {
    console.error(
      "Firebase token payload decoding failed: " + String(error)
    );

    throw new Error(
      "Unable to decode Firebase authentication token."
    );
  }
}
