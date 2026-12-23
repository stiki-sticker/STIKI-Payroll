/**
 * STIKI Payroll - Cloudflare API Gateway
 *
 * Existing services:
 * - Secure random generation
 * - PBKDF2 performance test
 *
 * API services:
 * - GitHub Pages PWA -> Cloudflare -> Google Apps Script
 *
 * Secrets:
 * env.STIKI_RANDOM_SECRET
 * env.STIKI_API_BRIDGE_SECRET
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

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");

    // Reject browser requests from other origins.
    if (origin && origin !== ALLOWED_ORIGIN) {
      return Response.json(
        { ok: false, error: "Origin not allowed." },
        { status: 403 }
      );
    }

    const corsHeaders = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin"
    };

    const respond = (data, status = 200) =>
      Response.json(data, {
        status,
        headers: {
          ...(origin ? corsHeaders : {}),
          "Cache-Control": "no-store"
        }
      });

    // CORS preflight.
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders
      });
    }

    if (request.method !== "POST") {
      return respond(
        { ok: false, error: "Method not allowed." },
        405
      );
    }

    // Reject unusually large request bodies.
    const contentLength = Number(
      request.headers.get("Content-Length") || 0
    );

    if (contentLength > 65536) {
      return respond(
        { ok: false, error: "Request too large." },
        413
      );
    }

    let body;

    try {
      body = await request.json();
    } catch (error) {
      return respond(
        { ok: false, error: "Invalid JSON." },
        400
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body)
    ) {
      return respond(
        { ok: false, error: "Invalid request body." },
        400
      );
    }

    const action = String(body.action || "").trim();

    /**
     * EXISTING SERVICE 1:
     * Secure random generation.
     *
     * GAS sends this request using X-STIKI-KEY.
     */
    if (!action || action === "random") {
      const suppliedKey =
        request.headers.get("X-STIKI-KEY");

      if (
        !env.STIKI_RANDOM_SECRET ||
        suppliedKey !== env.STIKI_RANDOM_SECRET
      ) {
        return respond(
          { ok: false, error: "Unauthorized." },
          401
        );
      }

      const length = Number(body.length);

      if (
        !Number.isInteger(length) ||
        length < 16 ||
        length > 64
      ) {
        return respond({
          ok: false,
          error: "Length must be 16 to 64 bytes."
        }, 400);
      }

      const bytes = crypto.getRandomValues(
        new Uint8Array(length)
      );

      const hex = Array.from(bytes)
        .map(byte => byte.toString(16).padStart(2, "0"))
        .join("");

      return respond({
        ok: true,
        hex
      });
    }

    /**
     * EXISTING SERVICE 2:
     * Temporary PBKDF2 performance test.
     */
    if (action === "test-pbkdf2") {
      const suppliedKey =
        request.headers.get("X-STIKI-KEY");

      if (
        !env.STIKI_RANDOM_SECRET ||
        suppliedKey !== env.STIKI_RANDOM_SECRET
      ) {
        return respond(
          { ok: false, error: "Unauthorized." },
          401
        );
      }

      const iterations = Number(body.iterations);

      if (
        !Number.isInteger(iterations) ||
        iterations < 1000 ||
        iterations > 100000
      ) {
        return respond({
          ok: false,
          error: "Invalid iteration count."
        }, 400);
      }

      const encoder = new TextEncoder();

      const password = encoder.encode(
        "STIKI-Test-Only-123"
      );

      const salt = crypto.getRandomValues(
        new Uint8Array(32)
      );

      const start = performance.now();

      const key = await crypto.subtle.importKey(
        "raw",
        password,
        "PBKDF2",
        false,
        ["deriveBits"]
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
      });
    }

    /**
     * API SERVICE:
     * Forward approved PWA API actions to GAS.
     *
     * Includes:
     * - Authentication and account actions
     * - Employee directory
     * - Employee onboarding form options
     * - Employee creation
     * - Employee record editing
     * - Employee edit permission management
     */
    if (!API_ACTIONS.includes(action)) {
      return respond(
        { ok: false, error: "Unknown action." },
        400
      );
    }

    if (!env.STIKI_API_BRIDGE_SECRET) {
      return respond(
        { ok: false, error: "API bridge is not configured." },
        500
      );
    }

    try {
      // The bridge secret is added only inside Cloudflare.
      // It is never supplied by or returned to the browser.
      const gasPayload = {
        ...body,
        bridgeSecret: env.STIKI_API_BRIDGE_SECRET
      };

      const gasResponse = await fetch(GAS_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(gasPayload),
        redirect: "follow"
      });

      const responseText = await gasResponse.text();

      let responseData;

      try {
        responseData = JSON.parse(responseText);
      } catch (error) {
        return respond({
          ok: false,
          error: "Invalid response from Google Apps Script."
        }, 502);
      }

      return respond(
        responseData,
        gasResponse.ok ? 200 : gasResponse.status
      );

    } catch (error) {
      return respond({
        ok: false,
        error: "Unable to reach the STIKI backend."
      }, 502);
    }
  }
};