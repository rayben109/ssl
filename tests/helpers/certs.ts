/** Test certificate fixtures: a private CA plus leaf certificates signed by it. */
import { generateKeyPairSync } from "node:crypto"
import forge from "node-forge"

function rsaKeys() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString()
  const key = forge.pki.privateKeyFromPem(pem) as forge.pki.rsa.PrivateKey
  const pub = forge.pki.setRsaPublicKey(key.n, key.e)
  return { key, pub, pem }
}

let serial = 1
const DAY = 86_400_000

export interface TestCA {
  cert: forge.pki.Certificate
  key: forge.pki.rsa.PrivateKey
  pem: string
}

export function createCA(): TestCA {
  const { key, pub } = rsaKeys()
  const cert = forge.pki.createCertificate()
  cert.publicKey = pub
  cert.serialNumber = String(serial++).padStart(2, "0")
  cert.validity.notBefore = new Date(Date.now() - 365 * DAY)
  cert.validity.notAfter = new Date(Date.now() + 3650 * DAY)
  const attrs = [{ name: "commonName", value: "Test Root CA" }, { name: "organizationName", value: "Test CA Org" }]
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.setExtensions([
    { name: "basicConstraints", cA: true, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
  ])
  cert.sign(key, forge.md.sha256.create())
  return { cert, key, pem: forge.pki.certificateToPem(cert) }
}

export function createLeaf(
  ca: TestCA,
  opts: { commonName: string; altNames?: string[]; notBefore?: Date; notAfter?: Date },
): { cert: string; key: string } {
  const { key, pub, pem } = rsaKeys()
  const cert = forge.pki.createCertificate()
  cert.publicKey = pub
  cert.serialNumber = String(serial++).padStart(2, "0")
  cert.validity.notBefore = opts.notBefore ?? new Date(Date.now() - DAY)
  cert.validity.notAfter = opts.notAfter ?? new Date(Date.now() + 90 * DAY)
  cert.setSubject([{ name: "commonName", value: opts.commonName }])
  cert.setIssuer(ca.cert.subject.attributes)
  cert.setExtensions([
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
    { name: "extKeyUsage", serverAuth: true },
    { name: "subjectAltName", altNames: (opts.altNames ?? [opts.commonName]).map((value) => ({ type: 2, value })) },
  ])
  cert.sign(ca.key, forge.md.sha256.create())
  return { cert: forge.pki.certificateToPem(cert), key: pem }
}
