import { createVerify, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { githubAppJwt } from "../../packages/core/src/github-app-auth.ts";

describe("GitHub App sign-in", () => {
  it("signs an RS256 JWT GitHub accepts, from the PKCS#1 key GitHub hands out", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs1", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const now = Date.UTC(2026, 11, 20, 12, 0, 0);
    // Supabase secrets set from a shell sometimes keep newlines as \n.
    for (const pem of [privateKey, privateKey.replace(/\n/g, "\\n")]) {
      const jwt = await githubAppJwt("123456", pem, now);
      const [header, payload, signature] = jwt.split(".");
      expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
      expect(JSON.parse(Buffer.from(payload!, "base64url").toString())).toEqual({ iat: now / 1000 - 60, exp: now / 1000 + 540, iss: "123456" });
      const verify = createVerify("RSA-SHA256");
      verify.update(`${header}.${payload}`);
      expect(verify.verify(publicKey, Buffer.from(signature!, "base64url"))).toBe(true);
    }
  });

  it("refuses something that isn't a private key", async () => {
    await expect(githubAppJwt("1", "not a key", 0)).rejects.toThrow(/PEM/);
  });
});
