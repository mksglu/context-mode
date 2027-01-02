// DEVIATIONS D-WIN-ATOMIC-1. The one place that replaces a file by rename. On Windows a rename over a file that
// another process holds open (the host watching settings.json, antivirus, an indexer) fails with EPERM/EBUSY/EACCES;
// the hold is short, so retry a few times, then fail with the file name and what to close.
import { accessSync, chmodSync, existsSync, constants as fsConstants, lstatSync, mkdirSync, readlinkSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { ATOMIC_RENAME_BUSY_CODES, ATOMIC_RENAME_DELAY_MS, ATOMIC_RENAME_RETRIES, ATOMIC_TMP_MARK, ATOMIC_TMP_PREFIX } from "../contracts/constants.ts";

export interface AtomicOptions {
  platform?: NodeJS.Platform;
  rename?: (from: string, to: string) => void;
  unlink?: (file: string) => void;
  sleep?: (ms: number) => void;
  write?: (file: string, text: string) => void;
  /** #1681: makes the dir the file lands in (a test seam; the default is a recursive mkdirSync). */
  mkdir?: (dir: string) => void;
  /** #1627: whether the user owns and can write `dir` (a test seam; the default asks the file system). */
  dirAccess?: (dir: string) => DirAccess;
}

export interface DirAccess { owned: boolean; writable: boolean }

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function errCode(e: unknown): string | undefined { return (e as NodeJS.ErrnoException).code; }

/** renameSync that retries "file in use" codes on win32 only; any other code or platform throws at once. */
export function renameWithRetry(from: string, to: string, opts: AtomicOptions = {}): void {
  const rename = opts.rename ?? renameSync;
  const sleep = opts.sleep ?? sleepSync;
  const win = (opts.platform ?? process.platform) === "win32";
  for (let attempt = 0; ; attempt += 1) {
    try { rename(from, to); return; } catch (e) {
      const busy = win && ATOMIC_RENAME_BUSY_CODES.includes(errCode(e) ?? "");
      if (!busy || attempt >= ATOMIC_RENAME_RETRIES) throw e;
      sleep(ATOMIC_RENAME_DELAY_MS);
    }
  }
}

/** unlinkSync that retries "file in use" codes on win32 only (rollback removes a file the host may hold open).
 *  A missing file is done. On the last failure the error names the file and what to close. */
export function unlinkWithRetry(file: string, opts: AtomicOptions = {}): void {
  const unlink = opts.unlink ?? unlinkSync;
  const sleep = opts.sleep ?? sleepSync;
  const win = (opts.platform ?? process.platform) === "win32";
  for (let attempt = 0; ; attempt += 1) {
    try { unlink(file); return; } catch (e) {
      if (errCode(e) === "ENOENT") return;
      const busy = win && ATOMIC_RENAME_BUSY_CODES.includes(errCode(e) ?? "");
      if (!busy || attempt >= ATOMIC_RENAME_RETRIES) throw replaceFailure(file, e, opts);
      sleep(ATOMIC_RENAME_DELAY_MS);
    }
  }
}

/** The error for a failed replace of `file`: names the file and, for a Windows "file in use" code, what to close.
 *  #1627 D-1627-ATOMIC-EACCES-1: on macOS and Linux an EACCES is a dir the user cannot write (the tmp file and the rename
 *  both write the dir), never a program holding the file, so the fix names the dir and the command for it.
 *  #1681 D-1681-MKDIR-FIX-1: `mkdir` is the failed make of the file's dir. The dir at fault is the nearest one that is
 *  there, and on macOS and Linux an EPERM there is a dir that refuses new entries (a file flag, an ACL, a sandbox). */
export function replaceFailure(file: string, e: unknown, opts: AtomicOptions = {}, mkdir = false): Error {
  const code = errCode(e) ?? "";
  const cause = (e as Error).message;
  const platform = opts.platform ?? process.platform;
  const win = platform === "win32";
  const dir = mkdir ? nearestDir(path.dirname(landingFile(file))) : path.dirname(landingFile(file));
  const denied = code === EACCES || (mkdir && code === EPERM);
  const access = !win && denied ? (opts.dirAccess ?? dirAccessOf)(dir) : undefined;
  if (access === undefined && ATOMIC_RENAME_BUSY_CODES.includes(code)) {
    return new Error(`Could not replace ${file}: ${cause}. Fix: close the program using ${file}, then re-run`, { cause: e });
  }
  const chown = `${dir} is owned by another user; run: sudo chown -R "$(id -un)" ${dir}`;
  const refuses = `${dir} refuses new entries (a file flag, an ACL or a sandbox the command runs in); check it with: ${platform === "darwin" ? "ls -ldeO" : "lsattr -d"} ${dir}`;
  const fix = access === undefined ? "check the path and its permissions"
    : code === EPERM ? (access.owned ? refuses : chown)
    : access.writable ? "check the path and its permissions"
    : access.owned ? `${dir} is not writable; run: chmod u+w ${dir}`
    : chown;
  return new Error(`Could not write ${file}: ${cause}. Fix: ${fix}, then re-run`, { cause: e });
}

const EACCES = "EACCES";
const EPERM = "EPERM";
/** `dir`, or the nearest dir above it that is there (a mkdir failed on the first missing part below it). */
function nearestDir(dir: string): string {
  let cur = dir;
  while (!existsSync(cur) && path.dirname(cur) !== cur) cur = path.dirname(cur);
  return cur;
}
/** The user's own access to `dir`. A dir that cannot be read counts as writable: the fix line stays the general one. */
function dirAccessOf(dir: string): DirAccess {
  try {
    const owned = process.getuid === undefined || statSync(dir).uid === process.getuid();
    try {
      accessSync(dir, fsConstants.W_OK);
      return { owned, writable: true };
    } catch {
      return { owned, writable: false };
    }
  } catch {
    return { owned: true, writable: true };
  }
}

/** Remove a leftover file (the tmp file, or a file a failed first write created) after a failed write. A tmp file the host or a scanner still holds must not hide the
 *  real error, so a failure here is dropped: the next run writes its own pid-named tmp file. DEVIATIONS D-WIN-ATOMIC-6. */
export function removeTmpFile(tmp: string, opts: AtomicOptions = {}): void {
  try { unlinkWithRetry(tmp, opts); } catch { /* leftover tmp file; the caller reports the write error */ }
}

// #1590 D-1590-ATOMIC-LINK-MODE-1: the file a write lands in. A symlink is followed hop by hop to its target (a link to a
// file not there yet lands at that target), so a host config kept as a link (stow, chezmoi, yadm) stays a link and its
// target gets the text. LINK_HOPS_MAX is SQLite's and the kernel's own loop bound.
const LINK_HOPS_MAX = 40;
function landingFile(file: string): string {
  let cur = file;
  for (let hop = 0; hop < LINK_HOPS_MAX; hop += 1) {
    let link: string;
    try {
      if (!lstatSync(cur).isSymbolicLink()) return cur;
      link = readlinkSync(cur);
    } catch {
      return cur; // not there yet: the write creates it
    }
    cur = path.resolve(path.dirname(cur), link);
  }
  return cur;
}

/** Write `text` to a tmp file next to `file`, then rename it over `file`. On failure the tmp file is removed,
 *  the old `file` is untouched, and the error names `file`. #1590 D-1590-ATOMIC-LINK-MODE-1: a symlinked `file` is
 *  written at its target, and an existing file keeps its own mode (the tmp file is created under the umask). */
export function atomicWriteFile(file: string, text: string, opts: AtomicOptions = {}): void {
  const target = landingFile(file);
  try {
    (opts.mkdir ?? ((dir: string) => { mkdirSync(dir, { recursive: true }); }))(path.dirname(target));
  } catch (e) {
    throw replaceFailure(file, e, opts, true); // #1681 D-1681-MKDIR-FIX-1: the fix line names the dir that refused the new one
  }
  const tmp = path.join(path.dirname(target), `${ATOMIC_TMP_PREFIX}${path.basename(target)}${ATOMIC_TMP_MARK}${process.pid}`);
  let mode: number | undefined;
  try {
    mode = statSync(target).mode & 0o7777;
  } catch {
    // a new file: the default mode
  }
  try {
    (opts.write ?? writeFileSync)(tmp, text);
    if (mode !== undefined) chmodSync(tmp, mode);
    renameWithRetry(tmp, target, opts);
  } catch (e) {
    removeTmpFile(tmp, opts);
    throw replaceFailure(file, e, opts);
  }
}
