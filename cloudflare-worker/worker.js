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
 * Secrets:
 * env.STIKI_RANDOM_SECRET
 * env.STIKI_API_BRIDGE_SECRET
 *
 * Firebase administrative deletion is intentionally not exposed by this Worker.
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
