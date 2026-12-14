import { z } from "zod/v4";
import {
  combineSigners,
  ecSigner,
  expandSeedXof,
  ml_kem768_x25519,
} from "@noble/post-quantum/hybrid.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { shake256 } from "@noble/hashes/sha3.js";
import { op } from "../op.ts";

const HYBRID_KEM_DEFAULT_INFO = "safescript-hybrid-kem-x25519-mlkem768-v1";

const hybridSigner = combineSigners(
  32,
  expandSeedXof(shake256),
  ml_dsa65,
  ecSigner(ed25519),
);

const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer =>
  bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;

const encodeBase64 = (bytes: Uint8Array, urlSafe: boolean): string => {
  const chunkSize = 8192;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  const raw = btoa(chunks.join(""));
  return urlSafe
    ? raw.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    : raw;
};

const base64urlEncodeBytes = (bytes: Uint8Array): string =>
  encodeBase64(bytes, true);

const base64urlDecodeBytes = (str: string): Uint8Array => {
  const normalized = str.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

export const hmacSha256 = op({
  input: z.object({
    key: z.string(),
    data: z.string(),
    encoding: z.enum(["hex", "base64", "base64url"]).optional(),
    keyEncoding: z.enum(["utf8", "base64"]).optional(),
  }),
  output: z.object({ signature: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 4096, runtimeMs: 5, diskBytes: 0 },
  run: async ({ key, data, encoding, keyEncoding }) => {
    const encoder = new TextEncoder();
    const keyBytes = keyEncoding === "base64"
      ? base64urlDecodeBytes(key)
      : encoder.encode(key);
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      toArrayBuffer(keyBytes),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = new Uint8Array(
      await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data)),
    );
    return {
      signature: encoding === "base64url"
        ? base64urlEncodeBytes(signature)
        : encoding === "base64"
        ? encodeBase64(signature, false)
        : bytesToHex(signature),
    };
  },
});

export const timingSafeEqual = op({
  input: z.object({ a: z.string(), b: z.string() }),
  output: z.object({ equal: z.boolean() }),
  tags: ["crypto"],
  resources: { memoryBytes: 1024, runtimeMs: 5, diskBytes: 0 },
  run: async ({ a, b }) => {
    const encoder = new TextEncoder();
    const hash = async (value: string) =>
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", encoder.encode(value)),
      );
    const [ha, hb] = await Promise.all([hash(a), hash(b)]);
    const diff = ha.reduce(
      (acc, byte, idx) => acc | (byte ^ (hb[idx] ?? 0)),
      ha.length ^ hb.length,
    );
    return { equal: diff === 0 };
  },
});

export const generateEd25519KeyPair = op({
  input: z.object({}),
  output: z.object({ publicKey: z.string(), privateKey: z.string() }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 4096, runtimeMs: 50, diskBytes: 0 },
  run: async () => {
    const keyPair = await crypto.subtle.generateKey("Ed25519", true, [
      "sign",
      "verify",
    ]) as CryptoKeyPair;
    const publicRaw = new Uint8Array(
      await crypto.subtle.exportKey("raw", keyPair.publicKey),
    );
    const privatePkcs8 = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
    );
    return {
      publicKey: base64urlEncodeBytes(publicRaw),
      privateKey: base64urlEncodeBytes(privatePkcs8),
    };
  },
});

export const generateX25519KeyPair = op({
  input: z.object({}),
  output: z.object({ publicKey: z.string(), privateKey: z.string() }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 4096, runtimeMs: 50, diskBytes: 0 },
  run: async () => {
    const keyPair = await crypto.subtle.generateKey("X25519", true, [
      "deriveKey",
      "deriveBits",
    ]) as CryptoKeyPair;
    const publicRaw = new Uint8Array(
      await crypto.subtle.exportKey("raw", keyPair.publicKey),
    );
    const privatePkcs8 = new Uint8Array(
      await crypto.subtle.exportKey("pkcs8", keyPair.privateKey),
    );
    return {
      publicKey: base64urlEncodeBytes(publicRaw),
      privateKey: base64urlEncodeBytes(privatePkcs8),
    };
  },
});

export const ed25519PublicFromPrivate = op({
  input: z.object({ privateKey: z.string() }),
  output: z.object({ publicKey: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 4096, runtimeMs: 10, diskBytes: 0 },
  run: async ({ privateKey }) => {
    const priv = await crypto.subtle.importKey(
      "pkcs8",
      base64urlDecodeBytes(privateKey).buffer as ArrayBuffer,
      "Ed25519",
      true,
      ["sign"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    const pubJwk = { ...jwk, d: undefined, key_ops: ["verify"] };
    const pub = await crypto.subtle.importKey(
      "jwk",
      pubJwk,
      "Ed25519",
      true,
      ["verify"],
    );
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
    return { publicKey: base64urlEncodeBytes(raw) };
  },
});

export const x25519PublicFromPrivate = op({
  input: z.object({ privateKey: z.string() }),
  output: z.object({ publicKey: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 4096, runtimeMs: 10, diskBytes: 0 },
  run: async ({ privateKey }) => {
    const priv = await crypto.subtle.importKey(
      "pkcs8",
      base64urlDecodeBytes(privateKey).buffer as ArrayBuffer,
      "X25519",
      true,
      ["deriveBits"],
    );
    const jwk = await crypto.subtle.exportKey("jwk", priv);
    const pubJwk = { ...jwk, d: undefined, key_ops: [] };
    const pub = await crypto.subtle.importKey(
      "jwk",
      pubJwk,
      "X25519",
      true,
      [],
    );
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pub));
    return { publicKey: base64urlEncodeBytes(raw) };
  },
});

export const ed25519Sign = op({
  input: z.object({ data: z.string(), privateKey: z.string() }),
  output: z.object({ signature: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 2048, runtimeMs: 10, diskBytes: 0 },
  run: async ({ data, privateKey }) => {
    const key = await crypto.subtle.importKey(
      "pkcs8",
      base64urlDecodeBytes(privateKey).buffer as ArrayBuffer,
      "Ed25519",
      false,
      ["sign"],
    );
    const dataBytes = new TextEncoder().encode(data);
    const sig = new Uint8Array(
      await crypto.subtle.sign("Ed25519", key, dataBytes.buffer as ArrayBuffer),
    );
    return { signature: base64urlEncodeBytes(sig) };
  },
});

export const aesGenerateKey = op({
  input: z.object({}),
  output: z.object({ key: z.string() }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 1024, runtimeMs: 10, diskBytes: 0 },
  run: async () => {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"],
    ) as CryptoKey;
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
    return { key: base64urlEncodeBytes(raw) };
  },
});

export const aesEncrypt = op({
  input: z.object({ plaintext: z.string(), key: z.string() }),
  output: z.object({
    ciphertext: z.string(),
    iv: z.string(),
  }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 65536, runtimeMs: 10, diskBytes: 0 },
  run: async ({ plaintext, key }) => {
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      base64urlDecodeBytes(key).buffer as ArrayBuffer,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const ciphertext = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: "AES-GCM", iv },
        cryptoKey,
        encoded.buffer as ArrayBuffer,
      ),
    );
    return {
      ciphertext: base64urlEncodeBytes(ciphertext),
      iv: base64urlEncodeBytes(iv),
    };
  },
});

export const aesDecrypt = op({
  input: z.object({
    ciphertext: z.string(),
    iv: z.string(),
    key: z.string(),
  }),
  output: z.object({ plaintext: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 65536, runtimeMs: 10, diskBytes: 0 },
  run: async ({ ciphertext, iv, key }) => {
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      base64urlDecodeBytes(key).buffer as ArrayBuffer,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"],
    );
    const ivBytes = base64urlDecodeBytes(iv);
    const ciphertextBytes = base64urlDecodeBytes(ciphertext);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: ivBytes.buffer as ArrayBuffer },
      cryptoKey,
      ciphertextBytes.buffer as ArrayBuffer,
    );
    return { plaintext: new TextDecoder().decode(plaintext) };
  },
});

export const tryAesDecrypt = op({
  input: z.object({
    ciphertext: z.string(),
    iv: z.string(),
    key: z.string(),
  }),
  output: z.object({
    ok: z.boolean(),
    plaintext: z.string(),
    error: z.string(),
  }),
  tags: ["crypto"],
  resources: { memoryBytes: 65536, runtimeMs: 10, diskBytes: 0 },
  run: async ({ ciphertext, iv, key }) => {
    try {
      const { plaintext } = await aesDecrypt.run({ ciphertext, iv, key });
      return { ok: true, plaintext, error: "" };
    } catch (err) {
      return {
        ok: false,
        plaintext: "",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },
});

export const x25519DeriveKey = op({
  input: z.object({
    myPrivateKey: z.string(),
    theirPublicKey: z.string(),
    salt: z.string(),
    info: z.string(),
  }),
  output: z.object({ derivedKey: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 4096, runtimeMs: 30, diskBytes: 0 },
  run: async ({ myPrivateKey, theirPublicKey, salt, info }) => {
    const privKey = await crypto.subtle.importKey(
      "pkcs8",
      base64urlDecodeBytes(myPrivateKey).buffer as ArrayBuffer,
      "X25519",
      false,
      ["deriveBits"],
    );
    const pubKey = await crypto.subtle.importKey(
      "raw",
      base64urlDecodeBytes(theirPublicKey).buffer as ArrayBuffer,
      "X25519",
      false,
      [],
    );
    const sharedBits = await crypto.subtle.deriveBits(
      { name: "X25519", public: pubKey },
      privKey,
      256,
    );
    const saltBytes = base64urlDecodeBytes(salt);
    const hkdfKey = await crypto.subtle.importKey(
      "raw",
      sharedBits,
      "HKDF",
      false,
      ["deriveKey"],
    );
    const derivedCryptoKey = await crypto.subtle.deriveKey(
      {
        name: "HKDF",
        hash: "SHA-256",
        salt: saltBytes.buffer as ArrayBuffer,
        info: new TextEncoder().encode(info),
      },
      hkdfKey,
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"],
    );
    const raw = new Uint8Array(
      await crypto.subtle.exportKey("raw", derivedCryptoKey),
    );
    return { derivedKey: base64urlEncodeBytes(raw) };
  },
});

const deriveHybridAesKey = async (
  sharedSecret: Uint8Array,
  salt?: string,
  info?: string,
): Promise<string> => {
  const saltBytes = salt !== undefined && salt.length > 0
    ? base64urlDecodeBytes(salt)
    : new Uint8Array(0);
  const infoBytes = new TextEncoder().encode(
    info !== undefined && info.length > 0 ? info : HYBRID_KEM_DEFAULT_INFO,
  );
  const hkdfKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(sharedSecret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  const derivedCryptoKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: toArrayBuffer(saltBytes),
      info: toArrayBuffer(infoBytes),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", derivedCryptoKey),
  );
  return base64urlEncodeBytes(raw);
};

// ─── Hybrid Post-Quantum Crypto (X25519 + ML-KEM-768, Ed25519 + ML-DSA-65) ──

export const generateHybridKemKeyPair = op({
  input: z.object({}),
  output: z.object({ publicKey: z.string(), privateKey: z.string() }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 16384, runtimeMs: 50, diskBytes: 0 },
  run: () =>
    Promise.resolve().then(() => {
      const { publicKey, secretKey } = ml_kem768_x25519.keygen();
      try {
        return {
          publicKey: base64urlEncodeBytes(publicKey),
          privateKey: base64urlEncodeBytes(secretKey),
        };
      } finally {
        secretKey.fill(0);
      }
    }),
});

export const hybridKemPublicFromPrivate = op({
  input: z.object({ privateKey: z.string() }),
  output: z.object({ publicKey: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 16384, runtimeMs: 25, diskBytes: 0 },
  run: ({ privateKey }) =>
    Promise.resolve().then(() => {
      const secretKey = base64urlDecodeBytes(privateKey);
      try {
        const publicKey = ml_kem768_x25519.getPublicKey(secretKey);
        return { publicKey: base64urlEncodeBytes(publicKey) };
      } finally {
        secretKey.fill(0);
      }
    }),
});

export const hybridKemEncapsulate = op({
  input: z.object({
    publicKey: z.string(),
    salt: z.string().optional(),
    info: z.string().optional(),
  }),
  output: z.object({
    ciphertext: z.string(),
    sharedKey: z.string(),
  }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 32768, runtimeMs: 50, diskBytes: 0 },
  run: async ({ publicKey, salt, info }) => {
    const pkBytes = base64urlDecodeBytes(publicKey);
    const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(pkBytes);
    try {
      const sharedKey = await deriveHybridAesKey(sharedSecret, salt, info);
      return {
        ciphertext: base64urlEncodeBytes(cipherText),
        sharedKey,
      };
    } finally {
      sharedSecret.fill(0);
    }
  },
});

export const hybridKemDecapsulate = op({
  input: z.object({
    ciphertext: z.string(),
    privateKey: z.string(),
    salt: z.string().optional(),
    info: z.string().optional(),
  }),
  output: z.object({ sharedKey: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 32768, runtimeMs: 50, diskBytes: 0 },
  run: async ({ ciphertext, privateKey, salt, info }) => {
    const ctBytes = base64urlDecodeBytes(ciphertext);
    const skBytes = base64urlDecodeBytes(privateKey);
    const sharedSecret = (() => {
      try {
        return ml_kem768_x25519.decapsulate(ctBytes, skBytes);
      } finally {
        skBytes.fill(0);
      }
    })();
    try {
      const sharedKey = await deriveHybridAesKey(sharedSecret, salt, info);
      return { sharedKey };
    } finally {
      sharedSecret.fill(0);
    }
  },
});

export const generateHybridSignKeyPair = op({
  input: z.object({}),
  output: z.object({ publicKey: z.string(), privateKey: z.string() }),
  tags: ["crypto", "random"],
  resources: { memoryBytes: 32768, runtimeMs: 50, diskBytes: 0 },
  run: () =>
    Promise.resolve().then(() => {
      const { publicKey, secretKey } = hybridSigner.keygen();
      try {
        return {
          publicKey: base64urlEncodeBytes(publicKey),
          privateKey: base64urlEncodeBytes(secretKey),
        };
      } finally {
        secretKey.fill(0);
      }
    }),
});

export const hybridSignPublicFromPrivate = op({
  input: z.object({ privateKey: z.string() }),
  output: z.object({ publicKey: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 32768, runtimeMs: 25, diskBytes: 0 },
  run: ({ privateKey }) =>
    Promise.resolve().then(() => {
      const secretKey = base64urlDecodeBytes(privateKey);
      try {
        const publicKey = hybridSigner.getPublicKey(secretKey);
        return { publicKey: base64urlEncodeBytes(publicKey) };
      } finally {
        secretKey.fill(0);
      }
    }),
});

export const hybridSign = op({
  input: z.object({ data: z.string(), privateKey: z.string() }),
  output: z.object({ signature: z.string() }),
  tags: ["crypto"],
  resources: { memoryBytes: 65536, runtimeMs: 50, diskBytes: 0 },
  run: ({ data, privateKey }) =>
    Promise.resolve().then(() => {
      const secretKey = base64urlDecodeBytes(privateKey);
      try {
        const dataBytes = new TextEncoder().encode(data);
        const signature = hybridSigner.sign(dataBytes, secretKey);
        return { signature: base64urlEncodeBytes(signature) };
      } finally {
        secretKey.fill(0);
      }
    }),
});

export const hybridVerify = op({
  input: z.object({
    data: z.string(),
    signature: z.string(),
    publicKey: z.string(),
  }),
  output: z.object({ valid: z.boolean() }),
  tags: ["crypto"],
  resources: { memoryBytes: 65536, runtimeMs: 50, diskBytes: 0 },
  run: ({ data, signature, publicKey }) =>
    Promise.resolve().then(() => {
      try {
        const sigBytes = base64urlDecodeBytes(signature);
        const pkBytes = base64urlDecodeBytes(publicKey);
        const dataBytes = new TextEncoder().encode(data);
        return { valid: hybridSigner.verify(sigBytes, dataBytes, pkBytes) };
      } catch {
        return { valid: false };
      }
    }),
});
