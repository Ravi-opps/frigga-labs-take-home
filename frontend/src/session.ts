import { io } from "socket.io-client";
import { createStore } from "zustand/vanilla";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { message, set, go } from "./api";

export type Entry = { type: "dir" | "file"; name: string; path: string };
export type Doc = {
  path: string;
  text: string;
  base: string;
  conflict?: boolean;
};
type State = {
  status: "Connecting" | "Loading" | "Connected" | "Offline";
  shell: boolean;
  running: boolean;
  error: string;
  docs: Doc[];
  active: string;
  folders: Map<string, Entry[]>;
  saving: boolean;
};
const dirty = (d: Doc) => d.text !== d.base || d.conflict;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createSession(roomId: string) {
  const state = createStore<State>(() => ({
    status: "Connecting",
    shell: false,
    running: false,
    error: "",
    docs: [],
    active: "",
    folders: new Map(),
    saving: false,
  }));
  const put = state.setState,
    read = state.getState;
  const socket = io({
    autoConnect: false,
    transports: ["websocket"],
    query: { roomId },
    reconnection: false,
    timeout: 15000,
  });
  const term = new Terminal({
    fontFamily: '"JetBrains Mono Variable", monospace',
    fontSize: 13,
    lineHeight: 1.25,
    cursorBlink: true,
    scrollback: 4000,
    theme: {
      background: "#0c0c10",
      foreground: "#dedee5",
      cursor: "#bb9aff",
      selectionBackground: "#65499888",
      green: "#75dbab",
      blue: "#8eaaff",
      magenta: "#bb9aff",
    },
  });
  const fit = new FitAddon();
  let disposed = false,
    version = 0,
    expired = false;
  let autosave: number | undefined,
    loading: number | undefined,
    resize: number | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const find = (path: string) => read().docs.find((d) => d.path === path);
  const patch = (path: string, values: Partial<Doc>) =>
    put((s) => ({
      docs: s.docs.map((d) => (d.path === path ? { ...d, ...values } : d)),
    }));
  const warn = (e: unknown) => {
    if (!disposed) put({ error: message(e) });
  };
  function schedule(task: () => Promise<void>) {
    const id = version;
    queue = queue
      .then(() => {
        if (!disposed && id === version) return task();
      })
      .catch(warn);
    return queue;
  }
  async function request<T>(event: string, data: unknown = {}): Promise<T> {
    if (!socket.connected) throw Error("Reconnect to continue.");
    const id = version;
    const response = await socket.timeout(20000).emitWithAck(event, data);
    if (id !== version || disposed) throw Error("Connection changed.");
    if (response?.error)
      throw Error(
        "Could not complete " +
          event +
          ". Check the path and workspace limits.",
      );
    return response;
  }
  const content = (path: string) => request<string>("fetchContent", { path });
  async function folder(path: string) {
    const entries = await request<Entry[]>("fetchDir", path);
    put({ folders: new Map(read().folders).set(path, entries) });
  }
  function toggle(path: string) {
    const folders = new Map(read().folders);
    if (folders.has(path)) {
      folders.delete(path);
      put({ folders });
    } else void folder(path).catch(warn);
  }
  async function open(path: string) {
    if (!find(path)) {
      const text = await content(path);
      if (!find(path))
        put((s) => ({ docs: [...s.docs, { path, text, base: text }] }));
    }
    put({ active: path });
  }
  function close(path: string, force = false) {
    const doc = find(path);
    if (
      doc &&
      dirty(doc) &&
      !force &&
      !confirm("Discard unsaved changes in " + path + "?")
    )
      return;
    const docs = read().docs.filter((d) => d.path !== path);
    put({
      docs,
      active: read().active === path ? docs.at(-1)?.path || "" : read().active,
    });
  }
  async function reconcile() {
    for (const path of [...read().folders.keys()]) {
      try {
        await folder(path);
      } catch {
        if (path === "") throw Error("Unable to refresh files.");
        const folders = new Map(read().folders);
        folders.delete(path);
        put({ folders });
      }
    }
    for (const { path } of read().docs) {
      let text;
      try {
        text = await content(path);
      } catch {
        patch(path, { conflict: true });
        continue;
      }
      const d = find(path);
      if (!d) continue;
      if (d.text === text || !dirty(d))
        patch(path, { text, base: text, conflict: false });
      else if (text !== d.base) patch(path, { conflict: true });
    }
  }
  async function persist(path: string, overwrite = false) {
    const d = find(path);
    if (!d || !dirty(d)) return;
    if (!overwrite) {
      if (d.conflict) throw Error("Resolve the file conflict before saving.");
      const remote = await content(path).catch(() => undefined);
      if (remote !== d.base && remote !== d.text) {
        patch(path, { conflict: true });
        throw Error("File changed or disappeared on the server.");
      }
    }
    if (!find(path)) return;
    if (new TextEncoder().encode(d.text).length > 65536)
      throw Error("File exceeds the 64 KiB workspace limit.");
    await request("updateContent", { path, content: d.text });
    patch(path, { base: d.text, conflict: false });
  }
  async function saveAll() {
    put({ saving: true });
    try {
      for (const d of read().docs) if (dirty(d)) await persist(d.path);
    } finally {
      put({ saving: false });
    }
  }
  function save() {
    window.clearTimeout(autosave);
    return schedule(saveAll);
  }
  function edit(path: string, text: string) {
    patch(path, { text });
    window.clearTimeout(autosave);
    autosave = window.setTimeout(() => {
      if (read().status === "Connected") void save();
    }, 900);
  }
  function resolve(path: string, overwrite: boolean) {
    if (
      !confirm(
        overwrite
          ? "Overwrite the workspace file with this buffer?"
          : "Discard local edits and reload the workspace file?",
      )
    )
      return;
    put({ error: "" });
    return schedule(async () => {
      if (overwrite) await persist(path, true);
      else {
        const text = await content(path);
        patch(path, { text, base: text, conflict: false });
      }
    });
  }
  function fitTerm() {
    if (disposed || !term.element?.offsetWidth) return;
    fit.fit();
    if (read().shell)
      void request("resizeTerminal", {
        cols: Math.max(2, Math.min(500, term.cols)),
        rows: Math.max(2, Math.min(500, term.rows)),
      }).catch(warn);
  }
  async function start() {
    if (read().shell) return;
    await request("requestTerminal");
    put({ shell: true });
    fitTerm();
  }
  async function input(data: string) {
    if (!read().shell) return;
    // Keep each Unicode paste comfortably below the PTY byte limit.
    const chars = Array.from(data);
    for (let i = 0; i < chars.length; i += 2000)
      await request("terminalData", {
        data: chars.slice(i, i + 2000).join(""),
      });
  }
  function run() {
    return schedule(async () => {
      await saveAll();
      if (read().docs.some(dirty)) throw Error("Wait for all changes to save.");
      await start();
      term.focus();
      put({ running: true });
      try {
        await input(
          "\x15cd /workspace && npm start; printf '\\033]777;tkhm-done\\007'\r",
        );
      } catch (e) {
        put({ running: false });
        throw e;
      }
    });
  }
  function stop() {
    void input("\x03").catch(warn);
    put({ running: false });
    term.focus();
  }
  async function back() {
    if (read().status === "Connected") {
      await save();
      if (
        read().docs.some(dirty) &&
        !confirm("Discard unsaved editor changes and leave?")
      )
        return;
      try {
        await request("syncWorkspace");
      } catch {
        if (
          !confirm(
            "Sync failed. Leave without confirming the terminal changes?",
          )
        )
          return;
      }
    } else if (
      read().docs.some(dirty) &&
      !confirm("Discard unsaved changes and leave?")
    )
      return;
    go("/projects");
  }
  function connect() {
    if (disposed) return;
    version++;
    put({ status: "Connecting", error: "", shell: false, running: false });
    socket.connect();
    clearTimeout(loading);
    loading = window.setTimeout(() => {
      if (read().status !== "Connected") {
        put({ error: "Workspace startup timed out." });
        socket.disconnect();
        put({ status: "Offline" });
      }
    }, 90000);
  }
  async function checkSession() {
    const id = version;
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (id !== version || disposed) return;
      if (res.status === 401) {
        expired = true;
        if (read().docs.some(dirty)) {
          put({
            error:
              "Session expired. Copy unsaved edits before signing in again.",
          });
          return;
        }
        set({ user: undefined, projects: [] });
        go("/login", true);
      }
    } catch {
      /* Keep local buffers available during network failures. */
    }
  }
  function mount(host: HTMLElement) {
    term.loadAddon(fit);
    term.open(host);
    term.parser.registerOscHandler(777, (value) => {
      if (value === "tkhm-done") put({ running: false });
      return true;
    });
    term.attachCustomKeyEventHandler((e) => {
      if (
        e.type === "keydown" &&
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === "c" &&
        term.hasSelection()
      ) {
        e.preventDefault();
        void navigator.clipboard.writeText(term.getSelection()).catch(warn);
        return false;
      }
      return true;
    });
    term.onData((data) => {
      if (data.includes("\x03")) put({ running: false });
      void input(data).catch(warn);
    });
    const observer = new ResizeObserver(() => {
      clearTimeout(resize);
      resize = window.setTimeout(fitTerm, 100);
    });
    observer.observe(host);
    void document.fonts.ready.then(fitTerm);
    socket.on("connect", () => put({ status: "Loading" }));
    socket.on("loaded", ({ rootContent }: { rootContent: Entry[] }) => {
      clearTimeout(loading);
      put({ folders: new Map(read().folders).set("", rootContent) });
      void schedule(async () => {
        try {
          if (read().docs.length) await reconcile();
          else {
            if (rootContent.some((e) => e.path === "src" && e.type === "dir")) {
              await folder("src");
              if (
                read()
                  .folders.get("src")
                  ?.some((e) => e.path === "src/index.js")
              )
                await open("src/index.js");
            }
          }
        } catch (err) {
          warn(err);
        }
        if (!socket.connected) return;
        put({ status: "Connected" });
        await start();
      });
    });
    socket.on("terminal", ({ data }: { data: ArrayBuffer }) =>
      term.write(new Uint8Array(data)),
    );
    socket.on("terminalExit", () => {
      put({ shell: false, running: false });
      term.writeln("\r\nShell exited.");
    });
    socket.on("synced", () => void schedule(reconcile));
    socket.on("workspaceError", (error: string) => put({ error }));
    socket.on("connect_error", () => {
      clearTimeout(loading);
      put({
        status: "Offline",
        error: "Connection refused. Check your session and workspace access.",
      });
      void checkSession();
    });
    socket.on("disconnect", (reason) => {
      if (disposed) return;
      version++;
      clearTimeout(loading);
      clearTimeout(autosave);
      put({ status: "Offline", shell: false, running: false });
      void checkSession();
      if (reason === "transport close" || reason === "ping timeout") {
        const id = version;
        void delay(3500).then(() => {
          if (id === version && !disposed && !expired) connect();
        });
      }
    });
    const key = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        void save();
      }
    };
    const leave = (ev: BeforeUnloadEvent) => {
      if (read().docs.some(dirty)) {
        ev.preventDefault();
        ev.returnValue = true;
      }
    };
    const pop = () => {
      if (
        read().docs.some(dirty) &&
        !confirm("Leave and discard unsaved edits?")
      )
        go("/workspace/" + roomId);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("beforeunload", leave);
    window.addEventListener("popstate", pop);
    let activity = 0;
    const renew = () => {
      if (Date.now() - activity > 60000 && read().status === "Connected") {
        activity = Date.now();
        socket.emit("keepAlive");
      }
    };
    host.parentElement?.closest("main")?.addEventListener("pointerdown", renew);
    connect();
    return () => {
      disposed = true;
      version++;
      observer.disconnect();
      socket.disconnect();
      term.dispose();
      clearTimeout(resize);
      clearTimeout(autosave);
      clearTimeout(loading);
      window.removeEventListener("keydown", key);
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("popstate", pop);
    };
  }
  return {
    state,
    mount,
    term,
    save,
    edit,
    run,
    stop,
    back,
    connect,
    toggle,
    close,
    resolve,
    open: (path: string) => schedule(() => open(path)),
    refresh: () => schedule(reconcile),
    restart: () => schedule(start),
    dismiss: () => put({ error: "" }),
    copy: () =>
      term.hasSelection()
        ? navigator.clipboard.writeText(term.getSelection()).catch(warn)
        : put({ error: "Select terminal text to copy." }),
    paste: () =>
      navigator.clipboard
        .readText()
        .then((data) => {
          term.paste(data);
          term.focus();
        })
        .catch(warn),
    retry: () => {
      if (expired) {
        if (confirm("Discard any remaining local edits and sign in?"))
          location.assign("/login");
      } else connect();
    },
  };
}
