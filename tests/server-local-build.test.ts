import assert from "node:assert/strict";
import test from "node:test";
import { withServer } from "./helpers/server.ts";

async function getBuildFiles(base: string): Promise<{ files: Array<{ path: string; content: string }>; warnings: string[] }> {
  const response = await fetch(`${base}/v1/project/build-files`);
  assert.equal(response.status, 200);
  return await response.json();
}

function patchCompiler(base: string, compiler: string): Promise<Response> {
  return fetch(`${base}/v1/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ main: "main.tex", compiler }),
  });
}

test("local build files mirror the server compiler setting", async () => {
  await withServer(async ({ base }) => {
    const auto = await getBuildFiles(base);
    assert.deepEqual(auto.warnings, []);
    assert.deepEqual(auto.files.map(file => file.path), ["Makefile"]);
    assert.match(auto.files[0].content, /MAIN = main\.tex/);
    assert.match(auto.files[0].content, /command -v tectonic/);
    assert.match(auto.files[0].content, /latexmk -pdf -synctex=1 -file-line-error -interaction=nonstopmode -halt-on-error/);

    assert.equal((await patchCompiler(base, "latexmk")).status, 200);
    const latexmk = await getBuildFiles(base);
    assert.deepEqual(latexmk.files.map(file => file.path), ["Makefile"]);
    assert.match(latexmk.files[0].content, /^LATEXMK = latexmk -pdf -synctex=1 -file-line-error -interaction=nonstopmode -halt-on-error -outdir=\$\(OUTDIR\)$/m);
    assert.doesNotMatch(latexmk.files[0].content, /command -v tectonic/);

    assert.equal((await patchCompiler(base, "tectonic")).status, 200);
    const tectonic = await getBuildFiles(base);
    assert.match(tectonic.files[0].content, /^TECTONIC = tectonic --synctex --keep-logs --outdir \$\(OUTDIR\)$/m);
    assert.doesNotMatch(tectonic.files[0].content, /latexmk -pdf/);
  });
});

test("local build files include the generated template entry", async () => {
  await withServer(async ({ base }) => {
    await fetch(`${base}/v1/files?path=templates/chapter.tex`, {
      method: "PUT",
      body: "\\documentclass{report}\n\\begin{document}\n%% latexcoder:content\n\\end{document}\n",
    });
    await fetch(`${base}/v1/files?path=main.tex`, {
      method: "PUT",
      body: "%% latexcoder:template templates/chapter.tex\n\\chapter{One}\n",
    });
    const { files, warnings } = await getBuildFiles(base);
    assert.deepEqual(warnings, []);
    assert.deepEqual(files.map(file => file.path), ["Makefile", "latexcoder-entry.tex"]);
    assert.match(files[0].content, /MAIN = latexcoder-entry\.tex/);
    assert.equal(files[1].content, "\\documentclass{report}\n\\begin{document}\n\\input{\"main.tex\"}\n\\end{document}\n");
  });
});

test("local build files fall back to the main document when the template cannot be applied", async () => {
  await withServer(async ({ base }) => {
    await fetch(`${base}/v1/files?path=main.tex`, {
      method: "PUT",
      body: "%% latexcoder:template templates/missing.tex\n\\chapter{One}\n",
    });
    const { files, warnings } = await getBuildFiles(base);
    assert.deepEqual(files.map(file => file.path), ["Makefile"]);
    assert.match(files[0].content, /MAIN = main\.tex/);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /templates\/missing\.tex/);
  });
});
