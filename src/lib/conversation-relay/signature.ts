import crypto from "node:crypto";

export type WebhookParams = Record<string, string | string[] | undefined>;

/**
 * Computes the official Twilio HMAC-SHA1 Base64 signature:
 * 1. Starts with the full webhook URL (including query string).
 * 2. Sorts POST form keys in Unix ASCII order (case-sensitive code-point order).
 * 3. Appends each key and value with zero delimiters.
 * 4. Signs with HMAC-SHA1 using the primary Twilio Auth Token and Base64-encodes.
 */
export function computeTwilioSignature(
  authToken: string,
  url: string,
  params: WebhookParams = {}
): string {
  let payload = url;
  const sortedKeys = Object.keys(params).sort();

  for (const key of sortedKeys) {
    const val = params[key];
    if (val === undefined) continue;
    if (Array.isArray(val)) {
      const sortedVals = [...val].sort();
      for (const item of sortedVals) {
        payload += key + item;
      }
    } else {
      payload += key + val;
    }
  }

  return crypto.createHmac("sha1", authToken).update(payload, "utf8").digest("base64");
}

function safeCompareStrings(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function stripPortAndCredentials(rawUrl: string, keepPort: boolean): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = "";
    parsed.password = "";
    if (!keepPort) {
      parsed.port = "";
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export interface ValidateTwilioRequestInput {
  authToken: string;
  signature: string | null | undefined;
  url: string;
  params?: WebhookParams;
}

/**
 * Validates X-Twilio-Signature for application/x-www-form-urlencoded or GET webhooks.
 * Accounts for Twilio's documented Voice HTTPS port-stripping behavior.
 */
export function validateTwilioRequest({
  authToken,
  signature,
  url,
  params = {},
}: ValidateTwilioRequestInput): boolean {
  if (!authToken || !signature || !url) return false;

  const trimmedSig = signature.trim();
  const candidates = new Set<string>([
    url,
    stripPortAndCredentials(url, true),
    stripPortAndCredentials(url, false),
  ]);

  for (const candidateUrl of candidates) {
    const expected = computeTwilioSignature(authToken, candidateUrl, params);
    if (safeCompareStrings(expected, trimmedSig)) {
      return true;
    }
  }
  return false;
}

export interface ValidateTwilioBodyInput {
  authToken: string;
  signature: string | null | undefined;
  url: string;
  rawBody: string;
}

/**
 * Validates X-Twilio-Signature for application/json webhooks containing ?bodySHA256=...
 */
export function validateTwilioBodyRequest({
  authToken,
  signature,
  url,
  rawBody,
}: ValidateTwilioBodyInput): boolean {
  if (!authToken || !signature || !url) return false;

  try {
    const parsed = new URL(url);
    const bodyShaParam = parsed.searchParams.get("bodySHA256");
    if (!bodyShaParam) return false;

    const computedSha = crypto
      .createHash("sha256")
      .update(rawBody, "utf8")
      .digest("hex");

    if (!safeCompareStrings(computedSha.toLowerCase(), bodyShaParam.toLowerCase())) {
      return false;
    }

    return validateTwilioRequest({
      authToken,
      signature,
      url,
      params: {},
    });
  } catch {
    return false;
  }
}

export interface ValidateTwilioWsInput {
  authToken: string;
  signature: string | null | undefined;
  wsUrl: string;
}

/**
 * Validates X-Twilio-Signature on ConversationRelay WebSocket upgrade requests.
 * Per Twilio security documentation, WSS handshakes may sign with or without a trailing '/'.
 */
export function validateTwilioWsHandshake({
  authToken,
  signature,
  wsUrl,
}: ValidateTwilioWsInput): boolean {
  if (!authToken || !signature || !wsUrl) return false;

  const trimmedSig = signature.trim();
  const withSlash = wsUrl.endsWith("/") ? wsUrl : `${wsUrl}/`;
  const withoutSlash = wsUrl.endsWith("/") ? wsUrl.slice(0, -1) : wsUrl;

  for (const candidate of [wsUrl, withoutSlash, withSlash]) {
    const expected = computeTwilioSignature(authToken, candidate, {});
    if (safeCompareStrings(expected, trimmedSig)) {
      return true;
    }
  }
  return false;
}
