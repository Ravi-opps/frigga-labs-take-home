import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { preview } from "vite";

test(
  "sign up, restore, create, edit, run, reopen and sign out",
  { timeout: 240000 },
  async (t) => {
    // Keep Vite preview from changing the environment of the in-process test API.
    process.env.NODE_ENV ??= "test";
    const live = process.env.TEST_WORKSPACE === "1";
    const browser = await chromium.launch({
      channel: process.env.BROWSER_CHANNEL || undefined,
    });
    const cleanup = [];
    t.after(async () => {
      const failures = [];
      for (const fn of cleanup.reverse())
        try {
          await fn();
        } catch (e) {
          failures.push(e);
        }
      if (failures.length)
        throw new AggregateError(failures, "Fixture cleanup failed");
    });
    cleanup.push(() => browser.close());
    let release;
    let prefix, container, db;
    const username = "test" + randomUUID().replaceAll("-", "").slice(0, 13);
    const projectName = "demo-" + randomUUID().slice(0, 8);
    if (live) {
      const backend = createRequire(
        new URL("../../backend/package.json", import.meta.url),
      );
      const { MongoClient } = backend("mongodb");
      const { createApp, localUri } = backend("./server");
      const client = await MongoClient.connect(localUri);
      db = client.db("tkhm_test_" + randomUUID());
      cleanup.push(async () => {
        try {
          await db.dropDatabase();
        } finally {
          await client.close();
        }
      });
      container = backend("./storage")();
      prefix = "code/" + username + "_" + projectName + "/";
      const list = () => Array.fromAsync(container.listBlobsFlat({ prefix }));
      assert.equal((await list()).length, 0);
      cleanup.push(async () => {
        for (const b of await list())
          await container
            .getBlobClient(b.name)
            .deleteIfExists({ conditions: { ifMatch: b.properties.etag } });
        assert.equal((await list()).length, 0);
      });
      const app = await createApp(db);
      const server = createServer(app);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      process.env.TKHM_API_URL = "http://127.0.0.1:" + server.address().port;
      const io = app.locals.attach(server, [process.env.TKHM_API_URL]);
      cleanup.push(async () => {
        await io.close();
        await io.drain();
      });
      release = async () => {
        for (
          let i = 0;
          i < 100 && (await db.collection("workspaceSlots").countDocuments());
          i++
        )
          await new Promise((r) => setTimeout(r, 200));
        assert.equal(await db.collection("workspaceSlots").countDocuments(), 0);
      };
    }
    const vite = await preview();
    cleanup.push(() => vite.close());
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    cleanup.push(() => page.close());
    const errors = [];
    page.on("pageerror", (err) =>
      errors.push(err.name + ": " + err.message.slice(0, 130)),
    );
    page.setDefaultTimeout(35000);
    const button = (name) =>
      page.getByRole("button", { name, exact: true }).first();
    const shots = async (name) => {
      if (process.env.TEST_SHOTS === "1") {
        await mkdir(".local", { recursive: true });
        await page.screenshot({ path: ".local/" + name + ".png" });
      }
    };
    const mobile = async (name) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(400);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await shots(name);
      await page.setViewportSize({ width: 1280, height: 800 });
    };
    try {
      await page.goto("http://127.0.0.1:4173/login");
      await button("Sign up").waitFor();
      await page.evaluate(() => document.fonts.ready);
      await shots("login");
      await mobile("small-login");
      await button("Sign up").click();
      await button("Create account").waitFor();
      if (!live) return;
      await page.locator("input[name=username]").fill(username);
      await page.locator("input[name=email]").fill(username + "@example.com");
      await page.locator("input[name=password]").fill(randomUUID());
      await button("Create account").click();
      await page.waitForURL("**/projects");
      await page.reload();
      await page.getByText("Create your first project").waitFor();
      await shots("dashboard");
      await button("New project").click();
      await page.locator("input[name=projectName]").fill(projectName);
      await button("Create project").click();
      await page.getByText("Connected", { exact: true }).waitFor();
      const editor = page.locator(".monaco-editor .view-lines").first();
      await editor.getByText(/Hello/).first().waitFor();
      await editor.click({ position: { x: 40, y: 12 } });
      await page.keyboard.press("Control+a");
      await page.keyboard.insertText('console.log("Browser test", 6 * 7);');
      await page.keyboard.press("Control+s");
      await page.waitForFunction(() =>
        document.querySelector(".toolbar")?.textContent.includes("Saved"),
      );
      await button("Run").click();
      const terminal = page.locator(".xterm-rows");
      await terminal
        .getByText(/Browser test/)
        .first()
        .waitFor();
      assert.match(await terminal.innerText(), /42/);
      await shots("workspace");
      await page.getByTitle("package.json", { exact: true }).first().click();
      await button("Close package.json").waitFor();
      await button("Close package.json").click();
      await mobile("small-workspace");
      await button("Back to projects").click();
      await page.waitForURL("**/projects");
      await release();
      const bytes = await container
        .getBlobClient(prefix + "src/index.js")
        .downloadToBuffer();
      assert.match(bytes.toString(), /Browser test/);
      await shots("projects");
      await button("List view").click();
      await page.getByPlaceholder("Search projects").fill("demo");
      await page.getByText(projectName, { exact: true }).click();
      await page.getByText("Connected", { exact: true }).waitFor();
      await editor
        .getByText(/Browser\s+test/)
        .first()
        .waitFor();
      await button("Back to projects").click();
      await button("Profile").click();
      await button("Sign out").click();
      await page.waitForURL("**/login");
      await release();
      assert.deepEqual(errors, []);
    } catch (err) {
      console.error(
        "Browser state",
        new URL(page.url()).pathname.split("/")[1],
        errors,
        await page.locator(".connection,[role=alert]").allTextContents(),
      );
      if (!(await page.locator("input[type=password]").count()))
        await shots("failure");
      throw err;
    }
  },
);
