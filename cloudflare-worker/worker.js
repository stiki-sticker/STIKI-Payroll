// STIKI Payroll - Cloudflare production deployment
/**
 * STIKI Payroll - Cloudflare API Gateway
 *
 * Existing services preserved:
 * - Secure random generation
 * - PBKDF2 performance test
 * - PWA -> Cloudflare -> Google Apps Script API bridge
 *
 * Protected administration is routed through authenticated GAS actions.
 * Permanent employee deletion is intentionally disabled pending archive integration.
 *
 * Secrets / bindings:
 * env.STIKI_RANDOM_SECRET
 * env.STIKI_API_BRIDGE_SECRET
 * env.STIKI_FIREBASE_ADMIN (Google Workload Identity federation)
 *
 * Firebase access in this phase is limited to read-only identity lookup.
 * No Firebase deletion or STIKI record deletion action is exposed.
 */

const GAS_API_URL =
  "https://script.google.com/macros/s/AKfycbyL5ocUIUwu3XK2qrzTLIaPMjZozDVheTtaq8bzMVPBROPHtX7Nn0Sh45kSXeuWe1U/exec";

const ALLOWED_ORIGIN =
  "https://stiki-sticker.github.io";

const API_ACTIONS = [
  "health",
  "firebaseLogin",
  "userIdLogin",
  "developerBootstrap",
  "validateSession",
  "logout",
  "listAuditLogs",
  "listUserAccounts",
  "createUserAccount",
  "resetUserPassword",
  "setUserStatus",
  "setEmployeeEditPermission",
  "listEmployees",
  "getEmployeeFormOptions",
  "createEmployee",
  "getEmployeeForEdit",
  "updateEmployee",
  "previewEmployeeRoster",
  "commitEmployeeRoster",
  "listBiometricMappings",
  "listBiometricMappingEmployees",
  "saveBiometricMapping",
  "deactivateBiometricMapping",
  "listAttendanceImportExceptions",
  "resolveAttendanceImportException",
  "createDeliAttendanceImportBatch",
  "listDeliAttendanceImportBatches",
  "getDeliAttendanceImportBatch",
  "approveDeliAttendanceImportBatch",
  "rejectDeliAttendanceImportBatch",
  "commitDeliAttendanceImportBatch",
  "getBusinessOperatingSchedule",
  "saveBusinessOperatingSchedule",
  "listHolidays",
  "saveHoliday",
  "deactivateHoliday",
  "seedPhilippineHolidayCalendar",
  "recordAttendanceEvent",
  "getAttendanceStatus",
  "listAttendanceEvents",
  "listShifts",
  "saveShift",
  "assignShift",
  "listShiftAssignments",
  "listWorkSchedules",
  "saveWorkSchedule",
  "bulkSaveWorkSchedule",
  "getArchiveStatus",
  "runArchiveNow",
  "authorizeFirebaseIdentityVerification"
];

function jsonResponse(data, status, headers) {
  return Response.json(data, {
    status: status || 200,
    headers: {
      "Cache-Control": "no-store",
      ...(headers || {})
    }
  });
}

const FIREBASE_PROJECT_ID = "stiki-payroll";

/**
 * Performs a Firebase Identity Toolkit accounts:lookup request using the
 * existing Google Workload Identity federation binding.
 *
 * The Firebase UID must come only from the GAS authorization response.
 * This helper never deletes, disables, or updates a Firebase identity.
 */
async function lookupFirebaseIdentityReadOnly_(env, firebaseUid) {
  const uid = String(firebaseUid || "").trim();
  if (!uid || uid.length > 128) {
    throw new Error("GAS returned an invalid Firebase identity reference.");
  }
  if (!env.STIKI_FIREBASE_ADMIN ||
      typeof env.STIKI_FIREBASE_ADMIN.fetch !== "function") {
    throw new Error("Firebase read-only identity verification is not configured.");
  }

  const endpoint =
    "https://identitytoolkit.googleapis.com/v1/projects/" +
    FIREBASE_PROJECT_ID +
    "/accounts:lookup";

  const response = await env.STIKI_FIREBASE_ADMIN.fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ localId: [uid] })
  });

  const responseText = await response.text();
  let data;
  try {
    data = responseText ? JSON.parse(responseText) : {};
  } catch (error) {
    throw new Error("Firebase returned an unreadable identity lookup response.");
  }

  if (!response.ok) {
    const firebaseError = String(data?.error?.message || "");
    if (firebaseError === "USER_NOT_FOUND") {
      return { exists: false, verified: true };
    }
    // Do not leak provider response details, UIDs, or account information.
    throw new Error("Firebase identity lookup failed; no account state was changed.");
  }

  const users = Array.isArray(data.users) ? data.users : [];
  const exactMatches = users.filter(user =>
    String(user?.localId || "") === uid
  );

  if (exactMatches.length !== 1) {
    if (users.length === 0) {
      return { exists: false, verified: true };
    }
    throw new Error("Firebase identity lookup returned an unexpected result.");
  }

  return {
    exists: true,
    verified: true,
    emailVerified: exactMatches[0].emailVerified === true,
    disabled: exactMatches[0].disabled === true
  };
}

async function authorizeAndLookupFirebaseIdentity_(env, requestBody) {
  const jobId = String(requestBody?.deletionJobId || "").trim();
  const sessionToken = String(requestBody?.sessionToken || "").trim();

  if (!jobId || jobId.length > 120 || !sessionToken || sessionToken.length > 2048) {
    throw new Error("A valid session and deletion job ID are required.");
  }

  // GAS independently authenticates the session, checks Developer role,
  // validates the ledger/archive/current account, and supplies the UID.
  const authorization = await callGas_(env, {
    action: "authorizeFirebaseIdentityVerification",
    sessionToken: sessionToken,
    deletionJobId: jobId
  });

  if (
    authorization.authorized !== true ||
    authorization.readOnly !== true ||
    authorization.purpose !== "FIREBASE_IDENTITY_EXISTENCE_VERIFICATION" ||
    authorization.deletionJobId !== jobId ||
    !authorization.firebaseUid
  ) {
    throw new Error("STIKI authorization did not approve this Firebase lookup.");
  }

  const lookup = await lookupFirebaseIdentityReadOnly_(
    env,
    authorization.firebaseUid
  );

  // Phase 4C: persist the verified lookup outcome in the append-only
  // Archive_Access_Log. No success is returned unless GAS confirms that
  // the evidence row was written and read back successfully.
  const evidence = await callGas_(env, {
    action: "recordFirebaseIdentityVerificationEvidence",
    sessionToken: sessionToken,
    deletionJobId: jobId,
    firebaseLookupVerified: lookup.verified === true,
    firebaseIdentityExists: lookup.exists === true,
    firebaseEmailVerified: lookup.exists ? lookup.emailVerified === true : null,
    firebaseAccountDisabled: lookup.exists ? lookup.disabled === true : null
  });

  if (
    evidence.phase !== "4C" ||
    evidence.evidenceRecorded !== true ||
    evidence.readBackVerified !== true ||
    evidence.readOnlyFirebaseLookup !== true ||
    evidence.deletionJobId !== jobId ||
    evidence.firebaseLookupVerified !== true ||
    evidence.firebaseIdentityExists !== lookup.exists ||
    typeof evidence.auditRecordId !== "string" ||
    !evidence.auditRecordId
  ) {
    throw new Error("STIKI did not confirm read-back verification evidence; no Phase 4C success was returned.");
  }

  // Never return the Firebase UID, email, or raw Identity Toolkit response.
  return {
    ok: true,
    phase: "4C",
    readOnly: true,
    verified: lookup.verified,
    evidenceRecorded: true,
    evidenceReadBackVerified: true,
    auditRecordId: evidence.auditRecordId,
    firebaseIdentityExists: lookup.exists,
    firebaseEmailVerified: lookup.exists ? lookup.emailVerified : null,
    firebaseAccountDisabled: lookup.exists ? lookup.disabled : null,
    deletionJobId: authorization.deletionJobId,
    employeeId: authorization.employeeId,
    userId: authorization.userId,
    archiveRecordId: authorization.archiveRecordId,
    deletionStatus: authorization.deletionStatus,
    firebaseCleanupStatus: authorization.firebaseCleanupStatus,
    authorizedBy: authorization.authorizedBy,
    sourceRecordsChanged: 0,
    ledgerRowsChanged: 0,
    archiveAccessLogRowsAdded: 1,
    firebaseIdentitiesChanged: 0,
    sessionsChanged: 0,
    payrollOrAttendanceChanged: false,
    emailReuseAllowed: false,
    permanentDeletionAuthorized: false,
    permanentDeletionPerformed: false,
    nextStep: "Firebase identity lookup was verified and its evidence was recorded. No Firebase or STIKI account deletion has occurred."
  };
}

async function callGas_(env, payload) {
  if (!env.STIKI_API_BRIDGE_SECRET) {
    throw new Error("API bridge is not configured.");
  }

  const response = await fetch(GAS_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...payload,
      bridgeSecret: env.STIKI_API_BRIDGE_SECRET
    }),
    redirect: "follow"
  });

  const responseText = await response.text();
  let data;
  try {
    data = JSON.parse(responseText);
  } catch (error) {
    throw new Error("Invalid response from Google Apps Script.");
  }

  if (!response.ok || !data || data.ok !== true) {
    const message = data && data.error
      ? String(data.error)
      : "The STIKI backend rejected the request.";
    const failure = new Error(message);
    failure.backendRejected = true;
    throw failure;
  }

  return data;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");

    if (origin && origin !== ALLOWED_ORIGIN) {
      return jsonResponse(
        { ok: false, error: "Origin not allowed." },
        403
      );
    }

    const corsHeaders = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };

    const respond = (data, status) =>
      jsonResponse(data, status || 200, origin ? corsHeaders : {});

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    if (request.method !== "POST") {
      return respond({ ok: false, error: "Method not allowed." }, 405);
    }

    // Deli attendance batches carry per-punch source evidence and need a
    // larger request allowance than ordinary interactive API actions.
    const contentLength = Number(
      request.headers.get("Content-Length") || 0
    );
    const maxRequestBytes = 5 * 1024 * 1024;
    if (contentLength > maxRequestBytes) {
      return respond({ ok: false, error: "Request too large." }, 413);
    }

    let rawBody;
    try {
      rawBody = await request.text();
    } catch (error) {
      return respond({ ok: false, error: "Invalid request body." }, 400);
    }
    const requestBytes = new TextEncoder().encode(rawBody).byteLength;
    if (requestBytes > maxRequestBytes) {
      return respond({ ok: false, error: "Request too large." }, 413);
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch (error) {
      return respond({ ok: false, error: "Invalid JSON." }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ ok: false, error: "Invalid request body." }, 400);
    }

    const action = String(body.action || "").trim();
    const deliImportActions = new Set([
      "createDeliAttendanceImportBatch",
      "listDeliAttendanceImportBatches",
      "getDeliAttendanceImportBatch",
      "approveDeliAttendanceImportBatch",
      "rejectDeliAttendanceImportBatch",
      "commitDeliAttendanceImportBatch"
    ]);
    if (!deliImportActions.has(action) && requestBytes > 65536) {
      return respond({ ok: false, error: "Request too large." }, 413);
    }

    // Existing secure random generation service.
    if (!action || action === "random") {
      const suppliedKey = request.headers.get("X-STIKI-KEY");
      if (!env.STIKI_RANDOM_SECRET ||
          suppliedKey !== env.STIKI_RANDOM_SECRET) {
        return respond({ ok: false, error: "Unauthorized." }, 401);
      }

      const length = Number(body.length);
      if (!Number.isInteger(length) || length < 16 || length > 64) {
        return respond({
          ok: false,
          error: "Length must be 16 to 64 bytes."
        }, 400);
      }

      const bytes = crypto.getRandomValues(new Uint8Array(length));
      const hex = Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");

      return respond({ ok: true, hex }, 200);
    }

    // Existing temporary PBKDF2 performance test.
    if (action === "test-pbkdf2") {
      const suppliedKey = request.headers.get("X-STIKI-KEY");
      if (!env.STIKI_RANDOM_SECRET ||
          suppliedKey !== env.STIKI_RANDOM_SECRET) {
        return respond({ ok: false, error: "Unauthorized." }, 401);
      }

      const iterations = Number(body.iterations);
      if (!Number.isInteger(iterations) ||
          iterations < 1000 || iterations > 100000) {
        return respond({ ok: false, error: "Invalid iteration count." }, 400);
      }

      const encoder = new TextEncoder();
      const password = encoder.encode("STIKI-Test-Only-123");
      const salt = crypto.getRandomValues(new Uint8Array(32));
      const start = performance.now();

      const key = await crypto.subtle.importKey(
        "raw", password, "PBKDF2", false, ["deriveBits"]
      );
      const derived = await crypto.subtle.deriveBits(
        {
          name: "PBKDF2",
          hash: "SHA-256",
          salt: salt,
          iterations: iterations
        },
        key,
        256
      );

      const elapsed = performance.now() - start;
      return respond({
        ok: true,
        algorithm: "PBKDF2-HMAC-SHA256",
        iterations: iterations,
        elapsedMs: Math.round(elapsed * 100) / 100,
        hashLength: derived.byteLength * 2
      }, 200);
    }

    // Phase 3B: authenticated, read-only Firebase identity existence check.
    // This path performs GAS authorization first and then accounts:lookup only.
    if (action === "authorizeFirebaseIdentityVerification") {
      try {
        const result = await authorizeAndLookupFirebaseIdentity_(env, body);
        return respond(result, 200);
      } catch (error) {
        return respond({
          ok: false,
          error: error.backendRejected
            ? error.message
            : String(error?.message || "Read-only Firebase verification failed.")
        }, error.backendRejected ? 400 : 502);
      }
    }

    if (!API_ACTIONS.includes(action)) {
      return respond({ ok: false, error: "Unknown action." }, 400);
    }

    try {
      const responseData = await callGas_(env, body);
      return respond(responseData, 200);
    } catch (error) {
      return respond({
        ok: false,
        error: error.backendRejected
          ? error.message
          : "Unable to reach the STIKI backend."
      }, error.backendRejected ? 400 : 502);
    }
  }
};
