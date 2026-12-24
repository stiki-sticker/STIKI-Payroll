// STIKI Payroll - Cloudflare production deployment
/**
 * STIKI Payroll - Cloudflare API Gateway
 *
 * Existing services preserved:
 * - Secure random generation
 * - PBKDF2 performance test
 * - PWA -> Cloudflare -> Google Apps Script API bridge
 *
 * Protected administration:
 * - Developer-only permanent Firebase employee identity deletion
 *
 * Secrets:
 * env.STIKI_RANDOM_SECRET
 * env.STIKI_API_BRIDGE_SECRET
 *
 * Federated credential binding:
 * env.STIKI_FIREBASE_ADMIN (Google Cloud Workload Identity Federation)
 */

const GAS_API_URL =
  "https://script.google.com/macros/s/AKfycbyL5ocUIUwu3XK2qrzTLIaPMjZozDVheTtaq8bzMVPBROPHtX7Nn0Sh45kSXeuWe1U/exec";

const ALLOWED_ORIGIN =
  "https://stiki-sticker.github.io";

const FIREBASE_PROJECT_ID = "stiki-payroll";
const FIREBASE_DELETE_URL =
  "https://identitytoolkit.googleapis.com/v1/projects/" +
  FIREBASE_PROJECT_ID +
  "/accounts:delete";

const API_ACTIONS = [
  "health",
  "firebaseLogin",
  "userIdLogin",
  "developerBootstrap",
  "validateSession",
  "logout",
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
  "runArchiveNow"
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

/**
 * Two-phase deletion:
 * 1. GAS validates the active developer session, exact typed confirmation,
 *    employee status, linked EMPLOYEE account, email mapping and Firebase UID.
 * 2. Google Identity Toolkit deletes by Firebase UID (never by email).
 * 3. GAS revalidates the mapping, revokes sessions, clears PII/credentials,
 *    preserves historical IDs and writes an audit event.
 *
 * A retry after Firebase deletion is safe: only the exact USER_NOT_FOUND
 * response is treated as an already-completed Firebase deletion.
 */
async function permanentlyDeleteEmployee_(body, env) {
  if (!env.STIKI_FIREBASE_ADMIN ||
      typeof env.STIKI_FIREBASE_ADMIN.fetch !== "function") {
    return {
      status: 503,
      data: {
        ok: false,
        error: "Firebase administration is not configured on this Worker yet."
      }
    };
  }

  const employeeId = String(body.employeeId || "").trim().toUpperCase();
  const confirmation = String(body.confirmation || "");
  if (!employeeId || confirmation !== "DELETE " + employeeId) {
    return {
      status: 400,
      data: { ok: false, error: "Type DELETE followed by the exact Employee ID." }
    };
  }

  let prepared;
  try {
    prepared = await callGas_(env, {
      action: "preparePermanentEmployeeDeletion",
      sessionToken: body.sessionToken,
      employeeId: employeeId,
      confirmation: confirmation
    });
  } catch (error) {
    return {
      status: error.backendRejected ? 400 : 502,
      data: {
        ok: false,
        error: error.backendRejected
          ? error.message
          : "Unable to verify the employee with the STIKI backend."
      }
    };
  }

  const userId = String(prepared.userId || "").trim();
  if (prepared.alreadyFinalized === true &&
      String(prepared.employeeId || "").trim().toUpperCase() === employeeId &&
      userId) {
    return {
      status: 200,
      data: {
        ok: true,
        employeeId: employeeId,
        userId: userId,
        status: "ARCHIVED",
        firebaseIdentityDeleted: true,
        personalDataCleared: true,
        message: "This employee's Firebase identity and personal profile data were already permanently deleted."
      }
    };
  }

  const firebaseUid = String(prepared.firebaseUid || "").trim();
  if (!firebaseUid || !userId ||
      String(prepared.employeeId || "").trim().toUpperCase() !== employeeId) {
    return {
      status: 502,
      data: { ok: false, error: "The STIKI backend returned incomplete deletion verification." }
    };
  }

  let firebaseDeleted = false;
  try {
    const firebaseResponse = await env.STIKI_FIREBASE_ADMIN.fetch(
      FIREBASE_DELETE_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ localId: firebaseUid })
      }
    );

    const firebaseText = await firebaseResponse.text();
    let firebaseData = {};
    try {
      firebaseData = JSON.parse(firebaseText || "{}");
    } catch (error) {
      firebaseData = {};
    }

    if (firebaseResponse.ok) {
      firebaseDeleted = true;
    } else {
      const providerMessage = String(
        firebaseData && firebaseData.error && firebaseData.error.message || ""
      );
      if (/(^|[^A-Z0-9_])USER_NOT_FOUND([^A-Z0-9_]|$)/i.test(providerMessage)) {
        // Safe retry path: the identity was deleted in a previous attempt,
        // but the Sheet finalization did not finish.
        firebaseDeleted = true;
      } else {
        return {
          status: 502,
          data: {
            ok: false,
            error: "Firebase did not confirm deletion. STIKI records were not changed."
          }
        };
      }
    }
  } catch (error) {
    return {
      status: 502,
      data: {
        ok: false,
        error: "Unable to contact Firebase. STIKI records were not changed."
      }
    };
  }

  if (!firebaseDeleted) {
    return {
      status: 502,
      data: { ok: false, error: "Firebase deletion could not be verified." }
    };
  }

  try {
    const finalized = await callGas_(env, {
      action: "finalizePermanentEmployeeDeletion",
      sessionToken: body.sessionToken,
      employeeId: employeeId,
      userId: userId,
      firebaseUid: firebaseUid,
      confirmation: confirmation
    });

    return {
      status: 200,
      data: {
        ok: true,
        employeeId: employeeId,
        userId: userId,
        status: finalized.status || "ARCHIVED",
        firebaseIdentityDeleted: true,
        personalDataCleared: true,
        message: finalized.message ||
          "Firebase identity deleted and linked personal profile data cleared."
      }
    };
  } catch (error) {
    // The UID remains in Sheets if finalization failed, allowing a safe retry.
    // On retry Google returns USER_NOT_FOUND and the exact case is accepted.
    return {
      status: 502,
      data: {
        ok: false,
        error: "Firebase identity deletion was completed, but STIKI cleanup did not finish. Retry this same deletion to complete cleanup."
      }
    };
  }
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

    const contentLength = Number(
      request.headers.get("Content-Length") || 0
    );
    if (contentLength > 65536) {
      return respond({ ok: false, error: "Request too large." }, 413);
    }

    let body;
    try {
      body = await request.json();
    } catch (error) {
      return respond({ ok: false, error: "Invalid JSON." }, 400);
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ ok: false, error: "Invalid request body." }, 400);
    }

    const action = String(body.action || "").trim();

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

    // TEMPORARY, READ-ONLY federated credential diagnostic.
    // Looks up one deliberately nonexistent UID and returns no account data.
    // Remove this route after the authorization test is complete.
    if (action === "testFirebaseAdmin") {
      if (!env.STIKI_FIREBASE_ADMIN ||
          typeof env.STIKI_FIREBASE_ADMIN.fetch !== "function") {
        return respond({
          ok: false,
          authorized: false,
          error: "Firebase administration binding is unavailable."
        }, 503);
      }

      try {
        const probeResponse = await env.STIKI_FIREBASE_ADMIN.fetch(
          "https://identitytoolkit.googleapis.com/v1/accounts:lookup",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              targetProjectId: FIREBASE_PROJECT_ID,
              localId: ["__stiki_federation_probe_nonexistent__"]
            })
          }
        );

        if (!probeResponse.ok) {
          const googleErrorText = await probeResponse.text();
          let googleError = {};

          try {
            googleError = JSON.parse(googleErrorText);
          } catch (error) {
            googleError = {};
          }

          const googleMessage = String(
            googleError?.error?.message || "No Google error message returned."
          ).slice(0, 500);

          const googleReason = String(
            googleError?.error?.status || "UNKNOWN"
          ).slice(0, 100);

          console.error(
            "STIKI Firebase lookup rejected:",
            probeResponse.status,
            googleReason,
            googleMessage
          );

          return respond({
            ok: false,
            authorized: false,
            googleStatus: probeResponse.status,
            googleReason,
            googleMessage
          }, 502);
        }

        const probeData = await probeResponse.json();
        return respond({
          ok: true,
          authorized: true,
          googleStatus: probeResponse.status,
          probeMatchedNoAccounts: !Array.isArray(probeData.users) || probeData.users.length === 0,
          message: "Federated authentication and read-only Identity Toolkit access succeeded."
        }, 200);
      } catch (error) {
        // Log only the exception class and message; never log request credentials.
        console.error(
          "STIKI Firebase admin diagnostic failed:",
          error && error.name ? error.name : "Error",
          error && error.message ? String(error.message).slice(0, 300) : "No message"
        );
        return respond({
          ok: false,
          authorized: false,
          error: "Federated credential exchange or Google API request failed."
        }, 502);
      }
    }

    // The permanent-deletion route is deliberately not included in the
    // ordinary action allowlist and never returns the Firebase UID to the PWA.
    if (action === "permanentlyDeleteEmployee") {
      const result = await permanentlyDeleteEmployee_(body, env);
      return respond(result.data, result.status);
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
