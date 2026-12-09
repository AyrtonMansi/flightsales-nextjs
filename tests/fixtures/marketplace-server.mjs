// Isolated read-only fixture service. Never points at a production database.
import http from "node:http";
import { fixtureUser } from "./auth-session.mjs";
const port = Number(process.env.FIXTURE_PORT || 3199);
const photo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#dceef7"/><text x="100" y="400" font-size="60" fill="#286786">Aircraft photo — test fixture</text></svg>')}`;
const dealer = {
  id: "10000000-0000-0000-0000-000000000001",
  name: "Fixture Aviation",
  verified: true,
  location: "Brisbane, QLD",
  speciality: "General aviation",
  listings: 4,
};
const aircraft = [
  "Cessna 182",
  "Cirrus SR22",
  "Piper PA-28",
  "Beechcraft Bonanza",
].map((title, i) => ({
  id: `20000000-0000-0000-0000-00000000000${i + 1}`,
  title: `Test ${title}`,
  manufacturer: title.split(" ")[0],
  model: title.split(" ").slice(1).join(" "),
  year: 2005 + i,
  price: 200000 + 50000 * i,
  category: "Single Engine Piston",
  condition: "Pre-Owned",
  city: "Brisbane",
  state: "QLD",
  country: "AU",
  ttaf: i * 100,
  eng_hours: i * 50,
  status: "active",
  dealer_id: dealer.id,
  dealer,
  images: [photo, photo + " "],
  created_at: "2026-09-01T00:00:00Z",
  description:
    "Aircraft fixture for automated UI verification.\n</script><script>window.__fixtureXss=true</script>",
  ifr: true,
  glass_cockpit: true,
  seller_abn_verified: i === 0,
}));
const news = [
  {
    id: "30000000-0000-0000-0000-000000000001",
    title: "Test aviation story",
    slug: "test-aviation-story",
    excerpt: "A published story for route verification.",
    content:
      "This is the complete first paragraph.\n\nThis is the second paragraph. <script>window.__fixtureXss=true</script>",
    category: "Safety",
    date: "2026-09-01",
    read_time: 3,
    published: true,
  },
  {
    id: "30000000-0000-0000-0000-000000000002",
    title: "Private draft",
    slug: "private-draft",
    excerpt: "Must not be exposed.",
    content: "Draft content",
    category: "Industry",
    date: "2026-09-01",
    read_time: 2,
    published: false,
  },
];
http
  .createServer((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Headers", "*");
    res.setHeader("Content-Type", "application/json");
    if (req.method === "OPTIONS") {
      res.end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405);
      res.end("{}");
      return;
    }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (url.pathname === "/health") {
      res.end('{"ok":true}');
      return;
    }
    if (url.pathname === "/auth/v1/user") {
      res.end(JSON.stringify(fixtureUser));
      return;
    }
    if (url.pathname.startsWith("/auth/")) {
      res.writeHead(401);
      res.end('{"message":"No fixture session"}');
      return;
    }
    const table = url.pathname.split("/").pop();
    let rows = (
      {
        aircraft,
        dealers: [dealer],
        news_articles: news,
        profiles: [
          {
            id: fixtureUser.id,
            full_name: "Fixture Seller",
            account_type: "private",
            role: "private",
            is_dealer: false,
          },
        ],
      }[table] || []
    ).slice();
    for (const [key, value] of url.searchParams) {
      if (value.startsWith("eq."))
        rows = rows.filter((r) => String(r[key]) === value.slice(3));
      if (value.startsWith("gte."))
        rows = rows.filter((r) => Number(r[key]) >= Number(value.slice(4)));
      if (value.startsWith("lte."))
        rows = rows.filter(
          (r) => r[key] != null && Number(r[key]) <= Number(value.slice(4)),
        );
      if (value.startsWith("in.("))
        rows = rows.filter((r) =>
          value
            .slice(4, -1)
            .replaceAll('"', "")
            .split(",")
            .includes(String(r[key])),
        );
    }
    const count = rows.length;
    const offset = Number(url.searchParams.get("offset") || 0);
    const limit = Number(url.searchParams.get("limit") || rows.length);
    rows = rows.slice(offset, offset + limit);
    res.setHeader(
      "Content-Range",
      `${offset}-${offset + rows.length - 1}/${count}`,
    );
    res.setHeader("Access-Control-Expose-Headers", "Content-Range");
    const single = req.headers.accept?.includes("vnd.pgrst.object");
    res.end(JSON.stringify(single ? rows[0] || null : rows));
  })
  .listen(port, "127.0.0.1", () =>
    console.log(`Read-only fixtures ready on ${port}`),
  );
