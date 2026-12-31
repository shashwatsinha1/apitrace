import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";

export function parseWebhookEncryptionKey(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  try {
    const key = Buffer.from(value, "base64");
    return key.length === 32 && key.toString("base64") === value ? key : null;
  } catch { return null; }
}

export function createWebhookCipher(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) return null;
  return {
    encrypt(projectId, plaintext) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(String(projectId), "utf8"));
      const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return `${VERSION}.${nonce.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${ciphertext.toString("base64url")}`;
    },
    decrypt(projectId, value) {
      if (typeof value !== "string") throw new Error("invalid_webhook_ciphertext");
      const [version, nonceText, tagText, ciphertextText, extra] = value.split(".");
      if (version !== VERSION || !nonceText || !tagText || ciphertextText === undefined || extra !== undefined) {
        throw new Error("invalid_webhook_ciphertext");
      }
      const nonce = Buffer.from(nonceText, "base64url");
      const tag = Buffer.from(tagText, "base64url");
      const ciphertext = Buffer.from(ciphertextText, "base64url");
      if (nonce.length !== 12 || tag.length !== 16) throw new Error("invalid_webhook_ciphertext");
      const decipher = createDecipheriv("aes-256-gcm", key, nonce);
      decipher.setAAD(Buffer.from(String(projectId), "utf8"));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    },
  };
}

export function isSlackWebhookUrl(value) {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "hooks.slack.com" && !url.port &&
      !url.username && !url.password && !url.search && !url.hash &&
      /^\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(url.pathname);
  } catch { return false; }
}

export function escapeSlackText(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
