import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

function parseKey(hexKey: string): Buffer {
    if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
        throw new Error("ENCRYPTION_KEY must be 64 hex chars (32 bytes)");
    }
    return Buffer.from(hexKey, "hex");
}

/** Encrypts a secret into "iv:authTag:ciphertext" (base64 parts). */
export function encryptSecret(plaintext: string, hexKey: string): string {
    const key = parseKey(hexKey);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

/** Decrypts a secret produced by encryptSecret(). Throws if tampered or wrong key. */
export function decryptSecret(encoded: string, hexKey: string): string {
    const parts = encoded.split(":");
    if (parts.length !== 3) {
        throw new Error("Malformed encrypted secret format");
    }
    const [ivB64, tagB64, dataB64] = parts;
    const key = parseKey(hexKey);
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataB64, "base64")),
        decipher.final(),
    ]);
    return decrypted.toString("utf8");
}