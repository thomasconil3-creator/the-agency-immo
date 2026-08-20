const http = require('http');
const url = require('url');
const fs = require('path');
const path = require('path');

const PORT = 8000;
const publicDir = path.join(__dirname, 'public');

const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    res.end();
    return;
  }

  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;
  const query = parsedUrl.query;

  // API: Auth
  if (pathname === '/api/auth') {
    const action = query.action;

    if (action === 'login' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => body += chunk);
      req.on('end', () => {
        try {
          const data = JSON.parse(body);
          const { email, password } = data;

          // MOCK: Accepte n'importe quel email/password
          if (email && password) {
            const token = 'jwt_' + Math.random().toString(36).substr(2, 9);
            res.writeHead(200);
            res.end(JSON.stringify({
              success: true,
              token,
              user: {
                id: 1,
                email,
                name: email.split('@')[0].toUpperCase(),
                role: 'commercial'
              }
            }));
          } else {
            res.writeHead(400);
            res.end(JSON.stringify({ success: false, error: 'Missing email or password' }));
          }
        } catch (e) {
          res.writeHead(400);
          res.end(JSON.stringify({ success: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    if (action === 'logout') {
      res.writeHead(200);
      res.end(JSON.stringify({ success: true }));
      return;
    }

    res.writeHead(400);
    res.end(JSON.stringify({ success: false, error: 'Unknown action' }));
    return;
  }

  // Serve static files
  let filePath = path.join(publicDir, pathname === '/' ? 'index.html' : pathname);

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('<h1>404 Not Found</h1>');
      return;
    }

    const ext = path.extname(filePath);
    const mimeTypes = {
      '.html': 'text/html; charset=utf-8',
      '.json': 'application/json',
      '.js': 'application/javascript',
      '.css': 'text/css',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.gif': 'image/gif'
    };

    res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'text/plain' });
    res.end(data);
  });
});

server.listen(PORT, () => {
  console.log(`🚀 Server on http://localhost:${PORT}/commercial-app.html`);
  console.log(`📝 Login: any email + any password`);
});
