const fs = require("fs");
const vm = require("vm");

const files = fs.readdirSync(".", { withFileTypes: true });
const code = fs.readFileSync("productos.js", "utf8");
const sandbox = { window: {} };
vm.runInNewContext(code, sandbox);
const data = sandbox.window.CATALOGO_DATA;
if (!data || !Array.isArray(data.productos)) throw new Error("Invalid CATALOGO_DATA");

for (const p of data.productos) {
  if ("costoUsd" in p || "envioManualCop" in p) {
    throw new Error("Sensitive cost field leaked in public productos.js: " + p.id);
  }
  const imgs = Array.isArray(p.imagenes) ? p.imagenes : [p.imagen];
  for (const img of imgs) {
    if (img && !img.startsWith("data:") && !img.startsWith("http") && !fs.existsSync(img)) {
      throw new Error("Missing image file: " + img);
    }
  }
}
if (data.config && ("adminPinHash" in data.config || "trm" in data.config || "envioTotalUsd" in data.config)) {
  throw new Error("Sensitive admin config leaked in public CATALOGO_DATA");
}
if ("ventas" in data) {
  throw new Error("Plaintext sales history leaked in public CATALOGO_DATA");
}
if (!sandbox.window.ADMIN_VAULT || sandbox.window.ADMIN_VAULT.alg !== "PBKDF2-AES-GCM") {
  throw new Error("Missing encrypted ADMIN_VAULT");
}
console.log("DEVSECOPS_OK: " + data.productos.length + " articulos publicos, 0 secretos expuestos, ADMIN_VAULT cifrado.");
