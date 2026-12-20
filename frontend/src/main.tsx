import { lazy, Suspense, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Eye,
  EyeOff,
  FolderCode,
  LayoutGrid,
  List,
  LogOut,
  Plus,
  Search,
  ChevronRight,
  LoaderCircle,
  UserRound,
  Check,
  PanelLeft,
  Files,
  RefreshCw,
} from "lucide-react";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/jetbrains-mono/index.css";
import "./style.css";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/dialog";
import {
  useApp,
  set,
  api,
  go,
  refresh,
  restore,
  logout,
  message,
  type User,
  type Project,
} from "./api";
const Workspace = lazy(() => import("./Workspace"));
function Brand() {
  return (
    <div className="brand">
      <img src="/mark.svg" width="29" alt="" />
      tkhm
    </div>
  );
}
function NodeMark() {
  return (
    <svg
      className="node"
      width="26"
      height="28"
      viewBox="0 0 30 32"
      aria-hidden
    >
      <path
        d="M15 2 28 9.5v13L15 30 2 22.5v-13Z"
        fill="#63ce8a12"
        stroke="#78d99b"
        strokeWidth="1.8"
      />
      <text
        x="15"
        y="20"
        fill="#85e2a6"
        fontSize="11"
        fontWeight="650"
        textAnchor="middle"
      >
        JS
      </text>
    </svg>
  );
}
function Auth({ signup }: { signup: boolean }) {
  const [busy, work] = useState(false),
    [error, fail] = useState(""),
    [visible, show] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<
      string,
      string
    >;
    if (!data.password.trim() || Array.from(data.password).length < 15)
      return fail("Use at least 15 characters for your password.");
    work(true);
    fail("");
    try {
      if (signup) await api("auth/register", data);
      const user = await api<User>("auth/login", {
        email: data.email,
        password: data.password,
      });
      set({ user, loading: true });
      go("/projects", true);
      try {
        await refresh();
      } catch (err) {
        set({ error: message(err) });
      } finally {
        set({ loading: false });
      }
    } catch (err) {
      fail(message(err));
      work(false);
    }
  }
  return (
    <main className="auth">
      <div className="auth-panel">
        <Brand />
        <h1>{signup ? "Create your account" : "Welcome back"}</h1>
        <p className="text-muted">
          {signup
            ? "Start building with Node.js."
            : "Sign in to your workspace."}
        </p>
        <form onSubmit={submit}>
          {signup && (
            <label>
              Username
              <input
                name="username"
                required
                pattern="[a-zA-Z][a-zA-Z0-9\-]{0,22}"
                title="Start with a letter. Use up to 23 letters, digits or hyphens."
                autoComplete="username"
                placeholder="your-name"
              />
              <small>
                Start with a letter. Up to 23 letters, digits or hyphens.
              </small>
            </label>
          )}
          <label>
            Email
            <input
              required
              type="email"
              name="email"
              autoComplete="email"
              maxLength={254}
              placeholder="you@example.com"
            />
          </label>
          <label>
            Password
            <div className="relative">
              <input
                type={visible ? "text" : "password"}
                className="pr-11"
                required
                name="password"
                minLength={15}
                maxLength={256}
                autoComplete={signup ? "new-password" : "current-password"}
                placeholder={
                  signup ? "At least 15 characters" : "Enter your password"
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1"
                aria-label={visible ? "Hide password" : "Show password"}
                onClick={() => show(!visible)}
              >
                {visible ? <EyeOff /> : <Eye />}
              </Button>
            </div>
            {signup && <small>Use 15 to 256 characters.</small>}
          </label>
          {error && <p role="alert">{error}</p>}
          <Button size="lg" disabled={busy}>
            {busy ? (
              <LoaderCircle className="animate-spin" />
            ) : signup ? (
              "Create account"
            ) : (
              "Sign in"
            )}
            <ArrowRight />
          </Button>
        </form>
        <p className="mt-6 text-center text-muted">
          {signup ? "Already have an account?" : "New to tkhm?"}{" "}
          <button
            className="link"
            onClick={() => go(signup ? "/login" : "/signup")}
          >
            {signup ? "Sign in" : "Sign up"}
          </button>
        </p>
      </div>
    </main>
  );
}
function Dashboard({ user }: { user: User }) {
  const projects = useApp((s) => s.projects);
  const [search, query] = useState(""),
    [list, layout] = useState(localStorage.layout === "list"),
    [modal, open] = useState(""),
    [busy, work] = useState(false),
    [error, fail] = useState(""),
    [menu, toggle] = useState(false);
  const name = user.username || user.email.split("@")[0];
  const filtered = projects.filter((p) =>
    p.projectName.toLowerCase().includes(search.toLowerCase().trim()),
  );
  function dialog(value: string) {
    if (!busy) {
      fail("");
      open(value);
      toggle(false);
    }
  }
  async function perform(fn: () => Promise<unknown>) {
    work(true);
    fail("");
    try {
      await fn();
    } catch (err) {
      fail(message(err));
    } finally {
      work(false);
    }
  }
  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const projectName = String(
      new FormData(e.currentTarget).get("projectName"),
    );
    void perform(async () => {
      const created = await api<Project>("projects", {
        projectName,
        techStack: "nodejs",
      });
      const item = (await refresh()).find((p) => p.prefix === created.prefix);
      if (!item) throw Error("Project created. Refresh the list to open it.");
      go("/workspace/" + item.roomId);
    });
  }
  const newProject = (
    <Button onClick={() => dialog("create")}>
      <Plus />
      New project
    </Button>
  );
  return (
    <div className="dashboard">
      {menu && (
        <button
          aria-label="Close sidebar"
          className="fixed inset-0 bg-black/60 z-10"
          onClick={() => toggle(false)}
        />
      )}
      <aside className={menu ? "expanded" : ""}>
        <Brand />
        {newProject}
        <nav>
          <button
            className="selected"
            onClick={() => {
              query("");
              toggle(false);
            }}
          >
            <Files />
            Projects<span>{projects.length}</span>
          </button>
          <button onClick={() => dialog("profile")}>
            <UserRound />
            Profile
          </button>
        </nav>
        <button className="identity" onClick={() => dialog("profile")}>
          <span className="avatar">{name[0].toUpperCase()}</span>
          <span className="truncate">
            <strong>{name}</strong>
            <small className="truncate block">{user.email}</small>
          </span>
          <ChevronRight className="ml-auto" />
        </button>
      </aside>
      <main className="projects">
        <div className="mobile-nav">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open sidebar"
            onClick={() => toggle(true)}
          >
            <PanelLeft />
          </Button>
          <Brand />
          {newProject}
        </div>
        <section>
          <header className="flex items-center gap-3">
            <h1>Projects</h1>
            <span className="count">{projects.length}</span>
            <Button
              className="ml-auto"
              size="icon"
              variant="ghost"
              aria-label="Refresh projects"
              disabled={busy}
              onClick={() => perform(refresh)}
            >
              <RefreshCw className={busy ? "animate-spin" : ""} />
            </Button>
          </header>
          <div className="filter">
            <Search />
            <input
              aria-label="Search projects"
              placeholder="Search projects"
              type="search"
              value={search}
              onChange={(e) => query(e.target.value)}
            />
            <div>
              {[LayoutGrid, List].map((Icon, i) => (
                <Button
                  key={i}
                  variant="ghost"
                  size="icon"
                  aria-label={i ? "List view" : "Grid view"}
                  aria-pressed={list === !!i}
                  onClick={() => {
                    layout(!!i);
                    localStorage.layout = i ? "list" : "grid";
                  }}
                >
                  <Icon />
                </Button>
              ))}
            </div>
          </div>
          {!modal && error && <p role="alert">{error}</p>}
          {filtered.length ? (
            <div className={list ? "rows" : "cards"}>
              {filtered.map((p) => (
                <button
                  className="project"
                  key={p.roomId}
                  onClick={() => go("/workspace/" + p.roomId)}
                >
                  <NodeMark />
                  <strong className="truncate">{p.projectName}</strong>
                  <small>Node.js</small>
                  <time dateTime={p.createdAt}>
                    {new Date(p.createdAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </time>
                  <ChevronRight />
                </button>
              ))}
            </div>
          ) : (
            <div className="empty">
              <span>
                <FolderCode />
              </span>
              <h2>
                {projects.length
                  ? "No matching projects"
                  : "Create your first project"}
              </h2>
              <p>
                {projects.length
                  ? "Try a different search."
                  : "Start with a Node.js starter, editor and terminal."}
              </p>
              {projects.length ? (
                <Button variant="outline" onClick={() => query("")}>
                  Clear search
                </Button>
              ) : (
                newProject
              )}
            </div>
          )}
        </section>
      </main>
      <Modal
        open={modal === "create"}
        onChange={() => dialog("")}
        title="New project"
        description="Create a Node.js workspace."
      >
        <form onSubmit={create}>
          <label>
            Project name
            <input
              required
              name="projectName"
              placeholder="my-project"
              maxLength={64}
              pattern="[a-zA-Z0-9][a-zA-Z0-9_\-]{0,63}"
              title="Start with a letter or digit. Use letters, digits, hyphens or underscores."
            />
            <small>
              Letters, numbers, hyphens and underscores. Start with a letter or
              number.
            </small>
          </label>
          <div className="stack">
            <NodeMark />
            Node.js
            <Check className="ml-auto text-violet-400" />
          </div>
          {error && <p role="alert">{error}</p>}
          <Button disabled={busy}>
            {busy ? "Creating…" : "Create project"}
          </Button>
        </form>
      </Modal>
      <Modal
        open={modal === "profile"}
        onChange={() => dialog("")}
        title="Profile"
        description="Your signed-in account."
      >
        <div className="identity mb-6">
          <span className="avatar">{name[0].toUpperCase()}</span>
          <div className="truncate">
            <strong>{name}</strong>
            <p className="truncate text-muted">{user.email}</p>
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <Button
          variant="outline"
          disabled={busy}
          className="w-full"
          onClick={() => perform(logout)}
        >
          <LogOut />
          Sign out
        </Button>
      </Modal>
    </div>
  );
}
function App() {
  const { user, projects, path, loading, error } = useApp();
  if (loading) return <Loading />;
  if (error)
    return (
      <main className="auth">
        <div>
          <p role="alert">{error}</p>
          <Button onClick={restore}>Retry</Button>
        </div>
      </main>
    );
  if (!user) return <Auth key={path} signup={path === "/signup"} />;
  const project = projects.find((p) => path === "/workspace/" + p.roomId);
  if (project)
    return (
      <Suspense fallback={<Loading />}>
        <Workspace key={project.roomId} project={project} />
      </Suspense>
    );
  if (path.startsWith("/workspace/"))
    return (
      <main className="auth">
        <div>
          <h2>Project unavailable</h2>
          <Button onClick={() => go("/projects")}>Back to projects</Button>
        </div>
      </main>
    );
  return <Dashboard user={user} />;
}
function Loading() {
  return (
    <div className="auth">
      <LoaderCircle
        className="animate-spin text-violet-400"
        aria-label="Loading"
      />
    </div>
  );
}
window.onpopstate = () => set({ path: location.pathname });
if (location.pathname === "/signup" || location.pathname === "/login") {
  const path = location.pathname;
  api<User>("auth/me")
    .then(async (user) => {
      set({ user });
      await refresh();
      go("/projects", true);
    })
    .catch(() => go(path, true))
    .finally(() => set({ loading: false }));
} else void restore();
createRoot(document.getElementById("root")!).render(<App />);
