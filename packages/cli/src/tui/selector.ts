import crypto from "node:crypto";
import readline from "node:readline";
import fs from "node:fs";
import path from "node:path";
import { deserializeSession } from "../daemon/persist.js";
import { resolvePaths } from "../paths.js";

/**
 * Returns the path of the save to open: the chosen file, or a new slot for "new game".
 * Undefined when there is nothing to choose from.
 */
export async function selectSaveTui(): Promise<string | undefined> {
  const paths = resolvePaths();
  const dataDir = paths.dataDir;

  if (!fs.existsSync(dataDir)) {
    return undefined;
  }

  const files = fs.readdirSync(dataDir).filter(f => f.endsWith(".json"));
  if (files.length === 0) {
    return undefined;
  }

  const saves: { file: string; tick: number; cash: number; playerName: string }[] = [];
  for (const file of files) {
    try {
      const content = fs.readFileSync(path.join(dataDir, file), "utf8");
      const { state } = deserializeSession(content);
      saves.push({
        file,
        tick: state.tick,
        cash: state.player.cash,
        playerName: state.player.name,
      });
    } catch (e) {
      // Skip invalid saves
    }
  }

  if (saves.length === 0) {
    return undefined;
  }

  // The default save goes first, so Enter opens what `dct` opens without a selector.
  const defaultFile = path.basename(paths.savePath);
  saves.sort((a, b) => Number(b.file === defaultFile) - Number(a.file === defaultFile));

  const stdin = process.stdin;
  const stdout = process.stdout;
  const wasRaw = stdin.isRaw;
  let cursor = 0;

  if (!stdin.isTTY || !stdout.isTTY) {
    return undefined;
  }

  const render = () => {
    stdout.write("\u001B[2J\u001B[H");
    stdout.write("Datacenter Tycoon - Select a save to load\n");
    stdout.write("========================================\n\n");
    saves.forEach((s, i) => {
      const prefix = i === cursor ? "> " : "  ";
      stdout.write(`${prefix}${s.file.padEnd(20)} | Tick: ${String(s.tick).padStart(6)} | Cash: $${String(s.cash).padStart(8)} | ${s.playerName}\n`);
    });
    stdout.write("\nUse up/down to select, Enter to load, 'n' for new game, 'q' to quit\n");
  };

  stdin.setRawMode(true);
  stdin.resume();
  readline.emitKeypressEvents(stdin);
  render();

  return new Promise<string | undefined>((resolve) => {
    const onKeypress = (value: string, key: readline.Key) => {
      if (key.name === "up") {
        cursor = Math.max(0, cursor - 1);
        render();
      } else if (key.name === "down") {
        cursor = Math.min(saves.length - 1, cursor + 1);
        render();
      } else if (key.name === "return") {
        cleanup();
        const selected = saves[cursor];
        resolve(selected && path.join(dataDir, selected.file));
      } else if (key.name === "n") {
        cleanup();
        // The daemon creates a game when the file does not exist yet.
        resolve(resolvePaths({ gameId: crypto.randomUUID() }).savePath);
      } else if (key.name === "q" || (key.ctrl && key.name === "c")) {
        cleanup();
        process.exit(0);
      }
    };

    const cleanup = () => {
      stdin.off("keypress", onKeypress);
      stdin.setRawMode(wasRaw);
      stdout.write("\u001B[2J\u001B[H");
    };

    stdin.on("keypress", onKeypress);
  });
}
