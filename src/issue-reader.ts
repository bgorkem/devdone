/** Standalone, credential-free issue reader. Never use PR text as a request URL or follow links. */
async function readPublicIssue(repo: string, number: string) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(repo) || !/^[1-9]\d{0,9}$/.test(number))
    throw new Error();
  const response = await fetch("https://api.github.com/repos/" + repo + "/issues/" + number, {
    method: "GET", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { Accept: "application/vnd.github+json", "User-Agent": "DevDone" },
  });
  if (response.status !== 200 || !response.body || !response.headers.get("content-type")?.startsWith("application/json"))
    throw new Error();
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > 512 * 1024) throw new Error();
    chunks.push(value);
  }
  const issue = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (issue.pull_request || issue.number !== Number(number) || typeof issue.body !== "string" ||
      Buffer.byteLength(issue.body) > 65536) throw new Error();
  process.stdout.write(issue.body);
}

readPublicIssue(process.argv[2] ?? "", process.argv[3] ?? "").catch(() => { process.exitCode = 1; });
