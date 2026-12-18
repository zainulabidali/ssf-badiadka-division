const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const PORT = Number(process.env.PORT || 5500);
const PUBLIC_DIR = path.join(__dirname, "public");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);

  // Mirror firebase.json Hosting rewrite: /register/** -> /register.html
  let relPath = urlPath;
  if (relPath === "/register" || relPath.startsWith("/register/")) {
    relPath = "/register.html";
  } else if (relPath === "/" || relPath === "/public" || relPath === "/public/") {
    relPath = "/index.html";
  } else if (relPath.startsWith("/public/")) {
    relPath = relPath.slice("/public".length);
  }

  const filePath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      fs.readFile(path.join(PUBLIC_DIR, "404.html"), (e404, c404) => {
        res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" });
        res.end(e404 ? "404 Not Found" : c404);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Badiyadukka Division Portal dev server running at http://127.0.0.1:${PORT}`);
});
