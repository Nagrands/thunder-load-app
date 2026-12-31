// Clean up after Electron exits and releases the profile lock on Windows.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "thunder-styles-"));
try {
  const result = spawnSync(
    require("electron"),
    [require.resolve("./style-ui.cjs")],
    {
      stdio: "inherit",
      env: { ...process.env, THUNDER_TEST_PROFILE: profile },
      timeout: 120000,
    },
  );
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}
