// Files committed in the integration tests' workspace repository, one commit each. Kept free
// of vscode imports so runTest.ts, which runs outside VS Code, can build the repository.
export const WORKSPACE_FILES: Record<string, string> = {
  "attribution/you.py": "one\ntwo\n",
  "attribution/external.py": "alpha\nbeta\n",
  "attribution/dirty.py": "first\nsecond\n",
  "session/removed.py": "a\nb\nc\n",
  "session/old.py": "p\nq\nr\n",
  "session/restored.py": "a\nb\nc\n",
  "session/committed.py": "x\ny\nz\n",
  "replay/burst.py": "start\n",
  "replay/editor.py": "editor\n",
  "typing/typing.py": "typing\n",
};
