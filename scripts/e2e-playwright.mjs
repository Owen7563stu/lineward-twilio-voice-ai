import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const NEXT_PORT = Number(process.env.E2E_PORT || 3512);
const WS_PORT = Number(process.env.E2E_WS_PORT || 8789);
const BASE_URL = `http://127.0.0.1:${NEXT_PORT}`;
const CHROME_PATH =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ARTIFACT_DIR =
  process.env.QA_SCREENSHOT_DIR ||
  "/Users/owen/.hermes/cache/scratch/twilio-voice-ai-qa";

fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

async function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Endpoint ${url} did not become ready within ${timeoutMs}ms`);
}

async function main() {
  const wsServer = spawn("./node_modules/.bin/tsx", ["server/ws-server.ts"], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      RELAY_WS_PORT: String(WS_PORT),
      TWILIO_VALIDATE_SIGNATURE: "false",
    },
  });

  const nextServer = spawn(
    "./node_modules/.bin/next",
    ["start", "--port", String(NEXT_PORT)],
    {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        RELAY_WS_PORT: String(WS_PORT),
        NEXT_PUBLIC_RELAY_WS_URL: `ws://127.0.0.1:${WS_PORT}/ws/relay?client=simulator`,
      },
    }
  );

  const consoleErrors = [];
  const pageErrors = [];
  const httpErrors = [];

  let browser;
  try {
    await waitForHttp(`http://127.0.0.1:${WS_PORT}/healthz`);
    await waitForHttp(BASE_URL);

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
    });

    // 1. Desktop 1440x900 Verification
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await desktopCtx.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });
    page.on("response", (res) => {
      if (res.status() >= 400) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="guardrail-state-card"]');

    // Verify live WebSocket upgrade completed cleanly
    await page.waitForFunction(
      () => {
        const el = document.querySelector('[data-testid="transport-mode-pill"]');
        return el && el.textContent && el.textContent.includes("WS Live Socket");
      },
      { timeout: 6000 }
    );

    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (desktopOverflow) {
      throw new Error("Horizontal overflow detected on 1440x900 desktop viewport");
    }

    // Verify pre-hydrated STAGED read-back lock W-409 on initial load
    const initialGuardrail = await page.textContent(
      '[data-testid="guardrail-state-card"]'
    );
    if (!initialGuardrail || !initialGuardrail.includes("W-409")) {
      throw new Error("Expected initial pre-hydrated ticket W-409 on load");
    }

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "01-desktop-initial-staged.png"),
      fullPage: true,
    });

    // 2. Exercise Mid-Sentence Barge-In Override scenario
    await page.click('[data-testid="scenario-barge-in"]');
    await page.waitForFunction(() => {
      const card = document.querySelector('[data-testid="guardrail-state-card"]');
      const feed = document.querySelector('[data-testid="call-transcript-list"]');
      return (
        card?.textContent?.includes("W-410") &&
        feed?.textContent?.includes("TRUNCATED AT 540ms")
      );
    });

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "02-desktop-barge-in-override.png"),
      fullPage: true,
    });

    // 3. Exercise DTMF 1 Confirm + SCADA sendDigits
    await page.click('[data-testid="dtmf-key-1"]');
    await page.waitForFunction(() => {
      const card = document.querySelector('[data-testid="guardrail-state-card"]');
      return (
        card?.textContent?.includes("DISPATCH COMMITTED") &&
        card?.textContent?.includes("SHA-256 receipt")
      );
    });

    // Verify sendDigits frame appears in WS JSON Frames inspector
    const wireText = await page.textContent(
      '[data-testid="wire-frame-inspector"]'
    );
    if (!wireText || !wireText.includes("sendDigits")) {
      throw new Error("Expected sendDigits frame in WebSocket wire inspector");
    }

    // Check Tool Audit & TwiML XML tabs
    await page.click('[data-testid="tab-tool-audit"]');
    await page.waitForSelector('[data-testid="tool-audit-inspector"]');
    await page.click('[data-testid="tab-twiml-xml"]');
    const twimlText = await page.textContent(
      '[data-testid="twiml-xml-inspector"]'
    );
    if (
      !twimlText ||
      !twimlText.includes('reportInputDuringAgentSpeech="any"')
    ) {
      throw new Error("TwiML inspector missing reportInputDuringAgentSpeech");
    }
    await page.click('[data-testid="tab-wire-frames"]');

    // Verify Supervisor Handoff status pill after DTMF 0
    await page.click('[data-testid="dtmf-key-0"]');
    await page.waitForFunction(() => {
      const status = document.querySelector('[data-testid="call-status-pill"]');
      return status?.textContent?.includes("SUPERVISOR DIALED");
    });

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "03-desktop-dtmf0-supervisor-handoff.png"),
      fullPage: true,
    });

    // 5. Mobile 390x844 Verification
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const mobilePage = await mobileCtx.newPage();

    mobilePage.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(`mobile: ${msg.text()}`);
    });
    mobilePage.on("pageerror", (err) => {
      pageErrors.push(`mobile: ${err.message}`);
    });
    mobilePage.on("response", (res) => {
      if (res.status() >= 400) {
        httpErrors.push(`mobile: ${res.status()} ${res.url()}`);
      }
    });

    await mobilePage.goto(BASE_URL, { waitUntil: "networkidle" });
    await mobilePage.waitForSelector('[data-testid="dtmf-keypad"]');

    const mobileOverflow = await mobilePage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    if (mobileOverflow) {
      throw new Error("Horizontal overflow detected on 390x844 mobile viewport");
    }

    await mobilePage.screenshot({
      path: path.join(ARTIFACT_DIR, "04-mobile-390x844.png"),
      fullPage: true,
    });

    if (consoleErrors.length > 0 || pageErrors.length > 0 || httpErrors.length > 0) {
      throw new Error(
        JSON.stringify({ consoleErrors, pageErrors, httpErrors }, null, 2)
      );
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          desktopViewport: "1440x900 (0 overflow)",
          mobileViewport: "390x844 (0 overflow)",
          wsLiveSocketVerified: true,
          bargeInTruncatedVerified: true,
          dtmf1CommitAndSendDigitsVerified: true,
          dtmf0SupervisorEndHandoffVerified: true,
          consoleErrors: 0,
          pageErrors: 0,
          httpErrors: 0,
          screenshotsDir: ARTIFACT_DIR,
        },
        null,
        2
      )
    );
  } finally {
    if (browser) await browser.close();
    nextServer.kill("SIGTERM");
    wsServer.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("[e2e-playwright] FAILED:", err);
  process.exit(1);
});
