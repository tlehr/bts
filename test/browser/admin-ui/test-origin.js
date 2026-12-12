'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const {execFileSync} = require('child_process');

/** Create a loopback-only browser test origin with the security context of a LAN hostname. */
module.exports = function testOrigin(protocol) {
 const host = 'halle.test';
 const chromeArgs = ['--host-resolver-rules=MAP ' + host + ' 127.0.0.1', '--no-proxy-server'];
 if (protocol === 'http') return {url: 'http://' + host, chromeArgs, server: http.createServer()};
 if (protocol !== 'https') throw new Error('Unsupported test protocol: ' + protocol);

 const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'bts-test-tls-'));
 try {
  const keyPath = path.join(directory, 'key.pem'), certPath = path.join(directory, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
   '-subj', '/CN=' + host, '-addext', 'subjectAltName=DNS:' + host, '-keyout', keyPath, '-out', certPath], {stdio:'ignore'});
  const cert = fs.readFileSync(certPath);
  const publicKey = new crypto.X509Certificate(cert).publicKey.export({type:'spki', format:'der'});
  chromeArgs.push('--ignore-certificate-errors-spki-list=' + crypto.createHash('sha256').update(publicKey).digest('base64'));
  return {url: 'https://' + host, chromeArgs, server: https.createServer({cert, key:fs.readFileSync(keyPath)})};
 } finally {
  fs.rmSync(directory, {recursive:true, force:true});
 }
};
