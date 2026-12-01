import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type LogLevel = 'INFO' | 'WARN' | 'ERROR';

export function getCompanionDataDir(): string {
  if (process.platform === 'win32') {
    const localAppData =
      process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, '7AnimeCompanion');
  }
  const stateHome =
    process.env.XDG_STATE_HOME?.trim() || path.join(os.homedir(), '.local', 'state');
  return path.join(stateHome, '7anime-companion');
}

export function getCompanionLogPath(): string {
  return path.join(getCompanionDataDir(), 'logs', 'companion.log');
}

const MAX_LOG_BYTES = 2 * 1024 * 1024; // 2 MB rotation cap

export class StructuredLogger {
  private readonly logPath: string;
  private readonly writeToFile: boolean;

  constructor(options?: { logPath?: string; writeToFile?: boolean }) {
    this.logPath = options?.logPath ?? getCompanionLogPath();
    this.writeToFile = options?.writeToFile ?? true;
  }

  public info(tag: string, message: string): void {
    this.write('INFO', tag, message);
  }

  public warn(tag: string, message: string): void {
    this.write('WARN', tag, message);
  }

  public error(tag: string, message: string): void {
    this.write('ERROR', tag, message);
  }

  public writeRawLine(line: string): void {
    if (!this.writeToFile) return;
    try {
      this.ensureDirAndRotate();
      fs.appendFileSync(this.logPath, line.endsWith('\n') ? line : `${line}\n`, 'utf-8');
    } catch {
      // Never crash daemon if log file write fails
    }
  }

  private write(level: LogLevel, tag: string, message: string): void {
    const formatted = `${new Date().toISOString()} [${level}] [${tag}] ${message}`;
    if (level === 'ERROR') {
      console.error(formatted);
    } else if (level === 'WARN') {
      console.warn(formatted);
    } else {
      console.log(formatted);
    }
    this.writeRawLine(formatted);
  }

  private ensureDirAndRotate(): void {
    const dir = path.dirname(this.logPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    try {
      const stat = fs.statSync(this.logPath);
      if (stat.size >= MAX_LOG_BYTES) {
        const rotated = `${this.logPath}.1`;
        if (fs.existsSync(rotated)) {
          fs.unlinkSync(rotated);
        }
        fs.renameSync(this.logPath, rotated);
      }
    } catch {
      // File may not exist yet
    }
  }
}

export const companionLogger = new StructuredLogger();
