import http from "node:http";
import { fileURLToPath } from "node:url";
import { WebSocketServer, WebSocket } from "ws";
import {
  ConversationRelayEngine,
  SessionSnapshot,
} from "../src/lib/conversation-relay/engine";
import {
  OutboundRelayMessage,
  parseInboundRelayMessage,
} from "../src/lib/conversation-relay/protocol";
import { validateTwilioWsHandshake } from "../src/lib/conversation-relay/signature";

export interface RelayWsServerOptions {
  port?: number;
  host?: string;
  path?: string;
  publicWsUrl?: string;
  authToken?: string;
  requireSignature?: boolean;
  tokenStreamDelayMs?: number;
}

export interface RunningRelayWsServer {
  httpServer: http.Server;
  wss: WebSocketServer;
  port: number;
  wsUrl: string;
  getSessionSnapshot: (callSid: string) => SessionSnapshot | null;
  close: () => Promise<void>;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (ms <= 0) return Promise.resolve(!signal.aborted);
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function startRelayWsServer(
  options: RelayWsServerOptions = {}
): Promise<RunningRelayWsServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort =
    options.port ?? Number(process.env.RELAY_WS_PORT || 8787);
  const wsPath = options.path ?? "/ws/relay";
  const tokenDelayMs = options.tokenStreamDelayMs ?? 28;
  const authToken = options.authToken ?? process.env.TWILIO_AUTH_TOKEN ?? "";
  const hasRealToken =
    Boolean(authToken) &&
    authToken !== "replace_with_twilio_primary_auth_token";
  const requireSignature =
    options.requireSignature ??
    (process.env.TWILIO_VALIDATE_SIGNATURE === "true" && hasRealToken);

  const sessionsByCallSid = new Map<string, ConversationRelayEngine>();

  const httpServer = http.createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === "/healthz" || req.url === "/") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          service: "lineward-conversationrelay-ws",
          status: "ok",
          wsPath,
          signatureEnforced: requireSignature,
          activeSessions: sessionsByCallSid.size,
        })
      );
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (req, socket, head) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || host}`);
    if (reqUrl.pathname !== wsPath) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const isSimulatorBypass =
      !requireSignature && reqUrl.searchParams.get("client") === "simulator";

    if (requireSignature && !isSimulatorBypass) {
      const signature = req.headers["x-twilio-signature"];
      const sigValue = Array.isArray(signature) ? signature[0] : signature;
      const protoHeader = req.headers["x-forwarded-proto"];
      const proto =
        (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) === "https"
          ? "wss"
          : "ws";
      const reconstructedUrl =
        options.publicWsUrl ||
        `${proto}://${req.headers.host || `${host}:${requestedPort}`}${req.url || wsPath}`;

      const valid = validateTwilioWsHandshake({
        authToken,
        signature: sigValue,
        wsUrl: reconstructedUrl,
      });

      if (!valid) {
        socket.write(
          "HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nInvalid X-Twilio-Signature\r\n"
        );
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws: WebSocket) => {
    let boundEngine = new ConversationRelayEngine();
    let consecutiveMalformed = 0;

    const sendFrame = (frame: OutboundRelayMessage) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(frame));
      }
    };

    ws.on("message", async (rawBuffer) => {
      const rawText = rawBuffer.toString("utf8");
      const parsed = parseInboundRelayMessage(rawText);

      if (!parsed.ok || !parsed.value) {
        consecutiveMalformed += 1;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(
            JSON.stringify({
              type: "error",
              description: parsed.error || "Invalid message (64107)",
            })
          );
        }
        if (consecutiveMalformed >= 10) {
          ws.close(1007, "Too many consecutive malformed messages.");
        }
        return;
      }

      consecutiveMalformed = 0;
      const msg = parsed.value;

      // Rebind to existing CallSid engine on setup reconnect so staged tickets survive socket drops
      if (msg.type === "setup") {
        const existing = sessionsByCallSid.get(msg.callSid);
        if (existing && msg.connectionType === "reconnect") {
          boundEngine = existing;
        } else {
          sessionsByCallSid.set(msg.callSid, boundEngine);
        }
      }

      // Immediately abort any in-flight token stream on interrupt or DTMF 0
      if (
        msg.type === "interrupt" ||
        (msg.type === "dtmf" && msg.digit === "0")
      ) {
        boundEngine.cancelActiveStream();
      }

      const streamSignal =
        msg.type === "prompt" && msg.last
          ? boundEngine.createStreamAbortSignal()
          : null;

      const { outboundFrames } = await boundEngine.processMessage(msg);

      for (const frame of outboundFrames) {
        if (streamSignal && frame.type === "text" && !frame.preemptible) {
          const okToContinue = await sleepWithAbort(tokenDelayMs, streamSignal);
          if (!okToContinue) {
            break;
          }
        }
        sendFrame(frame);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(requestedPort, host, () => resolve());
  });

  const addr = httpServer.address();
  const actualPort =
    typeof addr === "object" && addr ? addr.port : requestedPort;

  return {
    httpServer,
    wss,
    port: actualPort,
    wsUrl: `ws://${host}:${actualPort}${wsPath}`,
    getSessionSnapshot: (callSid: string) =>
      sessionsByCallSid.get(callSid)?.getSnapshot() ?? null,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => {
          httpServer.close(() => resolve());
        });
      }),
  };
}

const isMainModule =
  process.argv[1] &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isMainModule) {
  startRelayWsServer()
    .then((srv) => {
      console.log(
        `[lineward-ws] ConversationRelay WebSocket server listening at ${srv.wsUrl}`
      );
    })
    .catch((err) => {
      console.error("[lineward-ws] Startup error:", err);
      process.exit(1);
    });
}
