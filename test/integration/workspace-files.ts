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
  "incoming/added.py": "a\nc\n",
  "incoming/commit.py": "a\nc\n",
  "incoming/background.py": "a\nc\n",
  "incoming/front.py": "f\n",
  "incoming/revert.py": "a\nb\n",
  "removing/deleted.py": "a\nb\nc\n",
  "removing/commit.py": "a\nb\nc\n",
  "lens/external.py": "keep\ngone\nend\n",
  "lens/mixed.py": "one\ntwo\nthree\nfour\n",
  "lens/peek.py": "p1\np2\np3\n",
  "lens/still.py": "s1\ns2\ns3\n",
  "settings/session.py": "k1\nk2\n",
  "settings/commit.py": "m1\nm2\nm3\n",
  "settings/background.py": "n1\nn2\nn3\n",
  "switch/a.py": "s1\ns2\n",
  "palette/colors.py": "c1\nc2\n",
  "toggle/toggle.py": "t1\nt2\n",
  "view/open.py": "o1\no2\n",
  "view/shown.py": "one\ntwo\nthree\nfour\n",
  "view/restyled.py": "one\ntwo\nthree\n",
  "view/long.py": Array.from({ length: 300 }, (_, i) => `row_${String(i)} = ${String(i)}\n`).join(
    "",
  ),
  "view/typing.py": Array.from({ length: 300 }, (_, i) => `row_${String(i)} = ${String(i)}\n`).join(
    "",
  ),
  "view/header.py": "h1\nh2\nh3\n",
  "view/before.py": "b1\nb2\n",
  "view/click.py": "c1\nc2\nc3\n",
  "view/readonly.py": "r1\nr2\n",
  "view/removing.py": "x\ny\nz\n",
  "view/lookback.py": "l1\nl2\nl3\n",
  "view/hidden.py": "v1\nv2\nv3\n",
  // AC-13.3: one line over the limit.
  "edge/long.py": Array.from({ length: 10_001 }, (_, i) => `line_${String(i)} = 0\n`).join(""),
  "edge/short.py": "s1\ns2\n",
  "rename/p.py": "r1\nr2\nr3\nr4\nr5\n",
  "rename/s.py": "s1\ns2\ns3\ns4\n",
  "edge/grow.py": "g1\ng2\n",
  "edge/bom.py": "\uFEFFimport os\nprint(os.name)\n",
  "perf/large.py": Array.from(
    { length: 5_000 },
    (_, i) => `line_${String(i)} = ${String(i)}\n`,
  ).join(""),
};

/** AC-13.1: files of the workspace folder that is not a git repository. */
export const PLAIN_FILES: Record<string, string> = {
  "plain.py": "p1\np2\np3\n",
  "expire.py": "e1\ne3\n",
};

/** AC-13.4: files committed in the repository whose git the tests break. */
export const BROKEN_FILES: Record<string, string> = {
  "broken.py": "b1\nb2\n",
};
