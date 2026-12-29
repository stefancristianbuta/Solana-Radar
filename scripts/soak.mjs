const BASE = process.env.SOAK_BASE || "http://127.0.0.1:3000";
const DURATION_MS = Number(process.env.SOAK_MS || 10 * 60_000);
const CLIENTS = Number(process.env.SOAK_CLIENTS || 4);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function get(path) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, { cache: "no-store" });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, ms: Date.now() - t0, bytes: buf.length, body: buf };
}

async function main() {
  const started = Date.now();
  const samples = [];
  let feedPolls = 0;
  let logoPolls = 0;
  let healthPolls = 0;
  let detailPolls = 0;
  let httpErrors = 0;

  while (Date.now() - started < DURATION_MS) {
    const feed = await get("/api/feed");
    feedPolls += 1;
    if (feed.status !== 200) httpErrors += 1;
    let tokens = [];
    try {
      tokens = JSON.parse(feed.body.toString()).tokens || [];
    } catch {
      httpErrors += 1;
    }

    const jobs = [];
    for (let i = 0; i < CLIENTS; i++) {
      jobs.push(get("/api/feed").then((r) => {
        feedPolls += 1;
        if (r.status !== 200) httpErrors += 1;
      }));
      jobs.push(get("/api/health").then((r) => {
        healthPolls += 1;
        if (r.status !== 200) httpErrors += 1;
      }));
    }
    for (const token of tokens.slice(0, 12)) {
      jobs.push(get(`/api/logo/${token.address}`).then((r) => {
        logoPolls += 1;
        if (r.status !== 200) httpErrors += 1;
      }));
    }
    if (tokens[0]) {
      jobs.push(get(`/api/token/${tokens[0].address}?quick=1`).then((r) => {
        detailPolls += 1;
        if (r.status !== 200) httpErrors += 1;
      }));
    }
    await Promise.all(jobs);

    const health = await get("/api/health");
    const metrics = await get("/api/metrics");
    const h = JSON.parse(health.body.toString());
    const text = metrics.body.toString();
    const rate = {};
    for (const line of text.split("\n")) {
      const m = line.match(/^solana_radar_module_rate_limit_hits_total\{module="([^"]+)"\} (\d+)/);
      if (m) rate[m[1]] = Number(m[2]);
    }
    const mem = process.memoryUsage();
    samples.push({
      t: Math.round((Date.now() - started) / 1000),
      status: h.status,
      tokens: h.tokenCount,
      gt429: rate.geckoterminal || 0,
      logo429: rate.logos || 0,
      jup429: rate.jupiter || 0,
      ds429: rate.dexscreener || 0,
      rssHint: mem.rss,
    });
    console.log(JSON.stringify(samples[samples.length - 1]));
    await sleep(15_000);
  }

  const last = samples[samples.length - 1] || {};
  const summary = {
    durationSec: Math.round((Date.now() - started) / 1000),
    feedPolls,
    logoPolls,
    healthPolls,
    detailPolls,
    httpErrors,
    last,
    maxGt429: Math.max(0, ...samples.map((s) => s.gt429)),
    maxLogo429: Math.max(0, ...samples.map((s) => s.logo429)),
    statuses: [...new Set(samples.map((s) => s.status))],
  };
  console.log("SUMMARY " + JSON.stringify(summary));
  if (summary.maxGt429 > 0 || summary.maxLogo429 > 0 || summary.httpErrors > 0) process.exit(2);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
