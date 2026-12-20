import { createPublicKey, createVerify } from "node:crypto";
import { TextDecoder } from "node:util";

// Supabase TEST must publish an RSA key for RS256. No HMAC or algorithm
// confusion fallback is accepted.
export const JWT_ALLOWED_ALGORITHM = "RS256";
const MAX_TOKEN_BYTES = 8_192;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

export class JwtSecurityError extends Error {
  constructor(code, message, status = 401) {
    super(message);
    this.name = "JwtSecurityError";
    this.code = code;
    this.status = status;
  }
}

function fail(code, message, status = 401) {
  throw new JwtSecurityError(code, message, status);
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function decodeBase64Url(segment) {
  if (typeof segment !== "string" || !segment || !BASE64URL_RE.test(segment)) {
    fail("invalid_token", "Token de acceso inválido");
  }
  let decoded;
  try {
    decoded = Buffer.from(segment, "base64url");
  } catch {
    fail("invalid_token", "Token de acceso inválido");
  }
  // Buffer's decoder is deliberately strict here: non-canonical or padded
  // input must not be silently normalized into a different signed value.
  if (!decoded.length || decoded.toString("base64url") !== segment) {
    fail("invalid_token", "Token de acceso inválido");
  }
  return decoded;
}

function decodeJsonSegment(segment) {
  const decoded = decodeBase64Url(segment);
  let value;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
  } catch {
    fail("invalid_token", "Token de acceso inválido");
  }
  if (!isObject(value)) fail("invalid_token", "Token de acceso inválido");
  return value;
}

function parseToken(token) {
  if (
    typeof token !== "string" ||
    !token ||
    Buffer.byteLength(token, "utf8") > MAX_TOKEN_BYTES ||
    /\s/.test(token)
  ) {
    fail("invalid_token", "Token de acceso inválido");
  }
  const parts = token.split(".");
  if (parts.length !== 3) fail("invalid_token", "Token de acceso inválido");
  const header = decodeJsonSegment(parts[0]);
  const payload = decodeJsonSegment(parts[1]);
  const signature = decodeBase64Url(parts[2]);
  if (header.alg !== JWT_ALLOWED_ALGORITHM) {
    fail("invalid_algorithm", "Algoritmo JWT no permitido");
  }
  if (typeof header.kid !== "string" || !header.kid || header.kid.length > 256) {
    fail("invalid_kid", "Identificador de clave JWT inválido");
  }
  if (header.typ !== undefined && header.typ !== "JWT") {
    fail("invalid_token", "Tipo JWT no admitido");
  }
  // Critical extensions are not implemented; accepting them would be unsafe.
  if (header.crit !== undefined) fail("invalid_token", "Extensiones JWT no admitidas");
  return {
    header,
    payload,
    signature,
    signingInput: `${parts[0]}.${parts[1]}`,
  };
}

function decodeJwkUnsigned(value) {
  if (typeof value !== "string" || !value || !BASE64URL_RE.test(value)) {
    fail("invalid_jwks", "Parámetros RSA JWKS inválidos", 503);
  }
  const decoded = Buffer.from(value, "base64url");
  if (!decoded.length || decoded.toString("base64url") !== value) {
    fail("invalid_jwks", "Parámetros RSA JWKS inválidos", 503);
  }
  return decoded;
}

function selectPublicKey(jwks, kid) {
  if (!isObject(jwks) || !Array.isArray(jwks.keys) || jwks.keys.length === 0) {
    fail("invalid_jwks", "JWKS de Supabase inválido", 503);
  }
  const kids = new Set();
  for (const key of jwks.keys) {
    if (!isObject(key) || typeof key.kid !== "string" || !key.kid || kids.has(key.kid)) {
      fail("invalid_jwks", "JWKS de Supabase inválido o ambiguo", 503);
    }
    kids.add(key.kid);
  }
  const matches = jwks.keys.filter(key => key.kid === kid);
  if (matches.length === 0) fail("unknown_kid", "Clave JWT desconocida");
  if (matches.length !== 1) fail("invalid_jwks", "JWKS de Supabase ambiguo", 503);
  const jwk = matches[0];
  if (
    jwk.kty !== "RSA" ||
    (jwk.alg !== undefined && jwk.alg !== JWT_ALLOWED_ALGORITHM) ||
    (jwk.use !== undefined && jwk.use !== "sig") ||
    (jwk.key_ops !== undefined &&
      (!Array.isArray(jwk.key_ops) || !jwk.key_ops.includes("verify")))
  ) {
    fail("invalid_jwks", "Clave JWKS no admitida para RS256", 503);
  }
  const modulus = decodeJwkUnsigned(jwk.n);
  const exponent = decodeJwkUnsigned(jwk.e);
  if (
    modulus.length < 256 ||
    modulus[0] === 0 ||
    (modulus[modulus.length - 1] & 1) === 0 ||
    exponent.length === 0 ||
    exponent.length > 8 ||
    (exponent[exponent.length - 1] & 1) === 0 ||
    BigInt(`0x${exponent.toString("hex")}`) < 3n
  ) {
    fail("invalid_jwks", "Clave RSA JWKS inválida o demasiado débil", 503);
  }
  let publicKey;
  try {
    publicKey = createPublicKey({ key: jwk, format: "jwk" });
  } catch {
    fail("invalid_jwks", "Clave JWKS inválida", 503);
  }
  if (
    publicKey.asymmetricKeyType !== "rsa" ||
    (publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
  ) {
    fail("invalid_jwks", "Clave RSA JWKS inválida o demasiado débil", 503);
  }
  return publicKey;
}

function validateClaims(payload, { issuer, audience, now, clockToleranceSeconds }) {
  if (typeof issuer !== "string" || !issuer || typeof audience !== "string" || !audience) {
    fail("invalid_configuration", "Emisor o audience JWT no configurados", 503);
  }
  if (payload.iss !== issuer) fail("invalid_issuer", "Emisor JWT inesperado");
  const validAudience = payload.aud === audience ||
    (Array.isArray(payload.aud) && payload.aud.length === 1 && payload.aud[0] === audience);
  if (!validAudience) fail("invalid_audience", "Audience JWT inesperada");

  const current = typeof now === "function" ? now() : now;
  if (!Number.isSafeInteger(current) || !Number.isSafeInteger(clockToleranceSeconds) || clockToleranceSeconds < 0) {
    fail("invalid_configuration", "Reloj JWT no configurado", 503);
  }
  const { exp, iat, nbf } = payload;
  if (!Number.isSafeInteger(exp) || !Number.isSafeInteger(iat)) {
    fail("invalid_temporality", "Temporality JWT inválida");
  }
  if (exp <= current) fail("token_expired", "Token JWT expirado");
  if (iat > current + clockToleranceSeconds || iat >= exp) {
    fail("invalid_temporality", "Temporality JWT inválida");
  }
  if (nbf !== undefined &&
      (!Number.isSafeInteger(nbf) || nbf > current + clockToleranceSeconds || nbf >= exp)) {
    fail("invalid_temporality", "Temporality JWT inválida");
  }
  return payload;
}

/**
 * Verify a compact JWT using only a JWKS supplied by the pinned TEST config.
 * The token is used only in local variables; it is never returned or logged.
 */
export function verifyJwtWithJwks({
  token,
  jwks,
  issuer,
  audience = "authenticated",
  now = () => Math.floor(Date.now() / 1000),
  clockToleranceSeconds = 60,
} = {}) {
  const parsed = parseToken(token);
  const publicKey = selectPublicKey(jwks, parsed.header.kid);
  let valid = false;
  try {
    const verifier = createVerify("RSA-SHA256");
    verifier.update(parsed.signingInput, "utf8");
    verifier.end();
    valid = verifier.verify(publicKey, parsed.signature);
  } catch {
    fail("invalid_signature", "Firma JWT inválida");
  }
  if (!valid) fail("invalid_signature", "Firma JWT inválida");
  return validateClaims(parsed.payload, { issuer, audience, now, clockToleranceSeconds });
}
