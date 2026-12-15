'use strict';
/**
 * KamanTube - HTTP CONNECT -> SOCKS5 bridge (6.2.24).
 *
 * yt-dlp hands a live HLS stream to ffmpeg, and ffmpeg never
 * receives the --proxy yt-dlp was given: it cannot speak SOCKS
 * at all (-http_proxy socks5h://... is "Invalid argument",
 * probed live 2026-12-15), so on a tunnel route the live
 * download left through the direct connection, bypassing the
 * tunnel. ffmpeg does speak an HTTP proxy, so for a SOCKS route
 * the engine runs this tiny bridge on 127.0.0.1 (ephemeral port,
 * one per download run) and passes
 *   --external-downloader-args "ffmpeg_i:-http_proxy http://127.0.0.1:<port>"
 * Every CONNECT is forwarded through the SOCKS tunnel; nothing
 * leaves direct. The bridge lives only for the run and binds
 * loopback only - the same exposure as the tunnel's own SOCKS
 * port, which is already a local listener.
 */
const net = require('net');

/** Parse a socks5:// or socks5h:// proxy URL; null otherwise. */
function parseSocksProxy(proxy) {
  try {
    const u = new URL(String(proxy || ''));
    if (u.protocol !== 'socks5:' && u.protocol !== 'socks5h:') return null;
    return {
      host: u.hostname || '127.0.0.1',
      port: parseInt(u.port, 10) || 1080,
      username: u.username ? decodeURIComponent(u.username) : '',
      password: u.password ? decodeURIComponent(u.password) : '',
    };
  } catch (_) {
    return null;
  }
}

/** One SOCKS5 CONNECT through the tunnel; resolves {socket, rest}. */
function socksConnect(socks, host, port) {
  return new Promise((resolve, reject) => {
    const s = net.connect(socks.port, socks.host);
    let stage = 0;
    let buf = Buffer.alloc(0);
    const fail = (e) => { try { s.destroy(); } catch (_) {} reject(e); };
    s.on('error', fail);
    s.on('connect', () => {
      const methods = socks.username ? [0, 2] : [0];
      s.write(Buffer.from([5, methods.length, ...methods]));
    });
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      try {
        if (stage === 0) {
          if (buf.length < 2) return;
          const method = buf[1];
          buf = buf.slice(2);
          if (method === 2) {
            const ub = Buffer.from(socks.username, 'utf8');
            const pb = Buffer.from(socks.password, 'utf8');
            s.write(Buffer.concat([Buffer.from([1, ub.length]), ub, Buffer.from([pb.length]), pb]));
            stage = 1;
            return;
          }
          if (method !== 0) return fail(new Error('socks auth method ' + method));
          stage = 2;
        }
        if (stage === 1) {
          if (buf.length < 2) return;
          if (buf[1] !== 0) return fail(new Error('socks auth refused'));
          buf = buf.slice(2);
          stage = 2;
        }
        if (stage === 2) {
          const hb = Buffer.from(host, 'utf8');
          if (hb.length > 255) return fail(new Error('host too long'));
          s.write(Buffer.concat([
            Buffer.from([5, 1, 0, 3, hb.length]), hb,
            Buffer.from([(port >> 8) & 255, port & 255]),
          ]));
          stage = 3;
          return;
        }
        if (stage === 3) {
          if (buf.length < 5) return;
          if (buf[1] !== 0) return fail(new Error('socks connect refused ' + buf[1]));
          const atyp = buf[3];
          let need = 4 + 2;
          if (atyp === 1) need += 4;
          else if (atyp === 3) need += 1 + buf[4];
          else if (atyp === 4) need += 16;
          else return fail(new Error('socks atyp ' + atyp));
          if (buf.length < need) return;
          const rest = buf.slice(need);
          s.removeAllListeners('data');
          s.removeListener('error', fail);
          resolve({ socket: s, rest });
        }
      } catch (e) {
        fail(e);
      }
    });
  });
}

/**
 * Start the bridge for one download run.
 * Returns { url, close } or null when the proxy is not SOCKS.
 */
function startHttpSocksBridge(proxy) {
  const socks = parseSocksProxy(proxy);
  if (!socks) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const clients = new Set();
    const server = net.createServer((client) => {
      clients.add(client);
      client.on('close', () => clients.delete(client));
      client.on('error', () => {});
      let head = Buffer.alloc(0);
      const onData = async (d) => {
        head = Buffer.concat([head, d]);
        const idx = head.indexOf('\r\n\r\n');
        if (idx < 0) {
          if (head.length > 16384) client.destroy();
          return;
        }
        client.removeListener('data', onData);
        const line = head.slice(0, idx).toString('latin1').split('\r\n')[0];
        const m = /^CONNECT\s+(?:\[([^\]]+)\]|([^:\s]+)):(\d+)\s/i.exec(line);
        if (!m) {
          client.end('HTTP/1.1 405 Method Not Allowed\r\n\r\n');
          return;
        }
        try {
          const { socket, rest } = await socksConnect(socks, m[1] || m[2], parseInt(m[3], 10));
          clients.add(socket);
          socket.on('close', () => clients.delete(socket));
          client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
          const tail = head.slice(idx + 4);
          if (tail.length) socket.write(tail);
          if (rest.length) client.write(rest);
          socket.pipe(client);
          client.pipe(socket);
          socket.on('error', () => client.destroy());
          client.on('error', () => socket.destroy());
        } catch (_) {
          try { client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch (_) {}
        }
      };
      client.on('data', onData);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => {
          for (const c of clients) { try { c.destroy(); } catch (_) {} }
          try { server.close(); } catch (_) {}
        },
      });
    });
  });
}

/**
 * The ffmpeg input-proxy argument for a route: the bridge URL on
 * a SOCKS route, the proxy itself on an HTTP route, none direct.
 */
function ffmpegProxyArgs(proxy, bridgeUrl) {
  if (bridgeUrl) return ['--external-downloader-args', `ffmpeg_i:-http_proxy ${bridgeUrl}`];
  if (/^https?:\/\//i.test(String(proxy || ''))) {
    return ['--external-downloader-args', `ffmpeg_i:-http_proxy ${proxy}`];
  }
  return [];
}

module.exports = { parseSocksProxy, socksConnect, startHttpSocksBridge, ffmpegProxyArgs };
