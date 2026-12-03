import { assertEquals, assertNotEquals, assertRejects, assertStringIncludes } from "@std/assert";
import {
  aesDecrypt,
  aesEncrypt,
  builtinUnaryFields,
  complexityToString,
  computeSignature,
  generateHybridKemKeyPair,
  generateHybridSignKeyPair,
  hybridKemDecapsulate,
  hybridKemEncapsulate,
  hybridKemPublicFromPrivate,
  hybridSign,
  hybridSignPublicFromPrivate,
  hybridVerify,
  interpret,
  parse,
  tokenize,
  toPython,
  toTypescript,
  tryAesDecrypt,
} from "../mod.ts";
import type { ExecutionContext } from "../mod.ts";

const dummyCtx: ExecutionContext = {
  fetch: globalThis.fetch,
};

const parseSource = (source: string) =>
  parse(tokenize(source), builtinUnaryFields);

const b64urlDecode = (str: string): Uint8Array => {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded);
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
};

const b64urlEncode = (bytes: Uint8Array): string => {
  const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

const flipByte = (b64url: string, index: number): string => {
  const bytes = b64urlDecode(b64url);
  const mutated = new Uint8Array(bytes);
  mutated[index] = mutated[index] ^ 0xff;
  return b64urlEncode(mutated);
};

// ─── Hybrid KEM (X25519 + ML-KEM-768) ────────────────────────────────────

Deno.test("generateHybridKemKeyPair - produces expected key sizes and distinct pairs", async () => {
  const kp1 = await generateHybridKemKeyPair.run({});
  const kp2 = await generateHybridKemKeyPair.run({});

  assertEquals(b64urlDecode(kp1.publicKey).length, 1216); // 1184 ML-KEM-768 + 32 X25519
  assertEquals(b64urlDecode(kp1.privateKey).length, 32); // 32-byte root seed
  assertNotEquals(kp1.publicKey, kp2.publicKey);
  assertNotEquals(kp1.privateKey, kp2.privateKey);
  assertEquals(generateHybridKemKeyPair.manifest.tags.has("crypto"), true);
  assertEquals(generateHybridKemKeyPair.manifest.tags.has("random"), true);
});

Deno.test("hybridKemPublicFromPrivate - deterministically recovers public key", async () => {
  const kp = await generateHybridKemKeyPair.run({});
  const derived = await hybridKemPublicFromPrivate.run({
    privateKey: kp.privateKey,
  });
  assertEquals(derived.publicKey, kp.publicKey);
});

Deno.test("hybridKemEncapsulate/Decapsulate - roundtrip and AES-GCM encryption", async () => {
  const recipient = await generateHybridKemKeyPair.run({});
  const enc = await hybridKemEncapsulate.run({
    publicKey: recipient.publicKey,
  });

  assertEquals(b64urlDecode(enc.ciphertext).length, 1120); // 1088 ML-KEM-768 + 32 X25519
  assertEquals(b64urlDecode(enc.sharedKey).length, 32); // 256-bit AES-GCM key

  const dec = await hybridKemDecapsulate.run({
    ciphertext: enc.ciphertext,
    privateKey: recipient.privateKey,
  });
  assertEquals(dec.sharedKey, enc.sharedKey);

  // Encapsulating twice yields fresh ciphertexts & keys
  const enc2 = await hybridKemEncapsulate.run({
    publicKey: recipient.publicKey,
  });
  assertNotEquals(enc.ciphertext, enc2.ciphertext);
  assertNotEquals(enc.sharedKey, enc2.sharedKey);

  // Shared key works directly with aesEncrypt / aesDecrypt
  const message = "post-quantum confidential payload";
  const sealed = await aesEncrypt.run({
    plaintext: message,
    key: enc.sharedKey,
  });
  const opened = await aesDecrypt.run({
    ciphertext: sealed.ciphertext,
    iv: sealed.iv,
    key: dec.sharedKey,
  });
  assertEquals(opened.plaintext, message);
});

Deno.test("hybridKemEncapsulate/Decapsulate - HKDF-SHA-256 salt and info domain separation", async () => {
  const recipient = await generateHybridKemKeyPair.run({});
  const saltA = b64urlEncode(new TextEncoder().encode("salt-A"));
  const saltB = b64urlEncode(new TextEncoder().encode("salt-B"));

  const enc = await hybridKemEncapsulate.run({
    publicKey: recipient.publicKey,
    salt: saltA,
    info: "app:channel-v1",
  });

  const decMatching = await hybridKemDecapsulate.run({
    ciphertext: enc.ciphertext,
    privateKey: recipient.privateKey,
    salt: saltA,
    info: "app:channel-v1",
  });
  assertEquals(decMatching.sharedKey, enc.sharedKey);

  const decWrongInfo = await hybridKemDecapsulate.run({
    ciphertext: enc.ciphertext,
    privateKey: recipient.privateKey,
    salt: saltA,
    info: "app:channel-v2",
  });
  assertNotEquals(decWrongInfo.sharedKey, enc.sharedKey);

  const decWrongSalt = await hybridKemDecapsulate.run({
    ciphertext: enc.ciphertext,
    privateKey: recipient.privateKey,
    salt: saltB,
    info: "app:channel-v1",
  });
  assertNotEquals(decWrongSalt.sharedKey, enc.sharedKey);

  const decDefaultDomain = await hybridKemDecapsulate.run({
    ciphertext: enc.ciphertext,
    privateKey: recipient.privateKey,
  });
  assertNotEquals(decDefaultDomain.sharedKey, enc.sharedKey);
});

Deno.test("hybridKemDecapsulate - rejects wrong private key and tampered ML-KEM or X25519 ciphertext", async () => {
  const alice = await generateHybridKemKeyPair.run({});
  const mallory = await generateHybridKemKeyPair.run({});
  const enc = await hybridKemEncapsulate.run({ publicKey: alice.publicKey });
  const sealed = await aesEncrypt.run({
    plaintext: "top secret",
    key: enc.sharedKey,
  });

  // Wrong recipient private key
  const wrongKeyDec = await hybridKemDecapsulate.run({
    ciphertext: enc.ciphertext,
    privateKey: mallory.privateKey,
  });
  assertNotEquals(wrongKeyDec.sharedKey, enc.sharedKey);
  const wrongKeyOpen = await tryAesDecrypt.run({
    ciphertext: sealed.ciphertext,
    iv: sealed.iv,
    key: wrongKeyDec.sharedKey,
  });
  assertEquals(wrongKeyOpen.ok, false);

  // Tampered ML-KEM-768 portion of ciphertext (byte 0)
  const tamperedMlKemCt = flipByte(enc.ciphertext, 0);
  const tamperedMlKemDec = await hybridKemDecapsulate.run({
    ciphertext: tamperedMlKemCt,
    privateKey: alice.privateKey,
  });
  assertNotEquals(tamperedMlKemDec.sharedKey, enc.sharedKey);

  // Tampered X25519 portion of ciphertext (byte 1090)
  const tamperedX25519Ct = flipByte(enc.ciphertext, 1090);
  const tamperedX25519Dec = await hybridKemDecapsulate.run({
    ciphertext: tamperedX25519Ct,
    privateKey: alice.privateKey,
  });
  assertNotEquals(tamperedX25519Dec.sharedKey, enc.sharedKey);

  // Malformed ciphertext length throws
  await assertRejects(() =>
    hybridKemDecapsulate.run({
      ciphertext: b64urlEncode(new Uint8Array(16)),
      privateKey: alice.privateKey,
    })
  );
});

// ─── Hybrid Signing (Ed25519 + ML-DSA-65) ────────────────────────────────

Deno.test("generateHybridSignKeyPair - produces expected key sizes and distinct pairs", async () => {
  const kp1 = await generateHybridSignKeyPair.run({});
  const kp2 = await generateHybridSignKeyPair.run({});

  assertEquals(b64urlDecode(kp1.publicKey).length, 1984); // 1952 ML-DSA-65 + 32 Ed25519
  assertEquals(b64urlDecode(kp1.privateKey).length, 32); // 32-byte root seed
  assertNotEquals(kp1.publicKey, kp2.publicKey);
  assertNotEquals(kp1.privateKey, kp2.privateKey);
  assertEquals(generateHybridSignKeyPair.manifest.tags.has("crypto"), true);
  assertEquals(generateHybridSignKeyPair.manifest.tags.has("random"), true);
});

Deno.test("hybridSignPublicFromPrivate - deterministically recovers public key", async () => {
  const kp = await generateHybridSignKeyPair.run({});
  const derived = await hybridSignPublicFromPrivate.run({
    privateKey: kp.privateKey,
  });
  assertEquals(derived.publicKey, kp.publicKey);
});

Deno.test("hybridSign/hybridVerify - verifies valid signatures and rejects tampering in either component", async () => {
  const alice = await generateHybridSignKeyPair.run({});
  const bob = await generateHybridSignKeyPair.run({});
  const data = "signed hybrid post-quantum message";

  const { signature } = await hybridSign.run({
    data,
    privateKey: alice.privateKey,
  });
  assertEquals(b64urlDecode(signature).length, 3373); // 3309 ML-DSA-65 + 64 Ed25519

  // Valid signature
  assertEquals(
    await hybridVerify.run({ data, signature, publicKey: alice.publicKey }),
    { valid: true },
  );

  // Modified message
  assertEquals(
    await hybridVerify.run({
      data: data + "!",
      signature,
      publicKey: alice.publicKey,
    }),
    { valid: false },
  );

  // Wrong public key
  assertEquals(
    await hybridVerify.run({ data, signature, publicKey: bob.publicKey }),
    { valid: false },
  );

  // Tampered ML-DSA-65 portion (byte 10)
  assertEquals(
    await hybridVerify.run({
      data,
      signature: flipByte(signature, 10),
      publicKey: alice.publicKey,
    }),
    { valid: false },
  );

  // Tampered Ed25519 portion (last byte, index 3372)
  assertEquals(
    await hybridVerify.run({
      data,
      signature: flipByte(signature, 3372),
      publicKey: alice.publicKey,
    }),
    { valid: false },
  );

  // Non-throwing on malformed / truncated inputs
  assertEquals(
    await hybridVerify.run({
      data,
      signature: "not-valid-base64!!!",
      publicKey: alice.publicKey,
    }),
    { valid: false },
  );
  assertEquals(
    await hybridVerify.run({
      data,
      signature,
      publicKey: "short",
    }),
    { valid: false },
  );
  assertEquals(
    await hybridVerify.run({
      data,
      signature: "",
      publicKey: "",
    }),
    { valid: false },
  );
});

// ─── SafeScript Language Integration & Static Analysis ───────────────────

Deno.test("interpret - end-to-end hybrid PQ KEM + AES-GCM + hybrid signing in SafeScript", async () => {
  const source = `
    roundtrip = (msg: string, domain: string) => {
      kemKp = generateHybridKemKeyPair()
      kemPub = hybridKemPublicFromPrivate(kemKp.privateKey)
      enc = hybridKemEncapsulate({ publicKey: kemPub.publicKey, info: domain })
      dec = hybridKemDecapsulate({ ciphertext: enc.ciphertext, privateKey: kemKp.privateKey, info: domain })
      encUnary = hybridKemEncapsulate(kemKp.publicKey)
      decUnary = hybridKemDecapsulate({ ciphertext: encUnary.ciphertext, privateKey: kemKp.privateKey })

      sealed = aesEncrypt({ plaintext: msg, key: enc.sharedKey })
      opened = aesDecrypt({ ciphertext: sealed.ciphertext, iv: sealed.iv, key: dec.sharedKey })

      signKp = generateHybridSignKeyPair()
      signPub = hybridSignPublicFromPrivate(signKp.privateKey)
      sig = hybridSign({ data: opened.plaintext, privateKey: signKp.privateKey })
      ok = hybridVerify({ data: opened.plaintext, signature: sig.signature, publicKey: signPub.publicKey })
      bad = hybridVerify({ data: "tampered", signature: sig.signature, publicKey: signPub.publicKey })

      return {
        kemPubMatch: kemKp.publicKey == kemPub.publicKey,
        keyMatch: enc.sharedKey == dec.sharedKey,
        unaryKeyMatch: encUnary.sharedKey == decUnary.sharedKey,
        plaintext: opened.plaintext,
        signPubMatch: signKp.publicKey == signPub.publicKey,
        sigValid: ok.valid,
        tamperedValid: bad.valid
      }
    }
  `;
  const prog = parseSource(source);
  const result = await interpret(
    prog,
    "roundtrip",
    { msg: "hello hybrid safescript", domain: "safescript:test:v1" },
    dummyCtx,
  );
  assertEquals(result, {
    kemPubMatch: true,
    keyMatch: true,
    unaryKeyMatch: true,
    plaintext: "hello hybrid safescript",
    signPubMatch: true,
    sigValid: true,
    tamperedValid: false,
  });
});

Deno.test("signature - tracks envReads and complexity for hybrid PQ ops", () => {
  const source = `
    keygenAndEncap = () => {
      kp = generateHybridKemKeyPair()
      return hybridKemEncapsulate(kp.publicKey)
    }
    signAndVerify = (msg: string, priv: string, pub: string) => {
      sig = hybridSign({ data: msg, privateKey: priv })
      return hybridVerify({ data: msg, signature: sig.signature, publicKey: pub })
    }
    decapOnly = (ct: string, priv: string) => {
      return hybridKemDecapsulate({ ciphertext: ct, privateKey: priv })
    }
  `;
  const prog = parseSource(source);

  const encapSig = computeSignature(prog, "keygenAndEncap");
  assertEquals(encapSig.envReads.has("randomBytes"), true);
  assertEquals(encapSig.hosts.size, 0);

  const signSig = computeSignature(prog, "signAndVerify");
  assertEquals(signSig.envReads.has("randomBytes"), false);
  assertStringIncludes(complexityToString(signSig.complexity), "param:msg");

  const decapSig = computeSignature(prog, "decapOnly");
  assertEquals(decapSig.envReads.has("randomBytes"), false);
});

// ─── Transpilers (TypeScript & Python) ───────────────────────────────────

Deno.test("toTypescript exec - executes all hybrid PQ ops end-to-end and interoperates with interpreter", async () => {
  const source = `
    pqFlow = (msg: string, salt: string, info: string) => {
      kemKp = generateHybridKemKeyPair()
      kemPub = hybridKemPublicFromPrivate(kemKp.privateKey)
      enc = hybridKemEncapsulate({ publicKey: kemPub.publicKey, salt, info })
      dec = hybridKemDecapsulate({ ciphertext: enc.ciphertext, privateKey: kemKp.privateKey, salt, info })
      sealed = aesEncrypt({ plaintext: msg, key: enc.sharedKey })
      opened = aesDecrypt({ ciphertext: sealed.ciphertext, iv: sealed.iv, key: dec.sharedKey })

      signKp = generateHybridSignKeyPair()
      signPub = hybridSignPublicFromPrivate(signKp.privateKey)
      sig = hybridSign({ data: opened.plaintext, privateKey: signKp.privateKey })
      ok = hybridVerify({ data: opened.plaintext, signature: sig.signature, publicKey: signPub.publicKey })
      bad = hybridVerify({ data: "wrong", signature: sig.signature, publicKey: signPub.publicKey })

      return {
        kemPubMatch: kemKp.publicKey == kemPub.publicKey,
        plaintext: opened.plaintext,
        signPubMatch: signKp.publicKey == signPub.publicKey,
        valid: ok.valid,
        invalid: bad.valid,
        signPublicKey: signKp.publicKey,
        signature: sig.signature,
        kemPrivateKey: kemKp.privateKey,
        kemCiphertext: enc.ciphertext,
        sharedKey: enc.sharedKey
      }
    }
  `;
  const prog = parseSource(source);
  const tsCode = toTypescript(prog);
  const mod = await import(
    "data:application/typescript," +
      encodeURIComponent(`${tsCode}\nexport { pqFlow };`)
  );
  const salt = b64urlEncode(new TextEncoder().encode("interop-salt"));
  const info = "interop-info-v1";
  const res = await mod.pqFlow(
    { msg: "transpiled hybrid pq", salt, info },
    dummyCtx,
  );
  assertEquals(res.kemPubMatch, true);
  assertEquals(res.plaintext, "transpiled hybrid pq");
  assertEquals(res.signPubMatch, true);
  assertEquals(res.valid, true);
  assertEquals(res.invalid, false);

  // Cross-verify transpiled outputs with direct SafeScript ops
  const crossVerify = await hybridVerify.run({
    data: "transpiled hybrid pq",
    signature: res.signature,
    publicKey: res.signPublicKey,
  });
  assertEquals(crossVerify, { valid: true });

  const crossDecap = await hybridKemDecapsulate.run({
    ciphertext: res.kemCiphertext,
    privateKey: res.kemPrivateKey,
    salt,
    info,
  });
  assertEquals(crossDecap.sharedKey, res.sharedKey);
});

Deno.test("toTypescript - treeShakeOps omits PQ loader when unused and includes it when used", async () => {
  const pureProg = parseSource(`f = (x: number) => { return x + 1 }`);
  const pureJs = toTypescript(pureProg, { stripTypes: true, treeShakeOps: true });
  assertEquals(pureJs.includes("_loadPq"), false);
  assertEquals(pureJs.includes("@noble/post-quantum"), false);

  const pqProg = parseSource(`
    f = (data: string) => {
      kp = generateHybridSignKeyPair()
      sig = hybridSign({ data, privateKey: kp.privateKey })
      return hybridVerify({ data, signature: sig.signature, publicKey: kp.publicKey })
    }
  `);
  const pqJs = toTypescript(pqProg, { stripTypes: true, treeShakeOps: true });
  assertStringIncludes(pqJs, "_loadPq");
  assertEquals(pqJs.includes("generateHybridKemKeyPair"), false);

  const mod = await import(
    "data:text/javascript," + encodeURIComponent(`${pqJs}\nexport { f };`)
  );
  assertEquals(await mod.f({ data: "tree-shaken pq" }, dummyCtx), {
    valid: true,
  });
});

Deno.test("toPython - transpiles all hybrid PQ ops into valid Python syntax", async () => {
  const source = `
    pq = (msg: string) => {
      kp = generateHybridKemKeyPair()
      pub = hybridKemPublicFromPrivate(kp.privateKey)
      enc = hybridKemEncapsulate({ publicKey: pub.publicKey, info: "py-v1" })
      dec = hybridKemDecapsulate({ ciphertext: enc.ciphertext, privateKey: kp.privateKey, info: "py-v1" })
      skp = generateHybridSignKeyPair()
      spub = hybridSignPublicFromPrivate(skp.privateKey)
      sig = hybridSign({ data: msg, privateKey: skp.privateKey })
      ver = hybridVerify({ data: msg, signature: sig.signature, publicKey: spub.publicKey })
      return { dec, ver }
    }
  `;
  const prog = parseSource(source);
  const pyCode = toPython(prog);
  assertStringIncludes(pyCode, '"generateHybridKemKeyPair"');
  assertStringIncludes(pyCode, '"hybridKemEncapsulate"');
  assertStringIncludes(pyCode, '"hybridKemDecapsulate"');
  assertStringIncludes(pyCode, '"generateHybridSignKeyPair"');
  assertStringIncludes(pyCode, '"hybridSign"');
  assertStringIncludes(pyCode, '"hybridVerify"');

  // Verify generated Python parses cleanly via python3 -m py_compile
  const tmpFile = await Deno.makeTempFile({
    dir: "/tmp/opencode",
    suffix: ".py",
  });
  try {
    await Deno.writeTextFile(tmpFile, pyCode);
    const proc = new Deno.Command("python3", {
      args: ["-m", "py_compile", tmpFile],
    });
    const out = await proc.output();
    assertEquals(
      out.success,
      true,
      new TextDecoder().decode(out.stderr),
    );
  } finally {
    await Deno.remove(tmpFile).catch(() => {});
  }
});
