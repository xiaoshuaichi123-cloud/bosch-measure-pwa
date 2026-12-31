import type {
  BleConnectionState,
  BleLogEntry,
  BleMeasurementEvent,
} from '../types/measure';

export const BOSCH_SERVICE_UUID = '02a6c0d0-0451-4000-b000-fb3210111989';
export const BOSCH_CHAR_UUID = '02a6c0d1-0451-4000-b000-fb3210111989';
export const DEFAULT_AUTO_SYNC_HEX = 'C0 55 02 01 00 1A';
export const DEFAULT_REMOTE_TRIGGER_HEX = 'C0 40 00 EE';
export const DEFAULT_LASER_ON_HEX = 'C0 41 00 96';
export const DEFAULT_LASER_OFF_HEX = 'C0 42 00 1E';

const LASER_ARMED_TIMEOUT_MS = 45000;

const SIM_PRESETS_MM = [685, 920, 1250, 1580, 1872, 2140, 2410, 2840, 3260, 3895];
const MAX_LOGS = 20;
const AUTO_RECONNECT_MAX_ATTEMPTS = 5;
const AUTO_RECONNECT_DELAY_MS = 3500;

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

export function hexToBytes(hexStr: string): Uint8Array<ArrayBuffer> {
  const cleaned = hexStr.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  if (!cleaned) {
    throw new Error('HEX 指令为空');
  }
  if (cleaned.length % 2 !== 0) {
    throw new Error('HEX 长度必须为偶数');
  }
  const buffer = new ArrayBuffer(cleaned.length / 2);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function nowTimeStr(): string {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

export interface BoschBleSnapshot {
  connectionState: BleConnectionState;
  deviceName: string;
  canReconnect: boolean;
  wasUnexpectedDisconnect: boolean;
  laserArmed: boolean;
  lastHeartbeatAt: number | null;
  lastMeasurement: BleMeasurementEvent | null;
  reconnectAttempt: number;
  logs: BleLogEntry[];
}

type Listener = (snapshot: BoschBleSnapshot) => void;
type MeasurementListener = (event: BleMeasurementEvent) => void;
type HeartbeatListener = (timestamp: number) => void;

export class BoschBleService {
  private device: BluetoothDevice | null = null;
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private boundDisconnect = this.handleDisconnect.bind(this);
  private boundNotification = this.handleNotification.bind(this);
  private disconnectBoundDevice: BluetoothDevice | null = null;

  private connectionState: BleConnectionState = 'disconnected';
  private deviceName = '';
  private manualDisconnect = false;
  private wasUnexpectedDisconnect = false;
  private laserArmed = false;
  private laserTimeoutTimer: number | null = null;
  private lastHeartbeatAt: number | null = null;
  private lastMeasurement: BleMeasurementEvent | null = null;
  private autoSyncHex = DEFAULT_AUTO_SYNC_HEX;

  private lastC055Seq: number | null = null;
  private lastC055Time = 0;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private logs: BleLogEntry[] = [];

  private stateListeners = new Set<Listener>();
  private measurementListeners = new Set<MeasurementListener>();
  private heartbeatListeners = new Set<HeartbeatListener>();

  isSupported(): boolean {
    return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
  }

  getSnapshot(): BoschBleSnapshot {
    return {
      connectionState: this.connectionState,
      deviceName: this.deviceName,
      canReconnect: Boolean(this.device),
      wasUnexpectedDisconnect: this.wasUnexpectedDisconnect,
      laserArmed: this.laserArmed,
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastMeasurement: this.lastMeasurement,
      reconnectAttempt: this.reconnectAttempt,
      logs: [...this.logs],
    };
  }

  private clearLaserArmed(emit = false): void {
    if (this.laserTimeoutTimer !== null) {
      window.clearTimeout(this.laserTimeoutTimer);
      this.laserTimeoutTimer = null;
    }
    if (this.laserArmed) {
      this.laserArmed = false;
      if (emit) this.emitState();
    }
  }

  subscribeState(cb: Listener): () => void {
    this.stateListeners.add(cb);
    cb(this.getSnapshot());
    return () => this.stateListeners.delete(cb);
  }

  subscribeMeasurement(cb: MeasurementListener): () => void {
    this.measurementListeners.add(cb);
    return () => this.measurementListeners.delete(cb);
  }

  subscribeHeartbeat(cb: HeartbeatListener): () => void {
    this.heartbeatListeners.add(cb);
    return () => this.heartbeatListeners.delete(cb);
  }

  setAutoSyncHex(hex: string): void {
    if (hex.trim()) {
      this.autoSyncHex = hex.trim();
    }
  }

  private emitState(): void {
    const snap = this.getSnapshot();
    this.stateListeners.forEach((cb) => cb(snap));
  }

  private pushLog(type: BleLogEntry['type'], message: string, hex?: string): void {
    this.logs.unshift({
      time: nowTimeStr(),
      type,
      message,
      hex,
    });
    if (this.logs.length > MAX_LOGS) {
      this.logs.length = MAX_LOGS;
    }
    this.emitState();
  }

  clearLogs(): void {
    this.logs = [];
    this.emitState();
  }

  private cancelAutoReconnect(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async connect(acceptAll = false, autoSyncHex?: string): Promise<void> {
    if (!this.isSupported() || !navigator.bluetooth) {
      const msg = '当前浏览器不支持 Web Bluetooth（请使用安卓 Chrome 并通过 HTTPS 访问）';
      this.pushLog('ERR', msg);
      throw new Error(msg);
    }

    if (autoSyncHex?.trim()) {
      this.autoSyncHex = autoSyncHex.trim();
    }

    this.cancelAutoReconnect();
    this.manualDisconnect = false;
    this.wasUnexpectedDisconnect = false;
    this.connectionState = 'connecting';
    this.emitState();

    try {
      const options: RequestDeviceOptions = acceptAll
        ? { acceptAllDevices: true, optionalServices: [BOSCH_SERVICE_UUID] }
        : {
            filters: [{ services: [BOSCH_SERVICE_UUID] }],
            optionalServices: [BOSCH_SERVICE_UUID],
          };

      this.pushLog(
        'SYS',
        acceptAll ? '扫描所有附近蓝牙设备...' : '按 Bosch 服务 UUID 扫描设备...'
      );
      const device = await navigator.bluetooth.requestDevice(options);
      await this.attachAndConnectDevice(device);
    } catch (err) {
      const error = err as Error;
      this.connectionState = 'disconnected';
      if (error.name === 'NotFoundError') {
        this.pushLog('SYS', '已取消设备选择');
      } else {
        this.pushLog('ERR', `蓝牙连接失败: ${error.message}`);
      }
      this.emitState();
      throw err;
    }
  }

  private async attachAndConnectDevice(device: BluetoothDevice): Promise<void> {
    if (this.disconnectBoundDevice && this.disconnectBoundDevice !== device) {
      try {
        this.disconnectBoundDevice.removeEventListener(
          'gattserverdisconnected',
          this.boundDisconnect
        );
      } catch {
        // 忽略旧设备清理错误
      }
      this.disconnectBoundDevice = null;
    }

    this.device = device;
    this.deviceName = device.name || 'Bosch GLM';

    if (this.disconnectBoundDevice !== device) {
      device.addEventListener('gattserverdisconnected', this.boundDisconnect);
      this.disconnectBoundDevice = device;
    }

    if (!device.gatt) {
      throw new Error('所选设备不支持 GATT');
    }

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(BOSCH_SERVICE_UUID);
    const char = await service.getCharacteristic(BOSCH_CHAR_UUID);

    // 移除可能重复的监听
    try {
      char.removeEventListener('characteristicvaluechanged', this.boundNotification);
    } catch {
      // 忽略
    }

    this.characteristic = char;
    await char.startNotifications();
    char.addEventListener('characteristicvaluechanged', this.boundNotification);

    this.connectionState = 'connected';
    this.reconnectAttempt = 0;
    this.wasUnexpectedDisconnect = false;
    this.pushLog('SYS', `已连接 ${this.deviceName} 并开启 Notify/Indicate`);

    // 关键：开启监听后自动发送 Auto-Sync 握手指令，解锁实体键主动推送
    try {
      await this.writeHex(this.autoSyncHex, '自动同步握手 (Auto-Sync)');
    } catch (err) {
      const error = err as Error;
      this.pushLog('ERR', `Auto-Sync 握手发送失败: ${error.message}`);
    }
    this.emitState();
  }

  async reconnect(): Promise<void> {
    if (!this.device) {
      throw new Error('尚未连接过设备，请先扫描连接');
    }
    this.cancelAutoReconnect();
    this.manualDisconnect = false;
    this.connectionState = 'reconnecting';
    this.emitState();

    try {
      this.pushLog('SYS', `正在重连 ${this.deviceName || 'Bosch GLM'}...`);
      await this.attachAndConnectDevice(this.device);
    } catch (err) {
      const error = err as Error;
      this.connectionState = 'disconnected';
      this.wasUnexpectedDisconnect = true;
      this.pushLog('ERR', `重连失败: ${error.message}`);
      this.emitState();
      throw err;
    }
  }

  disconnect(): void {
    this.cancelAutoReconnect();
    this.manualDisconnect = true;
    this.wasUnexpectedDisconnect = false;
    this.reconnectAttempt = 0;
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect();
      this.pushLog('SYS', '已主动断开蓝牙连接');
    } else {
      this.cleanupChar();
      this.connectionState = 'disconnected';
      this.emitState();
    }
  }

  private cleanupChar(): void {
    if (this.characteristic) {
      try {
        this.characteristic.removeEventListener(
          'characteristicvaluechanged',
          this.boundNotification
        );
      } catch {
        // 忽略
      }
      this.characteristic = null;
    }
  }

  private handleDisconnect(): void {
    this.cleanupChar();
    this.clearLaserArmed(false);
    this.connectionState = 'disconnected';

    if (this.manualDisconnect) {
      this.wasUnexpectedDisconnect = false;
      this.emitState();
      return;
    }

    this.wasUnexpectedDisconnect = true;
    this.pushLog('SYS', '设备已休眠或意外断开，可点顶部“一键重连”');
    this.emitState();
    this.scheduleAutoReconnect();
  }

  private scheduleAutoReconnect(): void {
    if (
      !this.device ||
      this.manualDisconnect ||
      this.reconnectAttempt >= AUTO_RECONNECT_MAX_ATTEMPTS
    ) {
      return;
    }
    this.cancelAutoReconnect();
    this.reconnectTimer = window.setTimeout(async () => {
      if (this.manualDisconnect || !this.device || this.connectionState === 'connected') {
        return;
      }
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      this.reconnectAttempt += 1;
      this.connectionState = 'reconnecting';
      this.emitState();
      try {
        await this.attachAndConnectDevice(this.device);
      } catch {
        this.connectionState = 'disconnected';
        this.wasUnexpectedDisconnect = true;
        this.emitState();
        this.scheduleAutoReconnect();
      }
    }, AUTO_RECONNECT_DELAY_MS);
  }

  async writeHex(hexStr: string, label = '指令'): Promise<void> {
    if (!this.characteristic || this.connectionState !== 'connected') {
      throw new Error('蓝牙未连接');
    }
    const bytes = hexToBytes(hexStr);
    const formatted = bytesToHex(bytes);
    const ch = this.characteristic;

    // 实机特征属性为 [write, indicate]，优先 writeValueWithResponse，失败自动降级
    if (ch.properties.write && typeof ch.writeValueWithResponse === 'function') {
      try {
        await ch.writeValueWithResponse(bytes);
        this.pushLog('TX', `${label} (WithResp)`, formatted);
        return;
      } catch (err) {
        const error = err as Error;
        this.pushLog('ERR', `WithResp 失败，降级尝试: ${error.message}`, formatted);
      }
    }

    if (typeof ch.writeValueWithoutResponse === 'function') {
      try {
        await ch.writeValueWithoutResponse(bytes);
        this.pushLog('TX', `${label} (WithoutResp)`, formatted);
        return;
      } catch (err) {
        const error = err as Error;
        this.pushLog('ERR', `WithoutResp 失败，尝试 writeValue: ${error.message}`, formatted);
      }
    }

    if (typeof ch.writeValue === 'function') {
      await ch.writeValue(bytes);
      this.pushLog('TX', `${label} (writeValue)`, formatted);
      return;
    }

    throw new Error('特征值不支持写入操作');
  }

  async turnLaserOn(hexStr = DEFAULT_LASER_ON_HEX): Promise<void> {
    await this.writeHex(hexStr, '开启激光瞄准');
    this.clearLaserArmed(false);
    this.laserArmed = true;
    this.laserTimeoutTimer = window.setTimeout(() => {
      this.laserTimeoutTimer = null;
      if (this.laserArmed) {
        this.laserArmed = false;
        this.pushLog('SYS', '激光瞄准状态已自动超时复位');
        this.emitState();
      }
    }, LASER_ARMED_TIMEOUT_MS);
    this.emitState();
  }

  async turnLaserOff(hexStr = DEFAULT_LASER_OFF_HEX): Promise<void> {
    try {
      if (this.characteristic && this.connectionState === 'connected') {
        await this.writeHex(hexStr, '关闭激光');
      }
    } catch (err) {
      const error = err as Error;
      this.pushLog('ERR', `关闭激光指令失败: ${error.message}`);
    } finally {
      this.clearLaserArmed(true);
    }
  }

  async triggerRemoteMeasure(hexStr = DEFAULT_REMOTE_TRIGGER_HEX): Promise<void> {
    try {
      await this.writeHex(hexStr, '远程单次测距');
    } finally {
      this.clearLaserArmed(true);
    }
  }

  private handleNotification(event: Event): void {
    const target = event.target as BluetoothRemoteGATTCharacteristic | null;
    const dv = target?.value;
    if (!dv) return;

    const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    const hex = bytesToHex(bytes);

    // 1. 静默过滤心跳帧（如 C0 11 00 3A），仅用于刷新在线呼吸灯
    if (bytes.length === 4 && bytes[0] === 0xc0 && bytes[1] === 0x11) {
      const now = Date.now();
      this.lastHeartbeatAt = now;
      this.heartbeatListeners.forEach((cb) => cb(now));
      return;
    }

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    // 2. 实体键主动推送帧：C0 55 ...（offset 7 Little-Endian float32，单位米）
    if (bytes.length >= 11 && bytes[0] === 0xc0 && bytes[1] === 0x55) {
      const seq = bytes[5];
      const now = Date.now();
      if (this.lastC055Seq === seq && now - this.lastC055Time < 400) {
        return;
      }
      const meters = view.getFloat32(7, true);
      if (Number.isFinite(meters) && meters >= 0.02 && meters <= 150) {
        this.lastC055Seq = seq;
        this.lastC055Time = now;
        const mm = Math.round(meters * 1000);
        this.dispatchMeasurement({
          mm,
          meters,
          rawHex: hex,
          protocol: 'C055',
          timestamp: now,
        });
      } else {
        this.pushLog('RX', `收到 C0 55 帧但距离越界: ${meters}`, hex);
      }
      return;
    }

    // 3. 远程触发响应帧：00 04 ...（offset 2 Little-Endian uint32 * 0.05 mm）
    if (bytes.length >= 6 && bytes[0] === 0x00 && bytes[1] === 0x04) {
      const rawUint32 = view.getUint32(2, true);
      const meters = rawUint32 / 20000;
      const mm = Math.round(rawUint32 * 0.05);
      if (Number.isFinite(meters) && meters >= 0.02 && meters <= 150) {
        this.dispatchMeasurement({
          mm,
          meters,
          rawHex: hex,
          protocol: '0004',
          timestamp: Date.now(),
        });
      } else {
        this.pushLog('RX', `收到 00 04 帧但距离越界: ${meters}`, hex);
      }
      return;
    }

    this.pushLog('RX', `收到未识别帧 (${bytes.length}B)`, hex);
  }

  private dispatchMeasurement(evt: BleMeasurementEvent): void {
    this.clearLaserArmed(false);
    this.lastMeasurement = evt;
    this.pushLog(
      'RX',
      `[${evt.protocol}] ${evt.mm} mm (${evt.meters.toFixed(4)} m)`,
      evt.rawHex
    );
    this.measurementListeners.forEach((cb) => cb(evt));
    this.emitState();
  }

  /** 内置模拟器：发送模拟测距读数用于无真机调试 */
  simulateMeasurement(customMm?: number): BleMeasurementEvent {
    const mm =
      typeof customMm === 'number' && Number.isFinite(customMm) && customMm > 0
        ? Math.round(customMm)
        : SIM_PRESETS_MM[Math.floor(Math.random() * SIM_PRESETS_MM.length)];
    const evt: BleMeasurementEvent = {
      mm,
      meters: mm / 1000,
      rawHex: 'SIMULATED',
      protocol: 'SIM',
      timestamp: Date.now(),
    };
    this.dispatchMeasurement(evt);
    return evt;
  }
}

export const boschBle = new BoschBleService();
