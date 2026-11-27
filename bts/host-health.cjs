'use strict';
const {readFile, readdir} = require('node:fs/promises');

// Shared by the independently deployed BTS feed and Linux monitoring service.
module.exports = function hostHealthReader() {
  let previous;
  let cached;
  let sampled = 0;
  async function temperature() {
    const root = '/sys/class/thermal/';
    const zones = (await readdir(root)).filter(name => /^thermal_zone\d+$/.test(name));
    const values = await Promise.all(zones.map(async zone => {
      const path = root + zone + '/';
      const type = (await readFile(path + 'type', 'utf8')).trim();
      if (!/^(cpu-thermal|cpu_thermal|x86_pkg_temp)$/i.test(type)) return;
      const raw = (await readFile(path + 'temp', 'utf8')).trim();
      const celsius = Number(raw) / 1000;
      if (raw && Number.isFinite(celsius) && celsius >= -20 && celsius <= 150) return celsius;
    }));
    const known = values.filter(value => value !== undefined);
    if (known.length) return Math.round(Math.max(...known));
  }
  return async function read() {
    if (cached && Date.now() - sampled < 1000) return cached;
    const [stat, memory, temperatureC] = await Promise.all([
      readFile('/proc/stat', 'utf8').catch(() => ''),
      readFile('/proc/meminfo', 'utf8').catch(() => ''),
      temperature().catch(() => undefined),
    ]);
    const health = {};
    const ticks = /^cpu\s+(.+)$/m.exec(stat)?.[1].trim().split(/\s+/).slice(0, 8).map(Number);
    if (ticks?.length === 8 && ticks.every(Number.isFinite)) {
      const total = ticks.reduce((a,b) => a+b, 0);
      const idle = ticks[3] + ticks[4];
      if (previous && total > previous.total && idle >= previous.idle)
        health.cpuPercent = Math.max(0, Math.min(100, Math.round(100 * (1 - (idle-previous.idle)/(total-previous.total)))));
      previous = {total, idle};
    }
    const total = Number(/^MemTotal:\s+(\d+)/m.exec(memory)?.[1]);
    const available = Number(/^MemAvailable:\s+(\d+)/m.exec(memory)?.[1]);
    if (total > 0 && available >= 0 && available <= total)
      health.memoryPercent = Math.round(100 * (1 - available / total));
    if (temperatureC !== undefined) health.temperatureC = temperatureC;
    sampled = Date.now();
    return cached = health;
  };
};
