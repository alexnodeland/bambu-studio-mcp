import { createServer, type Socket } from "node:net";
import type { Child, Runner } from "./runner.js";

/**
 * A loopback relay between ffmpeg and the printer's RTSPS server. Two things stand in ffmpeg's own way
 * (found against a real X2D, 2026-12-02):
 *
 * - The printer's TLS never answers a ClientHello from current OpenSSL (Homebrew ffmpeg's and Node's stall at
 *   "write client hello", whatever the versions and ciphers), but completes with macOS's own stacks. So TLS is
 *   left to macOS's /usr/bin/openssl (LibreSSL), one `s_client` per connection.
 * - Its server, LIVE555, answers a request line addressed rtsp://… with a redirect to rtsps://. So the relay
 *   rewrites each request line's loopback address to the printer's rtsps:// one, and nothing else: headers pass
 *   untouched, the Digest Authorization among them, whose `uri` LIVE555 checks as sent.
 *
 * ffmpeg connects to rtsp://127.0.0.1:<port>, in plain RTSP over TCP. The access code never crosses the loopback
 * or the TLS link itself, only Digest hashes made from it.
 */

/** macOS's own openssl, LibreSSL: the printer's TLS answers it. */
export const LIBRESSL = "/usr/bin/openssl";

/** A message head past this many bytes without its end isn't RTSP: it is passed on as it is. */
const MAX_HEAD = 64 * 1024;

/**
 * Rewrites the request lines of an RTSP client's byte stream, and nothing else. The stream holds RTSP requests
 * (a request line, headers, an empty line, then Content-Length bytes of body) and, over TCP, interleaved binary
 * frames ("$", a channel, a 2-byte length, then that many bytes). Each request's head is held until it is whole,
 * since a chunk can end anywhere; bodies and frames pass through unread. A request line whose URL is the loopback
 * address `from` (with or without credentials before it) gets `to` instead; any other line, and every header, is
 * left as it is.
 */
export class RequestLineRewriter {
  private pending: Buffer = Buffer.alloc(0);
  /** Bytes still to pass through unread: the rest of a body or of an interleaved frame. */
  private passing = 0;
  private readonly prefix: RegExp;

  constructor(
    from: { host: string; port: number },
    private readonly to: string,
  ) {
    // Every character a pattern gives a meaning to, escaped: the host is only ever matched as itself.
    const host = from.host.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
    this.prefix = new RegExp(`^rtsp://(?:[^@/\\s]*@)?${host}:${from.port}(?=/|$)`);
  }

  /** The bytes to send on for this chunk: everything up to a head not yet whole. */
  feed(chunk: Buffer): Buffer {
    const data = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    this.pending = Buffer.alloc(0);
    const out: Buffer[] = [];
    let i = 0;
    while (i < data.length) {
      if (this.passing > 0) {
        const n = Math.min(this.passing, data.length - i);
        out.push(data.subarray(i, i + n));
        i += n;
        this.passing -= n;
      } else if (data[i] === 0x24) {
        if (data.length - i < 4) {
          this.pending = data.subarray(i);
          break;
        }
        this.passing = data.readUInt16BE(i + 2);
        out.push(data.subarray(i, i + 4));
        i += 4;
      } else {
        const end = data.indexOf("\r\n\r\n", i, "latin1");
        if (end < 0) {
          const rest = data.subarray(i);
          if (rest.length > MAX_HEAD) out.push(rest);
          else this.pending = rest;
          break;
        }
        const head = data.subarray(i, end + 4).toString("latin1");
        out.push(Buffer.from(this.rewrite(head), "latin1"));
        const length = /\r\nContent-Length:\s*(\d+)\s*\r\n/i.exec(head);
        this.passing = length === null ? 0 : Number(length[1]);
        i = end + 4;
      }
    }
    return Buffer.concat(out);
  }

  private rewrite(head: string): string {
    const eol = head.indexOf("\r\n");
    const m = /^([A-Z_]+) (\S+)( RTSP\/\d\.\d)$/.exec(head.slice(0, eol));
    const url = m?.[2] ?? "";
    const at = this.prefix.exec(url);
    if (m === null || at === null) return head;
    return `${m[1]} ${this.to}${url.slice(at[0].length)}${m[3]}${head.slice(eol)}`;
  }
}

export interface Relay {
  /** The loopback port ffmpeg connects to. */
  port: number;
  /** What went wrong on the printer's side, if anything did: no TLS answer, or no data for too long. */
  failure(): string | null;
  /** Closes everything: the connections, their s_client processes, the server. */
  close(): Promise<void>;
}

export interface RelayLimits {
  /** A connection with no data either way for this long is closed. */
  idleMs: number;
  /** The relay closes itself after this long, whatever happens. */
  lifeMs: number;
}

const LIMITS: RelayLimits = { idleMs: 10_000, lifeMs: 30_000 };

/** The last line of what s_client said, short. It never holds the access code: s_client never sees it. */
function lastLine(text: string): string {
  return (
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "")
      .at(-1) ?? ""
  ).slice(0, 200);
}

/**
 * A relay on 127.0.0.1, on a free port, to the printer's RTSPS server at `host`:`port`. Each connection gets its
 * own `/usr/bin/openssl s_client -quiet -connect host:port`, whose stdin and stdout carry the RTSP stream.
 */
export function startRelay(
  runner: Runner,
  target: { host: string; port: number },
  limits: RelayLimits = LIMITS,
): Promise<Relay> {
  const sockets = new Set<Socket>();
  const children = new Set<Child>();
  let failure: string | null = null;
  let timer: NodeJS.Timeout | undefined;
  const fail = (why: string) => {
    failure ??= why;
  };
  const server = createServer((sock) => {
    sockets.add(sock);
    const address = server.address() as { port: number };
    const rewriter = new RequestLineRewriter(
      { host: "127.0.0.1", port: address.port },
      `rtsps://${target.host}:${target.port}`,
    );
    const child = runner.spawn(LIBRESSL, ["s_client", "-quiet", "-connect", `${target.host}:${target.port}`]);
    children.add(child);
    let said = "";
    let answered = false;
    child.stderr.on("data", (b: Buffer) => {
      said = (said + b.toString("utf8")).slice(-2_000);
    });
    child.stdout.on("data", (b: Buffer) => {
      answered = true;
      sock.write(b);
    });
    sock.on("data", (b: Buffer) => {
      child.stdin.write(rewriter.feed(b));
    });
    sock.setTimeout(limits.idleMs, () => {
      fail(`no data from the printer at ${target.host}:${target.port} for ${limits.idleMs / 1000} s`);
      sock.destroy();
    });
    // An error is followed by "close", which kills the child.
    sock.on("error", sock.destroy.bind(sock));
    sock.on("close", () => {
      sockets.delete(sock);
      child.kill();
    });
    child.onExit(() => {
      children.delete(child);
      if (!answered) {
        const why = lastLine(said);
        fail(`no TLS answer from ${target.host}:${target.port}${why === "" ? "" : ` (${why})`}`);
      }
      sock.destroy();
    });
  });
  const close = () =>
    new Promise<void>((resolve) => {
      clearTimeout(timer);
      for (const sock of sockets) sock.destroy();
      for (const child of children) child.kill();
      server.close(() => resolve());
    });
  timer = setTimeout(() => {
    fail(`the relay to ${target.host}:${target.port} ran out of time (${limits.lifeMs / 1000} s)`);
    void close();
  }, limits.lifeMs);
  timer.unref();
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({ port: (server.address() as { port: number }).port, failure: () => failure, close });
    });
  });
}
