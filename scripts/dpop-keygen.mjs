#!/usr/bin/env node
// Generates a P-256 keypair for DPoP and prints PEMs ready to paste into .env.
// Usage: node scripts/dpop-keygen.mjs [--prefix AUTH0_DPOP|MCP_DPOP]

import { generateKeyPair, exportPKCS8, exportSPKI } from "jose"

const prefix = process.argv.includes("--prefix")
  ? process.argv[process.argv.indexOf("--prefix") + 1]
  : "AUTH0_DPOP"

const { publicKey, privateKey } = await generateKeyPair("ES256", {
  extractable: true,
})

const publicPem = await exportSPKI(publicKey)
const privatePem = await exportPKCS8(privateKey)

const escape = (pem) => pem.replace(/\n/g, "\\n").trim()

console.log(`# Add the following to your .env.local`)
console.log(`${prefix}_PUBLIC_KEY="${escape(publicPem)}"`)
console.log(`${prefix}_PRIVATE_KEY="${escape(privatePem)}"`)
