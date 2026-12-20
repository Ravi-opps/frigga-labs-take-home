import { useEffect } from "react";
import Monaco, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/esm/vs/editor/editor.api";
import "monaco-editor/esm/vs/editor/editor.all.js";
import "monaco-editor/esm/vs/language/typescript/monaco.contribution.js";
import "monaco-editor/esm/vs/basic-languages/javascript/javascript.contribution.js";
import "monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution.js";
import "monaco-editor/esm/vs/language/json/monaco.contribution.js";
import Core from "monaco-editor/esm/vs/editor/editor.worker?worker";
import TS from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";
import JSONWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import type { Doc } from "./session";
self.MonacoEnvironment = {
  getWorker: (_, lang) =>
    lang === "typescript" || lang === "javascript"
      ? new TS()
      : lang === "json"
        ? new JSONWorker()
        : new Core(),
};
loader.config({ monaco });
monaco.editor.defineTheme("tkhm", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "keyword", foreground: "bb9af7" },
    { token: "string", foreground: "a9d892" },
    { token: "number", foreground: "ffb482" },
    { token: "comment", foreground: "808599" },
    { token: "identifier", foreground: "bbd8ff" },
  ],
  colors: {
    "editor.background": "#0e0e12",
    "editor.lineHighlightBackground": "#17171e",
    "editorLineNumber.foreground": "#67677a",
    "editorCursor.foreground": "#bb9aff",
    "editor.selectionBackground": "#463362",
  },
});
export function language(path: string) {
  if (/\.[cm]?js$|\.jsx$/.test(path)) return "javascript";
  if (/\.tsx?$/.test(path)) return "typescript";
  if (path.endsWith(".json")) return "json";
  return "plaintext";
}
export default function Editor({
  doc,
  edit,
  position,
}: {
  doc: Doc;
  edit: (path: string, text: string) => void;
  position: (v: string) => void;
}) {
  useEffect(
    () => () => {
      for (const model of monaco.editor.getModels()) model.dispose();
    },
    [],
  );
  return (
    <Monaco
      theme="tkhm"
      path={"file:///" + doc.path}
      language={language(doc.path)}
      value={doc.text}
      onChange={(text) => {
        if (text !== undefined && text !== doc.text) edit(doc.path, text);
      }}
      onMount={(editor) => {
        editor.onDidChangeCursorPosition(({ position: p }) =>
          position("Ln " + p.lineNumber + ", Col " + p.column),
        );
      }}
      options={{
        automaticLayout: true,
        fontFamily: '"JetBrains Mono Variable", monospace',
        fontSize: 13.5,
        lineHeight: 22,
        tabSize: 2,
        scrollBeyondLastLine: false,
        minimap: { enabled: false },
        padding: { top: 14 },
        lineNumbersMinChars: 3,
        glyphMargin: false,
        wordWrap: "on",
        quickSuggestions: true,
        contextmenu: true,
        stickyScroll: { enabled: false },
      }}
    />
  );
}
