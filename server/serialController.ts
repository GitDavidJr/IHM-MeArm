import { EventEmitter } from 'node:events';
import { SerialPort } from 'serialport';
import { ReadlineParser } from '@serialport/parser-readline';
import {
  AXIS_IDS,
  type AxisId,
  type CalibrationProfile,
  type FirmwareInfo,
  type RobotState,
  type UsbPortInfo,
  clampServoAngle,
  clampToAxis,
  defaultAngles
} from './defaults.js';

type SerialPortInfo = Awaited<ReturnType<typeof SerialPort.list>>[number];

const ARDUINO_VENDOR_IDS = new Set(['2341', '2a03', '1a86', '10c4', '0403', '239a']);
const DEFAULT_BAUD_RATE = 115200;

function scorePort(port: SerialPortInfo): number {
  const haystack = [
    port.path,
    port.manufacturer,
    port.vendorId,
    port.productId,
    port.pnpId,
    port.serialNumber
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  let score = 0;
  if (port.vendorId && ARDUINO_VENDOR_IDS.has(port.vendorId.toLowerCase())) score += 60;
  if (haystack.includes('arduino') || haystack.includes('genuino')) score += 80;
  if (haystack.includes('usbmodem')) score += 45;
  if (haystack.includes('usbserial')) score += 35;
  if (haystack.includes('wch') || haystack.includes('ch340')) score += 30;
  if (haystack.includes('cp210') || haystack.includes('silicon labs')) score += 25;
  if (haystack.includes('ftdi')) score += 20;
  if (port.path.includes('/dev/cu.')) score += 15;

  return score;
}

function toUsbPortInfo(port: SerialPortInfo): UsbPortInfo {
  const score = scorePort(port);
  return {
    path: port.path,
    manufacturer: port.manufacturer,
    serialNumber: port.serialNumber,
    vendorId: port.vendorId,
    productId: port.productId,
    pnpId: port.pnpId,
    locationId: port.locationId,
    score,
    likelyArduino: score >= 50
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => windowlessSetTimeout(resolve, ms));
}

const windowlessSetTimeout = global.setTimeout.bind(global);

export class SerialController extends EventEmitter {
  private serial?: SerialPort;
  private parser?: ReadlineParser;
  private baudRate = DEFAULT_BAUD_RATE;
  private state: RobotState;

  constructor(calibration: CalibrationProfile) {
    super();
    this.state = {
      connected: false,
      connecting: false,
      ports: [],
      angles: defaultAngles(calibration),
      calibration,
      emergencyStopped: false,
      lastMessage: 'Aguardando conexão USB'
    };
  }

  getState(): RobotState {
    return {
      ...this.state,
      angles: { ...this.state.angles },
      ports: [...this.state.ports],
      calibration: {
        ...this.state.calibration,
        axes: { ...this.state.calibration.axes }
      }
    };
  }

  async refreshPorts(): Promise<UsbPortInfo[]> {
    const ports = (await SerialPort.list()).map(toUsbPortInfo).sort((a, b) => b.score - a.score);
    this.state.ports = ports;
    this.emitState();
    return ports;
  }

  bestPort(ports = this.state.ports): UsbPortInfo | undefined {
    return [...ports].sort((a, b) => b.score - a.score)[0];
  }

  setCalibration(profile: CalibrationProfile): void {
    this.state.calibration = profile;
    for (const axis of AXIS_IDS) {
      this.state.angles[axis] = clampToAxis(axis, this.state.angles[axis], profile);
    }
    void this.sendConfig();
    this.emitState();
  }

  async connect(path?: string, baudRate = DEFAULT_BAUD_RATE): Promise<RobotState> {
    if (this.state.connected || this.state.connecting) {
      await this.disconnect();
    }

    const ports = await this.refreshPorts();
    const selectedPath = path || this.bestPort(ports)?.path;
    if (!selectedPath) {
      throw new Error('Nenhuma porta serial USB encontrada');
    }

    this.baudRate = baudRate;
    this.state.connecting = true;
    this.state.port = selectedPath;
    this.state.firmware = undefined;
    this.state.lastMessage = `Abrindo ${selectedPath}`;
    this.emitState();

    this.serial = new SerialPort({
      path: selectedPath,
      baudRate,
      autoOpen: false
    });

    this.serial.on('error', (error) => {
      this.state.lastMessage = `Erro serial: ${error.message}`;
      this.emitState();
    });

    this.serial.on('close', () => {
      this.state.connected = false;
      this.state.connecting = false;
      this.state.lastMessage = 'Porta serial fechada';
      this.emitState();
    });

    this.parser = this.serial.pipe(new ReadlineParser({ delimiter: '\n' }));
    this.parser.on('data', (line: string | Buffer) => this.handleLine(String(line).trim()));

    await new Promise<void>((resolve, reject) => {
      this.serial?.open((error) => (error ? reject(error) : resolve()));
    });

    this.state.connected = true;
    this.state.connecting = false;
    this.state.emergencyStopped = false;
    this.state.lastMessage = `Conectado em ${selectedPath}`;
    this.emitState();

    await wait(1700);
    await this.writeLine('HELLO');
    await this.sendConfig();
    await this.writeLine('STATUS');

    return this.getState();
  }

  async disconnect(): Promise<void> {
    const serial = this.serial;
    this.parser?.removeAllListeners();
    this.parser = undefined;
    this.serial = undefined;

    if (serial?.isOpen) {
      await new Promise<void>((resolve) => serial.close(() => resolve()));
    }

    this.state.connected = false;
    this.state.connecting = false;
    this.state.port = undefined;
    this.state.lastMessage = 'Desconectado';
    this.emitState();
  }

  async move(angles: Partial<Record<AxisId, number>>, durationMs = 80): Promise<RobotState> {
    const next = { ...this.state.angles };
    for (const axis of AXIS_IDS) {
      if (typeof angles[axis] === 'number') {
        next[axis] = clampToAxis(axis, angles[axis] as number, this.state.calibration);
      }
    }

    this.state.angles = next;
    this.state.emergencyStopped = false;
    this.state.lastMessage = this.state.connected ? 'Movimento enviado' : 'Movimento em simulação local';

    const stepMs = Math.round(Math.max(4, Math.min(40, durationMs / 12)));
    const command = `MOVE ${AXIS_IDS.map((axis) => `${axis}=${this.toServoWriteAngle(axis, next[axis])}`).join(' ')} step=${stepMs}`;
    await this.writeLine(command, false);
    this.emitState();

    return this.getState();
  }

  async home(): Promise<RobotState> {
    const angles = defaultAngles(this.state.calibration);
    return this.move(angles, 140);
  }

  async stop(reason = 'Parada solicitada'): Promise<RobotState> {
    this.state.emergencyStopped = true;
    this.state.lastMessage = reason;
    await this.writeLine('STOP', false);
    this.emitState();
    return this.getState();
  }

  async detach(axis?: AxisId): Promise<RobotState> {
    await this.writeLine(axis ? `DETACH axis=${axis}` : 'DETACH', false);
    this.state.lastMessage = axis ? `Servo ${axis} solto` : 'Servos soltos';
    this.emitState();
    return this.getState();
  }

  async sendConfig(): Promise<void> {
    const command = `CFG ${AXIS_IDS.map((axis) => `${axis}=${this.state.calibration.axes[axis].pin}`).join(' ')}`;
    await this.writeLine(command, false);
  }

  private toServoWriteAngle(axis: AxisId, logicalAngle: number): number {
    const calibration = this.state.calibration.axes[axis];
    const trimmed = clampServoAngle(logicalAngle + calibration.trim);
    return calibration.inverted ? 180 - trimmed : trimmed;
  }

  private async writeLine(line: string, requireConnection = true): Promise<void> {
    if (!this.serial?.isOpen) {
      if (requireConnection) throw new Error('Arduino não conectado');
      return;
    }

    await new Promise<void>((resolve, reject) => {
      this.serial?.write(`${line}\n`, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  private handleLine(line: string): void {
    if (!line) return;

    try {
      const message = JSON.parse(line) as { type?: string; name?: string; version?: string; board?: string; message?: string };
      if (message.type === 'hello') {
        this.state.firmware = {
          name: message.name || 'firmware-desconhecido',
          version: message.version || '0.0.0',
          board: message.board
        } satisfies FirmwareInfo;
        this.state.lastMessage = `Firmware ${this.state.firmware.name} ${this.state.firmware.version}`;
      } else if (message.type === 'status' && message.message) {
        this.state.lastMessage = message.message;
      } else {
        this.state.lastMessage = line;
      }
    } catch {
      this.state.lastMessage = line;
    }

    this.state.lastTelemetryAt = new Date().toISOString();
    this.emit('telemetry', line);
    this.emitState();
  }

  private emitState(): void {
    this.emit('state', this.getState());
  }
}
