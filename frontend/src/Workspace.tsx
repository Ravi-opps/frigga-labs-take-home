import {
  useEffect,
  useRef,
  useState,
  lazy,
  Suspense,
  type PointerEvent,
} from "react";
import { useStore } from "zustand";
import {
  ArrowLeft,
  PanelLeft,
  Play,
  Square,
  Save,
  X,
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  File,
  FileJson,
  RefreshCw,
  TerminalSquare,
  Trash2,
  Copy,
  ClipboardPaste,
  Minus,
  Plus,
  LoaderCircle,
  AlertTriangle,
  Check,
  CodeXml,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { createSession } from "./session";
import type { Project } from "./api";
import "@xterm/xterm/css/xterm.css";
const Editor = lazy(() => import("./Editor"));
type Session = ReturnType<typeof createSession>;
function Icon({ path }: { path: string }) {
  if (path.endsWith(".js")) return <span className="js">JS</span>;
  if (path.endsWith(".json")) return <FileJson className="text-emerald-400" />;
  return <File />;
}
function Tree({
  session,
  path = "",
  level = 0,
  mobile,
}: {
  session: Session;
  path?: string;
  level?: number;
  mobile: () => void;
}) {
  const { folders, active } = useStore(session.state);
  const items = folders.get(path);
  if (!items) return null;
  return (
    <>
      {items.length ? (
        [...items]
          .sort(
            (a, b) =>
              a.type.localeCompare(b.type) || a.name.localeCompare(b.name),
          )
          .map((e) => {
            const dir = e.type === "dir",
              expanded = folders.has(e.path);
            return (
              <div key={e.path}>
                <button
                  style={{ paddingLeft: 12 + level * 14 }}
                  title={e.path}
                  className={"entry " + (active === e.path ? "current" : "")}
                  onClick={() => {
                    if (dir) session.toggle(e.path);
                    else {
                      void session.open(e.path);
                      mobile();
                    }
                  }}
                >
                  {dir ? (
                    expanded ? (
                      <>
                        <ChevronDown />
                        <FolderOpen />
                      </>
                    ) : (
                      <>
                        <ChevronRight />
                        <Folder />
                      </>
                    )
                  ) : (
                    <>
                      <span className="w-3" />
                      <Icon path={e.path} />
                    </>
                  )}
                  <span className="truncate">{e.name}</span>
                </button>
                {dir && expanded && (
                  <Tree
                    session={session}
                    path={e.path}
                    level={level + 1}
                    mobile={mobile}
                  />
                )}
              </div>
            );
          })
      ) : (
        <p className="px-6 py-2 text-xs text-muted">Empty folder</p>
      )}
    </>
  );
}
export default function Workspace({ project }: { project: Project }) {
  const [session] = useState(() => createSession(project.roomId));
  const { docs, active, status, shell, running, saving, error } = useStore(
    session.state,
  );
  const doc = docs.find((d) => d.path === active);
  const [showFiles, files] = useState(innerWidth > 700),
    [width, setWidth] = useState(225),
    [height, setHeight] = useState(Math.min(innerHeight * 0.34, 310)),
    [max, maximize] = useState(false),
    [cursor, position] = useState("Ln 1, Col 1");
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => session.mount(host.current!), [session]);
  useEffect(() => {
    const compact = matchMedia("(max-width: 700px)");
    const update = () => files(!compact.matches);
    compact.addEventListener("change", update);
    return () => compact.removeEventListener("change", update);
  }, []);
  const online = status === "Connected";
  const dirty = docs.some((d) => d.conflict || d.text !== d.base);
  function drag(e: PointerEvent<HTMLDivElement>, axis: "x" | "y") {
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = e.clientY,
      old = height;
    e.currentTarget.onpointermove = (ev) => {
      if (axis === "x")
        setWidth(Math.max(145, Math.min(innerWidth * 0.5, ev.clientX)));
      else
        setHeight(
          Math.max(95, Math.min(innerHeight * 0.7, old + start - ev.clientY)),
        );
    };
    const el = e.currentTarget;
    el.onlostpointercapture = () => {
      el.onpointermove = null;
    };
  }
  function reveal() {
    if (!height) setHeight(235);
  }
  return (
    <main className="ide">
      <header className="toolbar">
        <Button
          variant="ghost"
          size="icon"
          title="Back to projects"
          aria-label="Back to projects"
          onClick={session.back}
        >
          <ArrowLeft />
        </Button>
        <img width={23} src="/mark.svg" alt="tkhm" />
        <strong className="truncate">{project.projectName}</strong>
        <span
          className={"connection " + (online ? "online" : "")}
          title={status}
        >
          <i />
          <span>{status}</span>
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {status === "Offline" && (
            <Button size="sm" variant="outline" onClick={session.retry}>
              Reconnect
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            title="Save all (Ctrl+S)"
            aria-label="Save all"
            disabled={!online || saving || !dirty}
            onClick={session.save}
          >
            {saving ? (
              <LoaderCircle className="animate-spin" />
            ) : dirty ? (
              <Save />
            ) : (
              <Check />
            )}
            <span className="optional">
              {saving ? "Saving" : dirty ? "Save" : "Saved"}
            </span>
          </Button>
          <Button
            size="sm"
            disabled={!online || running || saving}
            onClick={() => {
              reveal();
              void session.run();
            }}
          >
            <Play fill="currentColor" />
            Run
          </Button>
          <Button
            size="sm"
            variant={running ? "danger" : "outline"}
            title="Interrupt (Ctrl+C)"
            aria-label="Stop"
            disabled={!shell}
            onClick={session.stop}
          >
            <Square fill="currentColor" />
            <span className="optional">Stop</span>
          </Button>
        </div>
      </header>
      {error && (
        <div role="alert" className="notice">
          <AlertTriangle />
          {error}
          <Button
            className="ml-auto"
            variant="ghost"
            size="icon"
            aria-label="Dismiss"
            onClick={session.dismiss}
          >
            <X />
          </Button>
        </div>
      )}
      <div className="work-area">
        {showFiles && (
          <>
            <button
              className="scrim"
              aria-label="Close files"
              onClick={() => files(false)}
            />
            <aside className="tree" style={{ width }}>
              <div className="bar">
                Files
                <Button
                  className="ml-auto"
                  size="icon"
                  variant="ghost"
                  title="Refresh files"
                  aria-label="Refresh files"
                  disabled={!online}
                  onClick={session.refresh}
                >
                  <RefreshCw />
                </Button>
                <Button
                  title="Hide files"
                  aria-label="Hide files"
                  size="icon"
                  variant="ghost"
                  onClick={() => files(false)}
                >
                  <PanelLeft />
                </Button>
              </div>
              <div className="overflow-auto flex-1 py-2">
                <Tree
                  session={session}
                  mobile={() => {
                    if (innerWidth <= 700) files(false);
                  }}
                />
              </div>
              <div
                className="handle vertical"
                onPointerDown={(e) => drag(e, "x")}
              />
            </aside>
          </>
        )}
        <section className="stage">
          <div className="tabs">
            {!showFiles && (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Show files"
                title="Show files"
                onClick={() => files(true)}
              >
                <PanelLeft />
              </Button>
            )}
            {docs.map((d) => (
              <div
                key={d.path}
                className={"tab " + (d.path === active ? "chosen" : "")}
              >
                <button
                  title={d.path}
                  onClick={() => {
                    maximize(false);
                    void session.open(d.path);
                  }}
                >
                  <Icon path={d.path} />
                  {d.path.split("/").at(-1)}
                  {d.conflict ? " !" : d.base !== d.text ? " •" : ""}
                </button>
                <button
                  aria-label={"Close " + d.path}
                  onClick={() => session.close(d.path)}
                >
                  <X />
                </button>
              </div>
            ))}
          </div>
          {doc?.conflict && (
            <div className="notice flex-wrap">
              File changed or missing.{" "}
              <Button
                variant="outline"
                size="sm"
                onClick={() => session.resolve(active, false)}
              >
                Reload
              </Button>
              <Button size="sm" onClick={() => session.resolve(active, true)}>
                Keep mine
              </Button>
            </div>
          )}
          <div className="editing" style={max ? { flex: 0 } : undefined}>
            {doc ? (
              <Suspense
                fallback={
                  <div className="waiting">
                    <LoaderCircle className="animate-spin" />
                  </div>
                }
              >
                <Editor doc={doc} edit={session.edit} position={position} />
              </Suspense>
            ) : (
              <div className="waiting">
                {online ? (
                  <>
                    <CodeXml />
                    Select a file to edit
                  </>
                ) : status === "Offline" ? (
                  "Workspace disconnected"
                ) : (
                  <>
                    <LoaderCircle className="animate-spin" />
                    Opening workspace…
                  </>
                )}
              </div>
            )}
          </div>
          <div
            className="terminal"
            style={{
              height: max
                ? "auto"
                : height
                  ? Math.min(height, innerHeight * 0.65)
                  : 37,
              flex: max ? 1 : undefined,
            }}
          >
            {!max && (
              <div
                className="handle horizontal"
                onPointerDown={(e) => drag(e, "y")}
              />
            )}
            <div className="bar">
              <TerminalSquare />
              Terminal
              <span className="shell-label">
                {shell ? "sh" : online ? "Exited" : ""}
              </span>
              <div className="flex ml-auto">
                {!shell && online && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="New terminal"
                    title="New terminal"
                    onClick={() => {
                      reveal();
                      void session.restart();
                    }}
                  >
                    <Plus />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  title="Copy selection"
                  aria-label="Copy selection"
                  onClick={session.copy}
                >
                  <Copy />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Paste"
                  aria-label="Paste"
                  disabled={!shell}
                  onClick={session.paste}
                >
                  <ClipboardPaste />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Clear terminal"
                  aria-label="Clear terminal"
                  onClick={() => {
                    session.term.clear();
                    session.term.focus();
                  }}
                >
                  <Trash2 />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Toggle terminal height"
                  aria-label="Toggle terminal height"
                  onClick={() => {
                    reveal();
                    maximize(!max);
                  }}
                >
                  {max ? <Minimize2 /> : <Maximize2 />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  title="Toggle terminal"
                  aria-label="Toggle terminal"
                  onClick={() => {
                    maximize(false);
                    setHeight(height ? 0 : 235);
                  }}
                >
                  {height ? <Minus /> : <ChevronDown />}
                </Button>
              </div>
            </div>
            <div
              className="terminal-host"
              ref={host}
              style={{ visibility: height ? "visible" : "hidden" }}
            />
          </div>
        </section>
      </div>
      <footer>
        <span className="truncate">{active || project.projectName}</span>
        <span className="ml-auto whitespace-nowrap">{doc ? cursor : ""}</span>
        <span>UTF-8</span>
        <span>Node.js</span>
      </footer>
    </main>
  );
}
