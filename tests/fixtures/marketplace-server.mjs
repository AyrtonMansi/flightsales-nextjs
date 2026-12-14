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
  stock: [{ count: 4 }],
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
  eng_tbo: 1000,
  tbo_remaining: 100 - i * 5,
  status: "active",
  expires_at: "2099-01-01T00:00:00Z",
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
    if (url.pathname.endsWith('/rpc/aircraft_facet_counts')) {
      const filters = JSON.parse(url.searchParams.get('filters') || '{}');
      const dimensions = [["categories","category","category"],["manufacturers","manufacturer","make"],["models","model","model"],["states","state","state"],["countries","country","country"],["conditions","condition","condition"],["engineCounts","engine_count","engineCount"],["engineTypes","engine_type","engineType"],["engineMakes","engine_make","engineMake"],["avionicsSuites","avionics_suite","avSuite"],["autopilots","autopilot","autopilot"],["damageHistory","damage_history","damage"]];
      const eligible = aircraft.filter(row =>
        (!filters.tboPctMin || row.tbo_remaining >= Number(filters.tboPctMin)) &&
        (!filters.search || row.title.toLowerCase().includes(filters.search.toLowerCase())));
      const subset = skip => eligible.filter(row => dimensions.every(([key,field]) =>
        key===skip || !filters[key] || filters[key].includes(String(row[field]))));
      const data={total:subset().length};
      for(const [key,field,name] of dimensions){
        const counts={};
        for(const row of subset(key)) if(row[field]!=null) counts[row[field]]=(counts[row[field]]||0)+1;
        data[name+'Counts']=counts;
      }
      res.end(JSON.stringify(data));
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
      if (table === 'dealers' && key.startsWith('stock.')) continue;
      if (value.startsWith("eq."))
        rows = rows.filter((r) => String(r[key]) === value.slice(3));
      if (key === "expires_at" && value.startsWith("gt."))
        rows = rows.filter((r) => Date.parse(r[key]) > Date.parse(value.slice(3)));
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
