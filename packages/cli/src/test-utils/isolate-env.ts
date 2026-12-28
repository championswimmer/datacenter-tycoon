/**
 * Preloaded by the test scripts. Tests must never see the developer's online identity: with one, the games they create
 * are ranked, and the daemons they spawn submit them to the leaderboard that identity belongs to.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "dct-cli-test-home-"));

process.env.HOME = home;
process.env.USERPROFILE = home;
process.env.APPDATA = path.join(home, "appdata");
process.env.LOCALAPPDATA = path.join(home, "localappdata");
process.env.XDG_CONFIG_HOME = path.join(home, "config");
process.env.XDG_DATA_HOME = path.join(home, "data");
process.env.XDG_STATE_HOME = path.join(home, "state");
delete process.env.DCT_SERVER_URL;

process.on("exit", () => fs.rmSync(home, { recursive: true, force: true }));
