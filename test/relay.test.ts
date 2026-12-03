import { connect } from "node:net";
import { describe, expect, test } from "vitest";
import { LIBRESSL, RequestLineRewriter, startRelay } from "../src/relay.js";
import { type FakeChild, FakeRunner } from "./helpers.js";

const TO = "rtsps://192.0.2.10:322";
const rewriter = () => new RequestLineRewriter({ host: "127.0.0.1", port: 5000 }, TO);
const bytes = (s: string) => Buffer.from(s, "latin1");
/** Feeds chunks in turn, and gives everything that came out, as text. */
const through = (r: RequestLineRewriter, ...chunks: Array<string | Buffer>) =>
  Buffer.concat(chunks.map((c) => r.feed(typeof c === "string" ? bytes(c) : c))).toString("latin1");

// What ffmpeg sent LIVE555 through the relay, once challenged: Digest, whose uri is the loopback URL as sent.
const DESCRIBE =
  "DESCRIBE rtsp://127.0.0.1:5000/streaming/live/1 RTSP/1.0\r\n" +
  "Accept: application/sdp\r\n" +
  "CSeq: 3\r\n" +
  'Authorization: Digest username="bblp", realm="LIVE555 Streaming Media", nonce="5a1f", uri="rtsp://127.0.0.1:5000/streaming/live/1", response="0f3c"\r\n' +
  "Content-Base: rtsp://127.0.0.1:5000/streaming/live/1\r\n" +
  "\r\n";
const DESCRIBED = DESCRIBE.replace(
  "DESCRIBE rtsp://127.0.0.1:5000/streaming/live/1 RTSP/1.0",
  `DESCRIBE ${TO}/streaming/live/1 RTSP/1.0`,
);

describe("RequestLineRewriter", () => {
  test("rewrites the request line, and leaves every header as it is, the Digest uri among them", () => {
    const out = through(rewriter(), DESCRIBE);
    expect(out).toBe(DESCRIBED);
    expect(out).toContain('uri="rtsp://127.0.0.1:5000/streaming/live/1"');
    expect(out).toContain("Content-Base: rtsp://127.0.0.1:5000/streaming/live/1\r\n");
  });

  test("drops credentials in a request line's URL, and takes a URL that ends at the port", () => {
    expect(through(rewriter(), "OPTIONS rtsp://bblp:x@127.0.0.1:5000/a RTSP/1.0\r\nCSeq: 1\r\n\r\n")).toBe(
      `OPTIONS ${TO}/a RTSP/1.0\r\nCSeq: 1\r\n\r\n`,
    );
    expect(through(rewriter(), "OPTIONS rtsp://127.0.0.1:5000 RTSP/1.0\r\n\r\n")).toBe(
      `OPTIONS ${TO} RTSP/1.0\r\n\r\n`,
    );
  });

  test.each([
    "OPTIONS rtsp://127.0.0.1:50001/a RTSP/1.0\r\n\r\n", // another port that starts the same
    "OPTIONS rtsp://127.0.0.2:5000/a RTSP/1.0\r\n\r\n", // another host
    `SETUP ${TO}/streaming/live/1/track1 RTSP/1.0\r\nCSeq: 4\r\n\r\n`, // already the printer's
    "OPTIONS * RTSP/1.0\r\nCSeq: 1\r\n\r\n",
    "RTSP/1.0 200 OK\r\nContent-Base: rtsp://127.0.0.1:5000/\r\n\r\n", // not a request
    "nonsense\r\n\r\n",
  ])("leaves %j as it is", (head) => {
    expect(through(rewriter(), head)).toBe(head);
  });

  test("holds a request split across chunks until its head is whole, wherever the chunks end", () => {
    const r = rewriter();
    const out = [...DESCRIBE].map((c) => r.feed(bytes(c)).toString("latin1"));
    expect(out.join("")).toBe(DESCRIBED);
    // Nothing goes on before the head's end: the rewrite needs the whole line, and the head is held with it.
    expect(out.slice(0, -1).every((o) => o === "")).toBe(true);
    for (const cut of [1, 9, 30, 60, DESCRIBE.length - 2]) {
      expect(through(rewriter(), DESCRIBE.slice(0, cut), DESCRIBE.slice(cut))).toBe(DESCRIBED);
    }
  });

  test("rewrites each of several requests in one chunk", () => {
    const two = `OPTIONS rtsp://127.0.0.1:5000/a RTSP/1.0\r\nCSeq: 1\r\n\r\n${DESCRIBE}`;
    expect(through(rewriter(), two)).toBe(`OPTIONS ${TO}/a RTSP/1.0\r\nCSeq: 1\r\n\r\n${DESCRIBED}`);
  });

  test("passes interleaved binary frames through unread and unchanged, however they are split", () => {
    // An RTCP report over TCP: "$", channel 1, length 12, then bytes that even look like a request.
    const payload = bytes("\r\n\r\nGET rtsp");
    const frame = Buffer.concat([Buffer.from([0x24, 0x01, 0x00, payload.length]), payload]);
    const stream = Buffer.concat([frame, bytes(DESCRIBE), frame]);
    const expected = Buffer.concat([frame, bytes(DESCRIBED), frame]);
    expect(rewriter().feed(stream)).toEqual(expected);
    for (const cut of [1, 2, 3, 5, frame.length + 3]) {
      const r = rewriter();
      expect(Buffer.concat([r.feed(stream.subarray(0, cut)), r.feed(stream.subarray(cut))])).toEqual(
        expected,
      );
    }
  });

  test("passes a body through unread, by its Content-Length", () => {
    const body = "OPTIONS rtsp://127.0.0.1:5000/x RTSP/1.0\r\n\r\n"; // looks like a request: it isn't one
    const head = `SET_PARAMETER rtsp://127.0.0.1:5000/a RTSP/1.0\r\nContent-Length: ${body.length}\r\n\r\n`;
    const then = "OPTIONS rtsp://127.0.0.1:5000/b RTSP/1.0\r\n\r\n";
    const expected = `SET_PARAMETER ${TO}/a RTSP/1.0\r\nContent-Length: ${body.length}\r\n\r\n${body}OPTIONS ${TO}/b RTSP/1.0\r\n\r\n`;
    expect(through(rewriter(), head + body + then)).toBe(expected);
    expect(through(rewriter(), head + body.slice(0, 7), body.slice(7) + then)).toBe(expected);
  });

  test("matches its loopback host as itself, whatever characters it holds", () => {
    const odd = new RequestLineRewriter({ host: "a.b[1]\\c", port: 5000 }, TO);
    expect(through(odd, "OPTIONS rtsp://a.b[1]\\c:5000/x RTSP/1.0\r\n\r\n")).toBe(
      `OPTIONS ${TO}/x RTSP/1.0\r\n\r\n`,
    );
    expect(through(odd, "OPTIONS rtsp://aXb[1]\\c:5000/x RTSP/1.0\r\n\r\n")).toBe(
      "OPTIONS rtsp://aXb[1]\\c:5000/x RTSP/1.0\r\n\r\n",
    );
  });

  test("passes on a head too long to be RTSP, as it is", () => {
    const junk = "x".repeat(70_000);
    expect(through(rewriter(), junk)).toBe(junk);
  });
});

/** A client on the relay's port: sends, and collects what comes back until the relay closes it. */
function client(port: number, send: string) {
  const s = connect(port, "127.0.0.1", () => s.write(send));
  let got = "";
  s.on("data", (b) => {
    got += b.toString("latin1");
  });
  const closed = new Promise<string>((resolve) => s.on("close", () => resolve(got)));
  s.on("error", () => {});
  return { socket: s, closed, got: () => got };
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe("startRelay", () => {
  test("runs macOS's s_client per connection, rewrites requests, carries answers, and closes it all", async () => {
    const runner = new FakeRunner();
    let child: FakeChild | undefined;
    let heard = "";
    runner.onSpawn = (c) => {
      child = c;
      c.stdin.on("data", (b: Buffer) => {
        heard += b.toString("latin1");
        c.stdout.write("RTSP/1.0 200 OK\r\nCSeq: 1\r\n\r\n");
      });
    };
    const relay = await startRelay(runner, { host: "192.0.2.10", port: 322 });
    const c = client(
      relay.port,
      `OPTIONS rtsp://127.0.0.1:${relay.port}/streaming/live/1 RTSP/1.0\r\nCSeq: 1\r\n\r\n`,
    );
    await until(() => c.got() !== "");
    expect(c.got()).toBe("RTSP/1.0 200 OK\r\nCSeq: 1\r\n\r\n");
    expect(heard).toBe(`OPTIONS ${TO}/streaming/live/1 RTSP/1.0\r\nCSeq: 1\r\n\r\n`);
    expect(runner.spawned.map((s) => [s.cmd, ...s.args])).toEqual([
      [LIBRESSL, "s_client", "-quiet", "-connect", "192.0.2.10:322"],
    ]);
    await relay.close();
    await c.closed;
    expect(child?.killed).toBe(true);
    expect(relay.failure()).toBeNull();
    await relay.close(); // twice is fine
  });

  test("kills the s_client when ffmpeg hangs up", async () => {
    const runner = new FakeRunner();
    const relay = await startRelay(runner, { host: "192.0.2.10", port: 322 });
    const c = client(relay.port, "");
    await until(() => runner.spawned.length === 1);
    c.socket.destroy();
    await until(() => runner.spawned[0]?.child.killed === true);
    expect(runner.spawned[0]?.child.killed).toBe(true);
    await relay.close();
  });

  test("names a printer that never answers TLS, with s_client's last words, and hangs up on ffmpeg", async () => {
    const runner = new FakeRunner();
    runner.onSpawn = (c) => {
      c.stderr.write("connect: Connection refused\nconnect:errno=61\n");
      setTimeout(() => c.exit(1), 5);
    };
    const relay = await startRelay(runner, { host: "192.0.2.10", port: 322 });
    await client(relay.port, "OPTIONS * RTSP/1.0\r\n\r\n").closed;
    expect(relay.failure()).toBe("no TLS answer from 192.0.2.10:322 (connect:errno=61)");
    await relay.close();
    const quiet = new FakeRunner();
    quiet.onSpawn = (c) => setTimeout(() => c.exit(1), 5);
    const second = await startRelay(quiet, { host: "192.0.2.10", port: 322 });
    await client(second.port, "").closed;
    expect(second.failure()).toBe("no TLS answer from 192.0.2.10:322");
    await second.close();
  });

  test("closes a connection with no data for its idle time, and itself after its lifetime", async () => {
    const idle = await startRelay(
      new FakeRunner(),
      { host: "192.0.2.10", port: 322 },
      { idleMs: 30, lifeMs: 5_000 },
    );
    await client(idle.port, "").closed;
    expect(idle.failure()).toBe("no data from the printer at 192.0.2.10:322 for 0.03 s");
    await idle.close();
    const short = await startRelay(
      new FakeRunner(),
      { host: "192.0.2.10", port: 322 },
      { idleMs: 5_000, lifeMs: 30 },
    );
    await client(short.port, "").closed;
    expect(short.failure()).toBe("the relay to 192.0.2.10:322 ran out of time (0.03 s)");
    const refused = await new Promise<boolean>((resolve) => {
      const s = connect(short.port, "127.0.0.1");
      s.once("connect", () => resolve(false));
      s.once("error", () => resolve(true));
    });
    expect(refused).toBe(true);
  });
});
