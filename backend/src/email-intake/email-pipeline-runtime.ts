import { cpus, freemem, totalmem } from 'node:os';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';

export interface PipelineRuntimeSample {
  windowMs: number;
  hostCpuPct: number;
  nodeCpuPct: number;
  hostUsedMemoryPct: number;
  hostFreeMiB: number;
  nodeRssMiB: number;
  nodeHeapMiB: number;
  nodeDelayP95Ms: number | null;
  nodeDelayMaxMs: number | null;
}

const sampleIntervalMs = 2_000;
const retainedSamples = 120;
const mib = 1024 * 1024;
const round = (n: number) => Math.round(n * 10) / 10;

function hostCpu() {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus()) {
    idle += times.idle;
    total += times.user + times.nice + times.sys + times.idle + times.irq;
  }
  return { idle, total };
}

function baseline() {
  return { clock: performance.now(), host: hostCpu(), node: process.cpuUsage() };
}

export class EmailPipelineRuntime {
  private readonly delay = monitorEventLoopDelay({ resolution: 20 });
  private previous?: ReturnType<typeof baseline>;
  private timer?: NodeJS.Timeout;
  private readonly history: { at: Date; runtime: PipelineRuntimeSample }[] = [];

  start() {
    if (this.timer) return;
    this.previous = baseline();
    this.delay.enable();
    this.timer = setInterval(() => this.sample(), sampleIntervalMs);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.previous = undefined;
    this.delay.disable();
    this.delay.reset();
    this.history.length = 0;
  }

  collect(startedAt: number) {
    this.sample();
    return this.history.filter(sample => sample.at.getTime() > startedAt);
  }

  private sample() {
    const previous = this.previous;
    if (!previous || performance.now() - previous.clock < 250) return;
    const current = baseline();
    const elapsed = current.clock - previous.clock;
    const totalCpu = current.host.total - previous.host.total;
    const idleCpu = current.host.idle - previous.host.idle;
    if (totalCpu <= 0) return;
    const free = freemem();
    const memory = process.memoryUsage();
    const delayRecorded = this.delay.max > 0;
    this.history.push({ at: new Date(), runtime: {
      windowMs: Math.round(elapsed),
      hostCpuPct: round(100 * Math.max(0, Math.min(1, 1 - idleCpu / totalCpu))),
      nodeCpuPct: round((current.node.user + current.node.system - previous.node.user - previous.node.system) / elapsed / 10),
      hostUsedMemoryPct: round(100 * (1 - free / totalmem())),
      hostFreeMiB: round(free / mib),
      nodeRssMiB: round(memory.rss / mib),
      nodeHeapMiB: round(memory.heapUsed / mib),
      nodeDelayP95Ms: delayRecorded ? round(this.delay.percentile(95) / 1e6) : null,
      nodeDelayMaxMs: delayRecorded ? round(this.delay.max / 1e6) : null,
    } });
    if (this.history.length > retainedSamples) this.history.shift();
    this.previous = current;
    this.delay.reset();
  }
}
