// impl/03 §6, impl/05 §4, TECH-SPEC GP5 (proxy env, SSRF per hop), DECISIONS-r3 Q19, DECISIONS-r4 A8/A52/B57,
// DEVIATIONS D-M2-T5-2, D-1403-PROXY-NOT-TARGET-1, D-SSRF-FAKEIP-1. One path: resolve the URL's own host and check every address on
// every hop (with or without a proxy), connect to the checked address or to the proxy the environment names (no second
// DNS lookup of the target), follow redirects as new hops.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import type { Socket } from "node:net";
import { join } from "node:path";
import { connect as tlsConnect } from "node:tls";
import { D1_PACKAGE_FILE, FETCH_MAX_HOPS } from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import { ownBundleDir } from "../ops/bundle-dir.ts";

// impl/03 §6 step 3 / "Constants used": fixed protocol data, not tunable, written inline.
const PRIVATE_RANGES: ReadonlyArray<readonly [string, number, "ipv4" | "ipv6"]> = [
  ["127.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["0.0.0.0", 8, "ipv4"], // D-SSRF-RANGES-1: "this network", not only 0.0.0.0
  ["100.64.0.0", 10, "ipv4"], // D-SSRF-RANGES-1: shared address space (RFC 6598), cloud metadata lives here
  ["198.18.0.0", 15, "ipv4"], // D-SSRF-RANGES-1: benchmark networks (RFC 2544)
  ["240.0.0.0", 4, "ipv4"], // D-SSRF-RANGES-1: reserved and broadcast
  ["::1", 128, "ipv6"],
  ["::", 128, "ipv6"],
  ["::", 96, "ipv6"], // D-SSRF-RANGES-1: IPv4-compatible (::a.b.c.d), deprecated, never a public origin
  ["64:ff9b:1::", 48, "ipv6"], // D-SSRF-RANGES-1: local-use NAT64 (RFC 8215)
  ["fc00::", 7, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["fec0::", 10, "ipv6"], // D-SSRF-RANGES-1: site-local (RFC 3879)
  ["2001:2::", 48, "ipv6"], // D-1616-FAKEIP-DUAL-STACK-1: IPv6 benchmarking (RFC 5180), the IPv6 twin of 198.18.0.0/15
];
const BLOCKED = new BlockList();
for (const [net, prefix, type] of PRIVATE_RANGES) BLOCKED.addSubnet(net, prefix, type);

// D-SSRF-FAKEIP-1 (#1403): a Fake-IP DNS (Mihomo, OpenClash, Clash) answers every name with an address in the RFC 2544
// pool. The guard learns this once per process: it resolves a random name under .invalid, which RFC 6761 says never
// resolves. A normal resolver answers NXDOMAIN; only an answer inside the pool turns on the exemption, and it covers
// DNS-resolved names in the pool only. IP literals and every other range stay blocked.
// D-1616-FAKEIP-DUAL-STACK-1 (#1616): with IPv6 on, the same resolver also answers AAAA from an IPv6 pool: 2001:2::/48
// (Clash Verge on macOS) or fc00::/18 (the mihomo and sing-box default). The probe needs every address of both
// families in a pool.
const FAKE_IP_POOL = new BlockList();
FAKE_IP_POOL.addSubnet("198.18.0.0", 15, "ipv4");
FAKE_IP_POOL.addSubnet("2001:2::", 48, "ipv6");
FAKE_IP_POOL.addSubnet("fc00::", 18, "ipv6");
const FAKE_IP_PROBE_TLD = ".invalid";
const FAKE_IP_PROBE_BYTES = 8;
const FAKE_IP_PROBE_MS = 1500;
let fakeIpProbe: Promise<boolean> | undefined;

function inFakeIpPool(address: string): boolean {
  const family = isIP(address);
  return family !== 0 && FAKE_IP_POOL.check(address, family === 4 ? "ipv4" : "ipv6");
}

// One shared probe per process, started only when a name resolves into the pool. A timeout or an error is "no".
function fakeIpResolver(): Promise<boolean> {
  fakeIpProbe ??= new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), FAKE_IP_PROBE_MS);
    timer.unref();
    lookup(randomBytes(FAKE_IP_PROBE_BYTES).toString("hex") + FAKE_IP_PROBE_TLD, { all: true }).then(
      (addrs) => resolve(addrs.length > 0 && addrs.every((a) => inFakeIpPool(a.address))),
      () => resolve(false),
    ).finally(() => clearTimeout(timer));
  });
  return fakeIpProbe;
}

// RFC 9110 status classes (fixed protocol data, D-M2-T5-2).
const STATUS_OK_FIRST = 200;
const STATUS_OK_END = 300;
const STATUS_REDIRECT: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

// D-1380-FETCH-UA-1 (#1380): every request names itself, as v1's undici fetch did (user-agent and accept). Some
// hosts (en.wikipedia.org) answer 403 to a request with no user-agent. The version comes once from the bundle's
// package.json; the dev tree has none, so it is "dev".
const UA_HOME = "https://github.com/mksglu/context-mode";
const UA_DEV_VERSION = "dev";
let namedHeaders: Readonly<Record<string, string>> | undefined;
function baseHeaders(): Readonly<Record<string, string>> {
  if (namedHeaders === undefined) {
    let version = UA_DEV_VERSION;
    try {
      const v: unknown = JSON.parse(readFileSync(join(ownBundleDir(), D1_PACKAGE_FILE), "utf8")).version;
      if (typeof v === "string" && v !== "") version = v;
    } catch {
      // no package.json next to the bundle: the dev tree
    }
    namedHeaders = Object.freeze({ "user-agent": "context-mode/" + version + " (+" + UA_HOME + ")", accept: "*/*", "accept-encoding": ACCEPT_ENCODING });
  }
  return namedHeaders;
}

// #1603 D-1603-FETCH-ENCODING-1: the codings the fetcher decodes (RFC 9110 section 8.4), named in accept-encoding. A body
// is decoded by its content-encoding before it is returned; a coding outside this list fails the fetch. The decoded size
// is capped, so a small compressed body cannot grow without bound.
const ACCEPT_ENCODING = "gzip, deflate, br";
const FETCH_DECODED_MAX_BYTES = 64 * 1024 * 1024;
const BODY_TOO_LARGE = "ERR_BUFFER_TOO_LARGE"; // node:zlib's code past maxOutputLength; a plain body past the cap says the same
const DEFLATE_ZLIB_CMF = 0x78; // RFC 1950: a zlib stream starts with CMF 0x78 (deflate, 32K window); else raw deflate
function decodeOne(body: Buffer, coding: string): Buffer {
  // node:zlib only when a body is encoded: a static import costs every server start about 2 ms.
  const { brotliDecompressSync, gunzipSync, inflateRawSync, inflateSync } = process.getBuiltinModule("node:zlib") as typeof import("node:zlib");
  const cap = { maxOutputLength: FETCH_DECODED_MAX_BYTES };
  if (coding === "gzip" || coding === "x-gzip") return gunzipSync(body, cap);
  if (coding === "deflate") return body[0] === DEFLATE_ZLIB_CMF ? inflateSync(body, cap) : inflateRawSync(body, cap);
  if (coding === "br") return brotliDecompressSync(body, cap);
  throw fail("content-encoding " + coding);
}
/** The body as the origin sent it, with each content-encoding undone, last applied first. identity is no coding. */
function decodeBody(body: Buffer, header: string | undefined): Buffer {
  if (header === undefined) return body;
  const codings = header.split(",").map((c) => c.trim().toLowerCase()).filter((c) => c !== "" && c !== "identity");
  let out = body;
  try {
    for (let i = codings.length - 1; i >= 0; i -= 1) out = decodeOne(out, codings[i]);
  } catch (err) {
    throw err instanceof CtxError ? err : fail(causeCode(err));
  }
  return out;
}

// #1602 D-1602-FETCH-CHARSET-1: the text of a fetched body by the charset it declares: the content-type parameter, else
// (html) a <meta charset> or http-equiv content charset in the first 1024 bytes (the HTML prescan window). UTF-8, no
// charset or a label TextDecoder does not know is read as UTF-8, as before.
const META_PRESCAN_BYTES = 1024;
const CHARSET_PARAM = "charset=";
const UTF8_LABELS: ReadonlySet<string> = new Set(["utf-8", "utf8", "unicode-1-1-utf-8"]);
const LABEL_END = new Set(['"', "'", ";", ">", "/", " ", "\t", "\n", "\r", "\f"]);
function charsetAfter(text: string, at: number): string {
  let i = at;
  while (i < text.length && (text[i] === '"' || text[i] === "'" || text[i] === " ")) i += 1;
  let j = i;
  while (j < text.length && !LABEL_END.has(text[j])) j += 1;
  return text.slice(i, j);
}
function headerCharset(contentType: string): string {
  const lower = contentType.toLowerCase();
  const at = lower.indexOf(CHARSET_PARAM);
  return at < 0 ? "" : charsetAfter(lower, at + CHARSET_PARAM.length);
}
function metaCharset(body: Buffer): string {
  const head = body.subarray(0, META_PRESCAN_BYTES).toString("latin1").toLowerCase();
  for (let at = head.indexOf("<meta"); at >= 0; at = head.indexOf("<meta", at + 1)) {
    const end = head.indexOf(">", at);
    const tag = head.slice(at, end < 0 ? head.length : end);
    const c = tag.indexOf(CHARSET_PARAM);
    if (c >= 0) return charsetAfter(tag, c + CHARSET_PARAM.length);
  }
  return "";
}
export function bodyText(body: Buffer, contentType: string, html: boolean): string {
  const label = headerCharset(contentType) || (html ? metaCharset(body) : "");
  if (label === "" || UTF8_LABELS.has(label)) return body.toString("utf8");
  let decoder: TextDecoder;
  try { decoder = new TextDecoder(label); } catch { return body.toString("utf8"); } // a label the WHATWG list does not know
  return decoder.encoding === "utf-8" ? body.toString("utf8") : decoder.decode(body);
}

type Target = { host: string; port: number; address: string };
type Proxy = { url: URL; auth: string | undefined };

function fail(code: string | number): CtxError {
  return new CtxError("FETCH_FAILED", { code });
}

// Low-level code only: never the message or the stack (#1135, #1172).
function causeCode(err: unknown): string {
  if (err instanceof CtxError) return "";
  const e = err as { code?: unknown; name?: unknown; errors?: unknown[] } | null;
  if (e && typeof e.code === "string" && e.code !== "") return e.code;
  if (e && Array.isArray(e.errors) && e.errors.length > 0) return causeCode(e.errors[0]);
  if (e && typeof e.name === "string" && e.name !== "") return e.name;
  return "UNKNOWN";
}

function bare(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

// The scheme's default port comes from Node's own agents, not a literal (D-M2-T5-2).
function defaultPort(protocol: string): number {
  const agent = (protocol === "https:" ? https.globalAgent : http.globalAgent) as http.Agent & { defaultPort: number };
  return agent.defaultPort;
}

function parseUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch (err) {
    throw fail(causeCode(err));
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw fail("ERR_INVALID_PROTOCOL");
  return u;
}

function envValue(upper: string): string | undefined {
  const v = process.env[upper] ?? process.env[upper.toLowerCase()];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

// #1518 D-1518-NO-PROXY-1: a CIDR entry (a.b.c.d/n, v6/n) holds an IP literal host of the same family in its range.
function inCidr(host: string, family: number, net: string, bits: string): boolean {
  if (isIP(net) !== family || bits === "" || ![...bits].every((c) => c >= "0" && c <= "9")) return false;
  const type = family === 4 ? "ipv4" : "ipv6";
  const range = new BlockList();
  try { range.addSubnet(net, Number(bits), type); } catch { return false; }
  return range.check(host, type);
}

// #1518 D-1518-NO-PROXY-1: one NO_PROXY entry split into host and optional port: "host:port", "[v6]:port", or a bare v6.
function entryHostPort(entry: string): { name: string; port?: string } {
  if (entry.startsWith("[")) {
    const close = entry.indexOf("]");
    const rest = close < 0 ? "" : entry.slice(close + 1);
    return { name: entry.slice(1, close < 0 ? undefined : close), ...(rest.startsWith(":") ? { port: rest.slice(1) } : {}) };
  }
  const colon = entry.indexOf(":");
  return colon >= 0 && colon === entry.lastIndexOf(":") ? { name: entry.slice(0, colon), port: entry.slice(colon + 1) } : { name: entry };
}

// Step 1 (#1518 D-1518-NO-PROXY-1): NO_PROXY in the forms curl and Node read: "*" is every host; "host", ".host" and
// "*.host" are that host and its subdomains; "host:port" is that host on that port only; a CIDR entry is an IP literal
// host in that range. The SSRF check runs on the direct path as on every hop.
function noProxy(u: URL): boolean {
  const host = bare(u.hostname).toLowerCase();
  const family = isIP(host);
  const port = (): number => (u.port === "" ? defaultPort(u.protocol) : Number(u.port));
  for (const item of (envValue("NO_PROXY") ?? "").split(",")) {
    const entry = item.trim().toLowerCase();
    if (entry === "*") return true;
    const slash = entry.indexOf("/");
    if (slash >= 0) {
      if (family !== 0 && inCidr(host, family, entry.slice(0, slash), entry.slice(slash + 1))) return true;
      continue;
    }
    const at = entryHostPort(entry);
    const name = at.name.startsWith("*.") ? at.name.slice(2) : at.name.startsWith(".") ? at.name.slice(1) : at.name;
    if (name === "" || (host !== name && !host.endsWith("." + name))) continue;
    if (at.port === undefined || Number(at.port) === port()) return true;
  }
  return false;
}

// Step 1: per-scheme proxy env, upper case first; an http:// or https:// proxy (https: TLS to the proxy, #1518).
// #1617 D-1617-PROXY-CREDENTIAL-1: a credential with a bare "%" (not a %-escape) is a bad proxy setting: the same
// FETCH_FAILED line as a proxy URL that does not parse, never a raw URIError out of safeFetch.
function credential(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    throw fail("ERR_INVALID_URL");
  }
}

function pickProxy(u: URL): Proxy | undefined {
  const raw = envValue(u.protocol === "https:" ? "HTTPS_PROXY" : "HTTP_PROXY");
  if (raw === undefined || noProxy(u)) return undefined;
  const p = parseUrl(raw.includes("://") ? raw : "http://" + raw);
  const auth = p.username === "" ? undefined
    : "Basic " + Buffer.from(credential(p.username) + ":" + credential(p.password)).toString("base64");
  return { url: p, auth };
}

// The eight 16-bit words of an IPv6 address (a zone id after "%" is dropped; a dotted tail gives two words).
function ipv6Words(address: string): number[] {
  const zone = address.indexOf("%");
  const a = zone < 0 ? address : address.slice(0, zone);
  const words = (part: string): number[] => {
    if (part === "") return [];
    const out: number[] = [];
    for (const w of part.split(":")) {
      if (w.includes(".")) {
        const q = w.split(".").map(Number) as [number, number, number, number];
        out.push(q[0] * 256 + q[1], q[2] * 256 + q[3]);
      } else out.push(parseInt(w, 16));
    }
    return out;
  };
  const gap = a.indexOf("::");
  if (gap < 0) return words(a);
  const head = words(a.slice(0, gap));
  const tail = words(a.slice(gap + 2));
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

function dotted(hi: number, lo: number): string {
  return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

// D-SSRF-RANGES-1: the IPv4 address a NAT64 (64:ff9b::/96) or 6to4 (2002::/16) address carries, else undefined.
function embeddedIpv4(address: string): string | undefined {
  const w = ipv6Words(address);
  if (w[0] === 0x64 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
    return dotted(w[6] as number, w[7] as number);
  }
  if (w[0] === 0x2002) return dotted(w[1] as number, w[2] as number);
  return undefined;
}

function checkAddress(hostname: string, address: string): void {
  const family = isIP(address);
  const inner = family === 6 ? embeddedIpv4(address) : undefined;
  if (family === 0 || BLOCKED.check(address, family === 4 ? "ipv4" : "ipv6") || (inner !== undefined && BLOCKED.check(inner, "ipv4"))) {
    throw new CtxError("SSRF", { host: hostname });
  }
}

// Step 3 for a name: every address must pass; an address in the Fake-IP pool passes only behind a Fake-IP resolver.
async function checkResolved(host: string, addrs: { address: string }[], signal: AbortSignal): Promise<void> {
  const pooled = isIP(host) === 0 ? addrs.filter((a) => inFakeIpPool(a.address)) : [];
  for (const a of addrs) if (!pooled.includes(a)) checkAddress(host, a.address);
  if (pooled.length === 0) return;
  const fakeIp = await fakeIpResolver();
  if (signal.aborted) throw fail("ABORT_ERR");
  if (!fakeIp) checkAddress(host, (pooled[0] as { address: string }).address);
}

// Steps 2-3: resolve in this process; for the URL's own host, reject if any address is private. The proxy the
// environment names is where the socket goes, not a target the model chose (#1403), so it is resolved unchecked.
async function lookupAll(host: string, signal: AbortSignal): Promise<{ address: string }[]> {
  let addrs: { address: string }[];
  try {
    addrs = await lookup(host, { all: true });
  } catch (err) {
    throw fail(causeCode(err));
  }
  if (signal.aborted) throw fail("ABORT_ERR");
  if (addrs.length === 0) throw fail("ENOTFOUND");
  return addrs;
}

async function resolveTarget(u: URL, signal: AbortSignal, checked: boolean): Promise<Target> {
  const host = bare(u.hostname);
  const addrs = await lookupAll(host, signal);
  if (checked) await checkResolved(host, addrs, signal);
  return { host, port: u.port === "" ? defaultPort(u.protocol) : Number(u.port), address: addrs[0].address };
}

// D-1403-PROXY-NOT-TARGET-1: through a proxy, the target is still checked on every hop. An IP literal and a name that
// resolves here are checked on every address; a name only the proxy can resolve (a proxy-only network) goes to the
// proxy, as D-M2-T5-2 had it.
async function checkProxiedTarget(u: URL, signal: AbortSignal): Promise<void> {
  const host = bare(u.hostname);
  if (isIP(host) !== 0) return checkAddress(host, host);
  let addrs: { address: string }[];
  try {
    addrs = await lookupAll(host, signal);
  } catch (err) {
    if (signal.aborted) throw err;
    return;
  }
  await checkResolved(host, addrs, signal);
}

function tlsName(host: string): string | undefined {
  return isIP(host) === 0 ? host : undefined;
}

// Step 4: one request on the checked address; through the proxy when one was picked.
function request(u: URL, conn: Target, proxy: Proxy | undefined, signal: AbortSignal): Promise<http.IncomingMessage> {
  const host = bare(u.hostname);
  const port = u.port === "" ? defaultPort(u.protocol) : Number(u.port);
  const path = u.pathname + u.search;
  return new Promise((resolve, reject) => {
    const onErr = (err: unknown) => reject(fail(causeCode(err)));
    if (proxy === undefined) {
      const mod = u.protocol === "https:" ? https : http;
      const req = mod.request({ host: conn.address, port, path, signal, servername: tlsName(host), headers: { ...baseHeaders(), host: u.host } });
      req.on("response", resolve).on("error", onErr).end();
      return;
    }
    const proxyHeaders: Record<string, string> = proxy.auth === undefined ? { ...baseHeaders() }
      : { ...baseHeaders(), "proxy-authorization": proxy.auth };
    // #1518 D-1518-HTTPS-PROXY-1: an https:// proxy is reached over TLS, checked against the proxy's own name.
    const toProxy = proxy.url.protocol === "https:" ? https : http;
    const proxyTls = proxy.url.protocol === "https:" ? { servername: tlsName(bare(proxy.url.hostname)) } : {};
    if (u.protocol === "http:") {
      const req = toProxy.request({ host: conn.address, port: conn.port, path: u.href, signal, ...proxyTls, headers: { host: u.host, ...proxyHeaders } });
      req.on("response", resolve).on("error", onErr).end();
      return;
    }
    const authority = (isIP(host) === 6 ? "[" + host + "]" : host) + ":" + port;
    const tunnel = toProxy.request({ host: conn.address, port: conn.port, method: "CONNECT", path: authority, signal, ...proxyTls, headers: { host: authority, ...proxyHeaders } });
    tunnel.on("error", onErr);
    tunnel.on("connect", (res: http.IncomingMessage, socket: Socket) => {
      if (res.statusCode !== STATUS_OK_FIRST) {
        socket.destroy();
        reject(fail(res.statusCode ?? "ERR_PROXY_CONNECT"));
        return;
      }
      const req = https.request({
        host, port, path, signal, headers: { ...baseHeaders(), host: u.host },
        createConnection: () => tlsConnect({ socket, host, servername: tlsName(host) }),
      });
      req.on("response", resolve).on("error", onErr).end();
    });
    tunnel.end();
  });
}

// #1611 D-1611-COLLECT-BOUND-1: a plain body has the bound a compressed one has decoded (FETCH_DECODED_MAX_BYTES), and the
// same line; past it the socket is closed and nothing is kept.
function readBody(res: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    res.on("data", (b: Buffer) => {
      size += b.length;
      if (size <= FETCH_DECODED_MAX_BYTES) return void parts.push(b);
      parts.length = 0;
      reject(fail(BODY_TOO_LARGE));
      res.destroy();
    });
    res.on("end", () => resolve(Buffer.concat(parts)));
    res.on("error", (err) => reject(fail(causeCode(err))));
    res.on("aborted", () => reject(fail("ECONNRESET")));
  });
}

/**
 * `onHop` (D-SEC-WEBFETCH-1, H4) sees each URL before it is fetched, the first one and every redirect target (hop 0, 1, ...);
 * it throws to stop the fetch (the user's WebFetch rules), and its error is the caller's.
 */
export async function safeFetch(url: string, signal: AbortSignal, onHop?: (url: URL, hop: number) => void): Promise<{ body: Buffer; contentType: string; finalUrl: string }> {
  let current = parseUrl(url);
  for (let hop = 0; ; hop += 1) {
    if (signal.aborted) throw fail("ABORT_ERR");
    onHop?.(current, hop);
    const proxy = pickProxy(current);
    // D-1403-PROXY-NOT-TARGET-1: the target is checked on every hop; a private proxy from env (a Docker sandbox, a
    // corporate proxy) is where the socket goes and carries public targets only.
    if (proxy !== undefined) await checkProxiedTarget(current, signal);
    const conn = await resolveTarget(proxy === undefined ? current : proxy.url, signal, proxy === undefined);
    const res = await request(current, conn, proxy, signal);
    const status = res.statusCode ?? 0;
    const location = res.headers.location;
    if (STATUS_REDIRECT.has(status) && location !== undefined) {
      res.resume();
      if (hop >= FETCH_MAX_HOPS) throw fail("ERR_TOO_MANY_REDIRECTS");
      let next: URL;
      try {
        next = new URL(location, current);
      } catch (err) {
        throw fail(causeCode(err));
      }
      // D-1462-REDIRECT-DOWNGRADE-1: once a hop is https, every later hop stays https (no plain-text downgrade).
      if (current.protocol === "https:" && next.protocol !== "https:") throw fail("ERR_REDIRECT_DOWNGRADE");
      current = parseUrl(next.href);
      continue;
    }
    if (status < STATUS_OK_FIRST || status >= STATUS_OK_END) {
      res.resume();
      // D-1380-FETCH-UA-1: name the host that refused, so the user knows which hop failed.
      throw fail(status + " from " + bare(current.hostname));
    }
    const body = decodeBody(await readBody(res), res.headers["content-encoding"]);
    // finalUrl labels the indexed source and is echoed in replies: never carry userinfo (a secret).
    const shown = new URL(current.href);
    shown.username = "";
    shown.password = "";
    return { body, contentType: res.headers["content-type"] ?? "", finalUrl: shown.href };
  }
}
