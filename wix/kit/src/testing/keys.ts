import { generateKeyPairSync } from "node:crypto";

export interface TestKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

// Test-only RSA keypair, generated at test runtime. No PEM file is committed,
// so gitleaks stays green. Generate once per test file, not per test.
export function generateTestKeyPair(): TestKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return {
    publicKeyPem: publicKey,
    privateKeyPem: privateKey,
  };
}
