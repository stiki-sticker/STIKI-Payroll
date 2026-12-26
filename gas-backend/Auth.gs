
/**
 * STIKI Payroll - Authentication Core
 * Password hashing: PBKDF2-HMAC-SHA256
 * Session storage: SHA-256 token hashes
 */

const AUTH_CONFIG = Object.freeze({
  HASH_ITERATIONS: 1000,
  SALT_BYTES: 32,
  MIN_PASSWORD_LENGTH: 6,
  MAX_PASSWORD_LENGTH: 12
});


/* ---------- BYTE UTILITIES ---------- */

function bytesToHex_(bytes) {
  return bytes.map(function (byte) {
    return ((byte & 0xff).toString(16)).padStart(2, "0");
  }).join("");
}

function hexToBytes_(hex) {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("Invalid hexadecimal value.");
  }

  const result = [];

  for (let i = 0; i < hex.length; i += 2) {
    let value = parseInt(hex.substring(i, i + 2), 16);
    result.push(value > 127 ? value - 256 : value);
  }

  return result;
}



/**
 * Generates hexadecimal random data using Apps Script UUID generation.
 * Each UUID contributes 32 hexadecimal characters; excess characters
 * are trimmed to return exactly byteLength * 2 hexadecimal characters.
 */
function generateSecureRandomHex_(byteLength) {
  const length = Number(byteLength);
  if (!Number.isInteger(length) || length < 1 || length > 1024) {
    throw new Error("Invalid secure-random byte length.");
  }

  let hex = "";
  while (hex.length < length * 2) {
    hex += Utilities.getUuid().replace(/-/g, "");
  }

  return hex.substring(0, length * 2).toLowerCase();
}

/* ---------- SALT GENERATION ---------- */

function generateSaltHex_() {
  return generateSecureRandomHex_(AUTH_CONFIG.SALT_BYTES);
}


/* ---------- PASSWORD HASHING ---------- */


function derivePasswordHash_(password, saltHex, iterations) {
  const rounds = iterations || AUTH_CONFIG.HASH_ITERATIONS;

  if (!Number.isInteger(rounds) || rounds < 1) {
    throw new Error("Invalid PBKDF2 iteration count.");
  }

  const passwordBytes = Utilities.newBlob(
    String(password),
    "text/plain"
  ).getBytes();

  const saltBytes = hexToBytes_(saltHex);
  const blockIndex = [0, 0, 0, 1];

  let current = Utilities.computeHmacSha256Signature(
    saltBytes.concat(blockIndex),
    passwordBytes
  );

  const result = current.slice();

  for (let iteration = 1; iteration < rounds; iteration++) {
    current = Utilities.computeHmacSha256Signature(
      current,
      passwordBytes
    );

    for (let i = 0; i < result.length; i++) {
      result[i] ^= current[i];
    }
  }

  return bytesToHex_(result);
}


function hashPassword_(password) {
  if (typeof password !== "string") {
    throw new Error("Password must be text.");
  }

  if (
    password.length < AUTH_CONFIG.MIN_PASSWORD_LENGTH ||
    password.length > AUTH_CONFIG.MAX_PASSWORD_LENGTH
  ) {
    throw new Error("Password must be 6 to 12 characters.");
  }

  const salt = generateSaltHex_();
  const hash = derivePasswordHash_(password, salt);

  return {
    salt: salt,
    hash: hash
  };
}


function constantTimeEqual_(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }

  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);

  for (let i = 0; i < length; i++) {
    difference |=
      (a.charCodeAt(i) || 0) ^
      (b.charCodeAt(i) || 0);
  }

  return difference === 0;
}


function verifyPassword_(password, salt, expectedHash) {
  try {
    if (!password || !salt || !expectedHash) {
      return false;
    }

    const actualHash = derivePasswordHash_(password, salt);

    return constantTimeEqual_(actualHash, expectedHash);

  } catch (error) {
    return false;
  }
}


/* ---------- SESSION TOKENS ---------- */


function generateSessionToken_() {
  // 32 cryptographically secure random bytes = 64 hex characters.
  return generateSecureRandomHex_(32);
}



function hashSessionToken_(token) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(token),
    Utilities.Charset.UTF_8
  );

  return bytesToHex_(digest);
}


/* ---------- CREATE SESSION ---------- */


/* ---------- CREATE SESSION ---------- */

// Internal helper. The caller must already hold the script lock.
function createSessionUnlocked_(userId) {
  if (!userId) {
    throw new Error("User ID is required.");
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.SESSIONS);
  const map = getHeaderMap_(sheet);

  const required = [
    "Session_ID",
    "Token_Hash",
    "User_ID",
    "Created_At",
    "Expires_At",
    "Revoked_At",
    "Account_Generation"
  ];

  requireColumns_(map, required);

  const user = getUserById_(userId);
  if (!user || user.status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE || !user.accountGeneration) throw new Error("Active account generation is required to create a session.");
  const token = generateSessionToken_();
  const now = new Date();

  const expiresAt = new Date(
    now.getTime() +
    APP_CONFIG.AUTH.SESSION_HOURS * 60 * 60 * 1000
  );

  const row = new Array(sheet.getLastColumn()).fill("");

  row[map.Session_ID] = Utilities.getUuid();
  row[map.Token_Hash] = hashSessionToken_(token);
  row[map.User_ID] = userId;
  row[map.Created_At] = now;
  row[map.Expires_At] = expiresAt;
  row[map.Account_Generation] = user.accountGeneration;

  sheet.appendRow(row);

  return {
    token: token,
    expiresAt: expiresAt.toISOString()
  };
}

// Public wrapper. Acquires its own lock for standalone callers.
function createSession_(userId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    return createSessionUnlocked_(userId);
  } finally {
    lock.releaseLock();
  }
}



/* ---------- VALIDATE SESSION ---------- */

function validateSession_(token) {
  if (!token || typeof token !== "string") {
    return null;
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.SESSIONS);
  const map = getHeaderMap_(sheet);

  const required = [
    "Token_Hash",
    "User_ID",
    "Expires_At",
    "Revoked_At",
    "Account_Generation"
  ];

  requireColumns_(map, required);

  const lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    return null;
  }

  const values = sheet.getRange(
    2, 1, lastRow - 1, sheet.getLastColumn()
  ).getValues();

  const tokenHash = hashSessionToken_(token);
  const now = new Date();

  for (let i = 0; i < values.length; i++) {
    const row = values[i];

    if (!constantTimeEqual_(
      String(row[map.Token_Hash] || ""),
      tokenHash
    )) {
      continue;
    }

    if (row[map.Revoked_At]) {
      return null;
    }

    const expiresAt = new Date(row[map.Expires_At]);

    if (
      isNaN(expiresAt.getTime()) ||
      expiresAt <= now
    ) {
      return null;
    }

    const userId = String(row[map.User_ID] || "").trim();
    const generation = String(row[map.Account_Generation] || "").trim();
    if (!userId || !generation) return null;
    const currentUser = getUserById_(userId);
    if (!currentUser || currentUser.status !== APP_CONFIG.ACCOUNT_STATUS.ACTIVE ||
        currentUser.accountGeneration !== generation) return null;
    return { userId: userId, accountGeneration: generation };
  }

  return null;
}


/* ---------- REVOKE SESSION ---------- */

function revokeSession_(token) {
  if (!token) {
    return false;
  }

  const sheet = getSheet_(APP_CONFIG.SHEETS.SESSIONS);
  const map = getHeaderMap_(sheet);

  requireColumns_(map, ["Token_Hash", "Revoked_At"]);

  const lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    return false;
  }

  const tokenHash = hashSessionToken_(token);
  const values = sheet.getRange(
    2, 1, lastRow - 1, sheet.getLastColumn()
  ).getValues();

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    for (let i = 0; i < values.length; i++) {
      const storedHash = String(values[i][map.Token_Hash] || "");

      if (constantTimeEqual_(storedHash, tokenHash)) {
        if (!values[i][map.Revoked_At]) {
          sheet.getRange(i + 2, map.Revoked_At + 1)
            .setValue(new Date());
        }

        return true;
      }
    }
  } finally {
    lock.releaseLock();
  }

  return false;
}


/* ---------- AUTHENTICATION TEST ---------- */

function testAuthenticationCore() {
  const testPassword = "STIKI123";

  const start = Date.now();
  const credentials = hashPassword_(testPassword);

  const validPassword = verifyPassword_(
    testPassword,
    credentials.salt,
    credentials.hash
  );

  const invalidPassword = verifyPassword_(
    "WRONG123",
    credentials.salt,
    credentials.hash
  );

  const elapsed = Date.now() - start;

  Logger.log("Valid password accepted: " + validPassword);
  Logger.log("Wrong password rejected: " + !invalidPassword);
  Logger.log("Hash length: " + credentials.hash.length);
  Logger.log("Salt length: " + credentials.salt.length);
  Logger.log("Hashing and verification time: " + elapsed + " ms");

  if (!validPassword || invalidPassword) {
    throw new Error("Authentication core test failed.");
  }

  Logger.log("Authentication core test passed.");
}


function testPbkdf2StandardVector() {
  const password = "password";
  const salt = "73616c74"; // "salt" in hexadecimal

  // Published PBKDF2-HMAC-SHA256 test vector.
  const expected =
    "120fb6cffcf8b32c43e7225256c4f837" +
    "a86548c92ccc35480805987cb70be17b";

  const actual = derivePasswordHash_(
    password,
    salt,
    1
  );

  Logger.log("Expected: " + expected);
  Logger.log("Actual:   " + actual);
  Logger.log("Test passed: " + (actual === expected));

  if (actual !== expected) {
    throw new Error("PBKDF2 standard test failed.");
  }

  Logger.log("PBKDF2 standard test passed.");
}


function benchmarkPasswordHashing() {
  const password = "STIKI123456";
  const salt = generateSecureRandomHex_(32);

  const iterationCounts = [1000, 5000, 10000];

  iterationCounts.forEach(function (iterations) {
    const start = Date.now();

    derivePasswordHash_(password, salt, iterations);

    const elapsed = Date.now() - start;

    Logger.log(
      iterations + " iterations: " + elapsed + " ms"
    );
  });
}
