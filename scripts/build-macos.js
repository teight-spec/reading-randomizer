const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

async function build() {
  const mode = process.argv[2];
  if (process.platform !== "darwin" || !["arm64", "x64"].includes(process.arch) || !["dir", "installer"].includes(mode)) {
    throw new Error("Use npm run pack:mac or npm run dist:mac on macOS, with native-architecture Node.");
  }
  const root = path.resolve(__dirname, "..");
  const modules = path.join(root, "node_modules");
  if (!fs.lstatSync(modules, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("Run npm ci in this checkout; linked node_modules can omit required runtime dependencies from the app.");
  }
  const pinned = require("../package-lock.json").packages;
  for (const name of ["electron", "electron-builder"]) {
    if (require(path.join(modules, name, "package.json")).version !== pinned[`node_modules/${name}`].version) {
      throw new Error(`Use npm ci to restore the locked ${name} version.`);
    }
  }
  const manifest = require("../package.json");
  const output = path.resolve(root, process.env.SUIYUE_BUILD_DIR || "dist");
  const appFolder = path.join(output, process.arch === "arm64" ? "mac-arm64" : "mac");
  const app = path.join(appFolder, `${manifest.productName}.app`);
  const artifactName = `${manifest.name}-${manifest.version}-${process.arch}`;
  if (mode === "installer" && ["dmg", "zip"].some((ext) => fs.existsSync(path.join(output, `${artifactName}.${ext}`)))) {
    throw new Error("Installer files already exist. Choose a clean SUIYUE_BUILD_DIR to preserve them.");
  }
  const args = [path.join(modules, "electron-builder/cli.js"), "--mac", "dir", `--${process.arch}`, "--publish", "never",
    "-c.mac.identity=-", "-c.mac.notarize=false", "-c.npmRebuild=false", `-c.directories.output=${output}`];
  if (process.env.SUIYUE_ELECTRON_ZIP) {
    const file = path.resolve(process.env.SUIYUE_ELECTRON_ZIP);
    const expectedName = `electron-v${pinned["node_modules/electron"].version}-darwin-${process.arch}.zip`;
    const checksums = require(path.join(modules, "electron/checksums.json"));
    const hash = createHash("sha256");
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    if (path.basename(file) !== expectedName || hash.digest("hex") !== checksums[expectedName]) {
      throw new Error("Offline Electron archive does not match the locked version, platform, architecture and checksum.");
    }
    args.push(`-c.electronDist=${file}`);
  }
  // This build path is intentionally local/test-only. Never inherit Apple signing material or GitHub publishing tokens.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CSC_|APPLE_|GH_TOKEN$|GITHUB_TOKEN$|ELECTRON_BUILDER_UPDATE_SIGN_)/.test(name)));
  env.CSC_IDENTITY_AUTO_DISCOVERY = "false";
  env.CSC_FOR_PULL_REQUEST = "true";
  function run(exe, args) {
    const result = spawnSync(exe, args, { cwd: root, env, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${path.basename(exe)} failed (${result.status ?? result.signal})`);
  }
  run(process.execPath, args);
  run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
  if (mode === "installer") {
    // Use system tools, not an additional downloaded DMG builder. Build both outputs
    // in a private staging directory so a failed compression cannot masquerade as an installer.
    const stage = fs.mkdtempSync(path.join(output, ".installer-"));
    const completed = [];
    try {
      const volume = path.join(stage, "volume");
      fs.mkdirSync(volume);
      run("/usr/bin/ditto", [app, path.join(volume, path.basename(app))]);
      fs.symlinkSync("/Applications", path.join(volume, "Applications"));
      run("/usr/bin/hdiutil", ["create", "-quiet", "-fs", "HFS+", "-format", "UDZO", "-volname", `${manifest.productName} ${manifest.version}`,
        "-srcfolder", volume, path.join(stage, `${artifactName}.dmg`)]);
      run("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", app, path.join(stage, `${artifactName}.zip`)]);
      // Atomic links create each expected output name without overwriting an existing file.
      for (const ext of ["dmg", "zip"]) {
        const target = path.join(output, `${artifactName}.${ext}`);
        fs.linkSync(path.join(stage, `${artifactName}.${ext}`), target);
        completed.push(target);
      }
    } catch (error) {
      for (const file of completed) fs.unlinkSync(file);
      throw error;
    } finally { fs.rmSync(stage, { recursive: true, force: true }); }
  }
  console.log(`Local build verified: ${app}`);
}

build().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
