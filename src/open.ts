import { spawn } from "node:child_process";

export interface OpenResult {
  ok: boolean;
  error?: string;
}

/**
 * Opens an https URL or the magpie:// custom scheme with the operating
 * system's default handler. No shell is involved, so URL characters such
 * as & and ? are passed through as one argument.
 */
export function openExternal(url: string, platform: string = process.platform): Promise<OpenResult> {
  return new Promise((resolve) => {
    let command: string;
    let args: string[];
    if (platform === "win32") {
      command = "rundll32.exe";
      args = ["url.dll,FileProtocolHandler", url];
    } else if (platform === "darwin") {
      command = "open";
      args = [url];
    } else {
      command = "xdg-open";
      args = [url];
    }

    let settled = false;
    const finish = (result: OpenResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    try {
      const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
      child.once("error", (error) => finish({ ok: false, error: error.message }));
      child.once("spawn", () => {
        try {
          child.unref();
        } catch {
          // ignore
        }
        finish({ ok: true });
      });
    } catch (error) {
      finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });
}
