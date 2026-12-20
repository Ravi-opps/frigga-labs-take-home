import { defineConfig, loadEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "TKHM_");
  const target = env.TKHM_API_URL || "http://127.0.0.1:4000";
  const url = new URL(target);
  if (
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.protocol !== "http:" ||
    url.username ||
    url.password
  )
    throw Error("Use a local API");
  const proxy: ProxyOptions = {
    target,
    changeOrigin: true,
    ws: true,
    configure(server) {
      // Preserve origin protection when bridging the two local development ports.
      server.on("proxyReqWs", (out, req) => {
        const origin = req.headers.origin;
        if (
          ![
            "127.0.0.1:5173",
            "localhost:5173",
            "127.0.0.1:4173",
            "localhost:4173",
          ].includes(req.headers.host || "") ||
          origin !== "http://" + req.headers.host
        ) {
          out.setHeader("origin", "null");
          return;
        }
        out.setHeader("origin", url.origin);
      });
    },
  };
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    server: {
      host: "127.0.0.1",
      strictPort: true,
      port: 5173,
      proxy: { "/api": { target, changeOrigin: true }, "/socket.io": proxy },
    },
    preview: { host: "127.0.0.1", port: 4173, strictPort: true },
    build: { chunkSizeWarningLimit: 4500 },
  };
});
