// Writes js/sim-wasm.js from wasm/sim.wasm (run from the repository root: node wasm/embed.js)
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const b64 = fs.readFileSync(path.join(__dirname, "sim.wasm")).toString("base64");
fs.writeFileSync(path.join(root, "js", "sim-wasm.js"),
  "// The simulation core (wasm/sim.c) compiled to WebAssembly, embedded as base64 so the page also works when opened from disk.\n" +
  "// Rebuild with wasm/build.sh, then: node wasm/embed.js\n" +
  `window.SIM_WASM_B64 = "${b64}";\n`);
console.log("wrote js/sim-wasm.js (" + b64.length + " characters)");
