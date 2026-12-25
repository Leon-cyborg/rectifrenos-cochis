'use strict';

const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } = require('node:fs');
const { join } = require('node:path');
const { spawn } = require('node:child_process');
const { homedir, networkInterfaces } = require('node:os');
const { randomBytes, timingSafeEqual } = require('node:crypto');

const address = process.env.RECTIFRENOS_HOST || '0.0.0.0';
const port = Number(process.env.RECTIFRENOS_PORT || 8788);
const url = 'http://127.0.0.1:' + port + '/';
const dataDir = process.env.RECTIFRENOS_DATA || join(process.env.LOCALAPPDATA || homedir(), 'Rectifrenos-Cochis-OSS');
mkdirSync(dataDir, { recursive: true });
const storePath = join(dataDir, 'operaciones.json');
const keyPath = join(dataDir, 'clave.txt');
if (!existsSync(keyPath)) writeFileSync(keyPath, randomBytes(16).toString('hex'), { flag: 'wx', mode: 0o600 });
const key = readFileSync(keyPath, 'utf8').trim();
let snapshot = existsSync(storePath) ? JSON.parse(readFileSync(storePath, 'utf8')) : { revision: 0, profiles: null };
const sessions = new Map();
const streams = new Set();
const routes = {
  '/': ['index.html', 'text/html'],
  '/styles.css': ['styles.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript']
};

function json(response, status, data, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(data));
}

async function payload(request, limit) {
  if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) throw new Error('Formato inválido.');
  const buffers = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new Error('El contenido supera el límite permitido.');
    }
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString());
}

function fromLocalNetwork(ip) {
  return /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(ip.replace(/^::ffff:/, ''));
}

function validProfiles(profiles) {
  return Array.isArray(profiles) && profiles.length > 0 && profiles.length <= 100 &&
    new Set(profiles.map(profile => profile?.id)).size === profiles.length &&
    profiles.every(profile => profile && typeof profile.id === 'string' && typeof profile.name === 'string' &&
      typeof profile.asset === 'string' && /^[A-Z]{3}$/.test(profile.currency) &&
      ['products', 'services', 'delivery'].every(field => typeof profile[field] === 'boolean') &&
      (profile.products || profile.services) && Array.isArray(profile.stages) &&
      Array.isArray(profile.catalog) && Number.isSafeInteger(profile.next) && profile.next > 0 &&
      Array.isArray(profile.cases) && new Set(profile.cases.map(item => item?.id)).size === profile.cases.length &&
      profile.cases.every(item => item && typeof item.id === 'string' && typeof item.customer === 'string' &&
        typeof item.subject === 'string' && Array.isArray(item.history) && Array.isArray(item.stages) &&
        item.moves && ['Borrador', 'Enviada', 'Aceptada', 'Rechazada'].includes(item.quote) &&
        Array.isArray(item.lines) && item.lines.every(line => typeof line.name === 'string' &&
          Number.isSafeInteger(line.qty) && line.qty > 0 && Number.isSafeInteger(line.cents) && line.cents >= 0) &&
        Array.isArray(item.payments) && item.payments.every(payment => Number.isSafeInteger(payment.cents) && payment.cents > 0) &&
        item.payments.reduce((sum, payment) => sum + payment.cents, 0) <=
          item.lines.reduce((sum, line) => sum + line.qty * line.cents, 0)));
}

async function api(request, response) {
  const route = request.url;
  if (!['GET', 'HEAD'].includes(request.method) && request.headers.origin !== 'http://' + request.headers.host) {
    return json(response, 403, { error: 'Origen de solicitud incompatible.' });
  }
  if (route === '/api/login' && request.method === 'POST') {
    const supplied = Buffer.from(String((await payload(request, 4096)).key || ''));
    const expected = Buffer.from(key);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      return json(response, 401, { error: 'La clave del taller es incorrecta.' });
    }
    const session = randomBytes(32).toString('hex');
    const now = Date.now();
    for (const [token, expiry] of sessions) if (expiry < now) sessions.delete(token);
    sessions.set(session, now + 12 * 60 * 60 * 1000);
    return json(response, 200, { ok: true }, {
      'Set-Cookie': 'cochis=' + session + '; HttpOnly; SameSite=Strict; Path=/api; Max-Age=43200'
    });
  }
  const session = /(?:^|;\s*)cochis=([a-f0-9]{64})(?:;|$)/.exec(request.headers.cookie || '')?.[1];
  const expiry = sessions.get(session);
  if (!expiry || expiry <= Date.now()) return json(response, 401, { error: 'Inicia sesión para acceder.' });
  if (route === '/api/state' && request.method === 'GET') return json(response, 200, snapshot);
  if (route === '/api/state' && request.method === 'PUT') {
    const { revision, profiles } = await payload(request, 8 * 1024 * 1024);
    if (revision !== snapshot.revision) return json(response, 409, { error: 'Otro equipo guardó cambios primero.' });
    if (!validProfiles(profiles)) return json(response, 400, { error: 'Los datos enviados no son válidos.' });
    const updated = { revision: revision + 1, profiles };
    const temp = storePath + '.tmp';
    writeFileSync(temp, JSON.stringify(updated), { mode: 0o600 });
    renameSync(temp, storePath);
    snapshot = updated;
    for (const stream of streams) stream.write('data: ' + updated.revision + '\n\n');
    return json(response, 200, { revision: updated.revision });
  }
  if (route === '/api/events' && request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform' });
    response.write('data: ' + snapshot.revision + '\n\n');
    streams.add(response);
    const heartbeat = setInterval(() => {
      if (Date.now() >= expiry) response.end();
      else response.write(': conectado\n\n');
    }, 15000);
    response.on('close', () => { clearInterval(heartbeat); streams.delete(response); });
    return;
  }
  return json(response, 404, { error: 'Ruta no encontrada.' });
}

const server = http.createServer(async (request, response) => {
  if (!fromLocalNetwork(request.socket.remoteAddress || '')) return json(response, 403, { error: 'Acceso limitado a la red local.' });
  if (request.url.startsWith('/api/')) {
    try { await api(request, response); }
    catch (error) {
      console.error(error.message);
      if (!response.headersSent) json(response, 400, { error: 'No se pudo procesar la solicitud.' });
      else response.end();
    }
    return;
  }
  const route = Object.hasOwn(routes, request.url) ? routes[request.url] : null;
  if (!route || !['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const [file, mimeType] = route;
    const content = await readFile(join(__dirname, file));
    response.writeHead(200, {
      'Content-Type': mimeType + '; charset=utf-8',
      'Content-Length': content.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    response.end(request.method === 'HEAD' ? undefined : content);
  } catch (error) {
    console.error(error.message);
    response.writeHead(500).end();
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE' ? 'El puerto ' + port + ' ya está en uso. Si la aplicación está abierta, visita ' + url : error.message);
  process.exitCode = 1;
});
server.listen(port, address, () => {
  console.log('Rectifrenos Cochis disponible en ' + url);
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (address === '0.0.0.0' && entry.family === 'IPv4' && !entry.internal && fromLocalNetwork(entry.address)) {
      console.log('Para otros equipos del taller: http://' + entry.address + ':' + port + '/');
    }
  }
  console.log('Clave de acceso del taller: ' + key);
  if (process.argv.includes('--open') && process.platform === 'win32') {
    const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore' });
    browser.on('error', () => console.log('Abre la dirección anterior en el navegador.'));
  }
});
