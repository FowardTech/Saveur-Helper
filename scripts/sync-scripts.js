// Copies the page-reading scripts from the backend, so the helper reads forms exactly as the server's engine expects. Run before a build
// (npm run dist does). The server checks a fingerprint of these two files on every run and asks the person to update if they differ.
const fs = require("fs");
const path = require("path");
const from = path.join(__dirname, "..", "..", "Saveur-Backend", "app", "services", "browser_apply");
for (const f of ["snapshot.js", "combo_options.js"]) {
  fs.copyFileSync(path.join(from, f), path.join(__dirname, f));
  console.log("copied", f);
}
