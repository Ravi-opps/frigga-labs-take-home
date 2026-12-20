import { create } from "zustand";
export type User = { id: string; username?: string; email: string };
export type Project = {
  roomId: string;
  projectName: string;
  prefix: string;
  createdAt: string;
  techStack: string;
};
export const useApp = create<{
  user?: User;
  projects: Project[];
  path: string;
  loading: boolean;
  error: string;
}>(() => ({ path: location.pathname, projects: [], loading: true, error: "" }));
export const set = useApp.setState;
export const message = (err: unknown) =>
  err instanceof Error ? err.message : "Unexpected error";
export function go(path: string, replace = false) {
  if (location.pathname !== path)
    history[replace ? "replaceState" : "pushState"]({}, "", path);
  set({ path, error: "" });
}
export async function api<T>(path: string, body?: object): Promise<T> {
  const res = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(45000),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !path.startsWith("auth/login")) {
    set({ user: undefined, projects: [] });
    go("/login", true);
  }
  if (!res.ok || !data)
    throw Error(
      data?.error ||
        (res.status === 429
          ? "Too many attempts. Try again later."
          : "Cannot reach the workspace API."),
    );
  return data;
}
export async function refresh() {
  const projects = await api<Project[]>("projects");
  set({
    projects: projects.sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    ),
  });
  return projects;
}
export async function restore() {
  set({ loading: true, error: "" });
  try {
    const user = await api<User>("auth/me");
    set({ user });
    await refresh();
    if (["/login", "/signup", "/"].includes(location.pathname))
      go("/projects", true);
  } catch (e) {
    if (!["/login", "/signup"].includes(location.pathname))
      set({ error: message(e) });
  } finally {
    set({ loading: false });
  }
}
export async function logout() {
  await api("auth/logout", {});
  set({ user: undefined, projects: [] });
  go("/login", true);
}
